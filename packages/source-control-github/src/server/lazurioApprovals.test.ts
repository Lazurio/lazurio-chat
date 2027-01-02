import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import type { ApprovalReassignInput } from "@t3tools/contracts/lazurioApprovals";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import { sentBody } from "@t3tools/shared/lazurioApprovals";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";

import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubRest from "./GitHubRest.ts";
import { makeApprovals } from "./lazurioApprovals.ts";

type Service = Effect.Success<typeof makeApprovals>;

const NOW = Date.parse("2026-10-05T12:00:00.000Z");

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });

const node = (type: "PullRequest" | "Issue", number: number, fields: object = {}) => ({
  __typename: type,
  number,
  title: `Item ${number}`,
  url: `https://github.com/acme/web/${type === "Issue" ? "issues" : "pull"}/${number}`,
  createdAt: "2026-10-01T00:00:00.000Z",
  repository: { nameWithOwner: "acme/web" },
  author: { __typename: "User", login: "octo", avatarUrl: "https://example.com/a", name: "Octo" },
  ...fields,
});

const pullRequest = (number: number, reviewDecision: string | null, ...reviews: string[]) =>
  node("PullRequest", number, {
    reviewDecision,
    latestOpinionatedReviews: { nodes: reviews.map((state) => ({ state })) },
  });

const viewer = { login: "me", databaseId: 7 };

const search = (nodes: ReadonlyArray<object>, hasNextPage = false) => ({
  pageInfo: { hasNextPage },
  nodes,
});

const appSession = JSON.stringify({
  accessToken: "app-token",
  accessTokenExpiresAt: NOW + 3_600_000,
  refreshToken: "refresh-token",
  refreshTokenExpiresAt: NOW + 7_200_000,
});

interface Sent {
  readonly method: string;
  readonly path: string;
  /** The name of a GraphQL query. */
  readonly operation: string | null;
  readonly body: Readonly<Record<string, unknown>>;
}

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeBody = (bytes: Uint8Array) => decodeJson(new TextDecoder().decode(bytes));

/**
 * The GitHub request stack of a server signed in to the app, over a fake GitHub. The app's token
 * reaches only the repositories it is installed in, so it must never be the one that reads the list.
 */
function harness(
  respond: (sent: Sent) => Response,
  options?: {
    /** The token saved in Settings, or "" for none. */
    readonly token?: string | undefined;
    /** What the GitHub CLI answers when it is asked for its token. */
    readonly cli?: (() => string) | undefined;
  },
) {
  const tokens: Array<string | undefined> = [];
  /** Makes the server ask for its credential anew, as it does by itself every few minutes. */
  let forgetCredential: Effect.Effect<void> = Effect.void;
  const http = HttpClient.make((request) => {
    tokens.push(request.headers["authorization"]);
    const body = request.body._tag === "Uint8Array" ? decodeBody(request.body.body) : {};
    const query = typeof body["query"] === "string" ? body["query"] : "";
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        respond({
          method: request.method,
          path: request.url.replace("https://api.github.com/", ""),
          operation: query.match(/query\s+(\w+)/)?.[1] ?? null,
          body,
        }),
      ),
    ).pipe(Effect.tap(() => forgetCredential));
  });
  const token = options?.token ?? "personal";
  const services = GitHubRest.layerWithDependencies.pipe(
    Layer.provideMerge(SourceControlRateLimit.layer),
    Layer.provideMerge(
      TestSourceControlHost.layer({
        settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
          sourceControlHosts: {
            github: {
              signIns: { "github.com": appSession },
              tokens: token === "" ? {} : { "github.com": token },
            },
          },
        }),
        process: {
          run: ({ args }) =>
            Effect.sync(() => {
              const stdout = args.includes("token") ? (options?.cli?.() ?? "") : "";
              return {
                exitCode: ChildProcessSpawner.ExitCode(stdout === "" ? 1 : 0),
                stdout,
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
              };
            }),
        },
      }),
    ),
    Layer.provide(NodeCrypto.layer),
    Layer.provide(FeatureFlags.layerTest({ githubAppClientId: Option.some("test-client") })),
    Layer.provide(FileSystem.layerNoop({})),
    Layer.provideMerge(Layer.succeed(HttpClient.HttpClient, http)),
  );
  const run = <A, E>(use: (approvals: Service) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      forgetCredential = credentials.invalidate("github.com");
      return yield* use(yield* makeApprovals);
    }).pipe(Effect.provide(services));
  return { run, read: run((approvals) => approvals.list()), tokens };
}

const person = (login: string) => ({
  login,
  name: null,
  avatarUrl: `https://example.com/${login}`,
});

interface IssueOptions {
  readonly viewer?: string;
  readonly permission?: "READ" | "TRIAGE";
  /** The account may close the issue and open it again. */
  readonly canClose?: boolean;
  readonly state?: "OPEN" | "CLOSED";
  readonly closedBy?: string;
  readonly author?: string;
  readonly authorType?: "User" | "Bot";
  readonly assignees?: ReadonlyArray<string>;
  readonly assignable?: ReadonlyArray<string>;
  readonly morePeople?: boolean;
  readonly token?: string;
  readonly cli?: () => string;
  readonly comments?: ReadonlyArray<{ readonly author: string; readonly body: string }>;
  /** Somebody else's change just before a write arrives. */
  readonly meanwhile?: (github: FakeIssue, write: string) => void;
  /** Answers a write instead of applying it. */
  readonly refuse?: (write: string) => Response | undefined;
  /** Applies a write whose answer never arrives. */
  readonly lose?: (write: string) => boolean;
}

const issueAnswer = (assignees: ReadonlyArray<string>) =>
  json({ assignees: assignees.map((login) => ({ login })) });
/** All the server learns when what it asked of GitHub may or may not have been done. */
const noAnswer = () => json({}, { status: 502 });

interface FakeIssue {
  state: "OPEN" | "CLOSED";
  /** Who closed it last. GitHub keeps that in the issue's history. */
  closedBy: string | null;
  assignees: string[];
  comments: Array<{ readonly author: string; readonly body: string }>;
  writes: string[];
}

/** One issue on a fake GitHub that keeps its state, assignees and comments between requests. */
function issueHarness(options?: IssueOptions) {
  const github: FakeIssue = {
    state: options?.state ?? "OPEN",
    closedBy: options?.closedBy ?? null,
    assignees: [...(options?.assignees ?? ["me"])],
    comments: [...(options?.comments ?? [])],
    writes: [],
  };
  const assignable = options?.assignable ?? ["me", "author", "colleague", "other"];
  const login = options?.viewer ?? "me";
  const fake = harness((sent) => {
    if (sent.operation === null) {
      const [name = ""] = (sent.body["assignees"] as string[] | undefined) ?? [];
      const write = (() => {
        switch (`${sent.method} ${sent.path}`) {
          case "POST repos/acme/web/issues/9/assignees":
            return `add ${name}`;
          case "DELETE repos/acme/web/issues/9/assignees":
            return `remove ${name}`;
          case "POST repos/acme/web/issues/9/comments":
            return "message";
          case "PATCH repos/acme/web/issues/9":
            return [sent.body["state"], sent.body["state_reason"]].filter(Boolean).join(" as ");
          default:
            throw new Error(`Unexpected write: ${sent.method} ${sent.path}`);
        }
      })();
      options?.meanwhile?.(github, write);
      github.writes.push(write);
      const refused = options?.refuse?.(write);
      if (refused !== undefined) return refused;
      // GitHub drops people it cannot assign and answers with success.
      if (write === "message") {
        github.comments.push({ author: login, body: String(sent.body["body"]) });
      } else if (sent.method === "PATCH") {
        github.state = sent.body["state"] === "closed" ? "CLOSED" : "OPEN";
        if (github.state === "CLOSED") github.closedBy = login;
      } else if (sent.method === "DELETE") {
        github.assignees = github.assignees.filter((assignee) => assignee !== name);
      } else if (assignable.includes(name) && !github.assignees.includes(name)) {
        github.assignees.push(name);
      }
      if (options?.lose?.(write) === true) return noAnswer();
      return write === "message" ? json({ id: 1 }, { status: 201 }) : issueAnswer(github.assignees);
    }
    if (sent.operation === "IssueNodeId" || sent.operation === "IssueStatuses") {
      const issue = { id: "I_9", state: github.state, stateReason: null };
      return json({ data: { repository: { issue, planningStatuses: null } } });
    }
    if (sent.operation === "ApprovalColleagues") {
      const query = String(
        (sent.body["variables"] as Record<string, unknown> | undefined)?.["query"] ?? "",
      );
      return json({
        data: {
          viewer: { login },
          repository: {
            assignableUsers: {
              pageInfo: { hasNextPage: options?.morePeople === true },
              nodes: assignable.filter((name) => name.includes(query)).map(person),
            },
          },
        },
      });
    }
    expect(sent.operation).toBe("IssueDetailWithStatus");
    return json({
      data: {
        viewer: { login },
        repository: {
          viewerPermission: options?.permission ?? "TRIAGE",
          planningStatuses: null,
          issue: {
            ...node("Issue", 9),
            author: {
              __typename: options?.authorType ?? "User",
              ...person(options?.author ?? "author"),
            },
            state: github.state,
            stateReason: null,
            status: null,
            viewerCanSetStatus: false,
            updatedAt: "2026-10-01T00:00:00.000Z",
            closedAt: null,
            body: "Please **decide**.",
            viewerCanUpdate: false,
            viewerCanClose: options?.canClose === true,
            viewerCanReopen: options?.canClose === true,
            reactionGroups: [],
            labels: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
            assignees: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: github.assignees.map(person),
            },
            comments: {
              totalCount: github.comments.length,
              pageInfo: { hasPreviousPage: false, startCursor: null },
              nodes: github.comments.map(({ author, body }, index) => ({
                id: `IC_${index}`,
                author: { __typename: "User", ...person(author) },
                body,
                createdAt: "2026-10-01T00:00:00.000Z",
                url: "https://github.com/acme/web/issues/9#issuecomment-1",
                reactionGroups: [],
              })),
            },
            closedByPullRequestsReferences: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [],
            },
            timelineItems: {
              nodes:
                github.closedBy === null
                  ? []
                  : [
                      {
                        __typename: "ClosedEvent",
                        id: "CE_1",
                        createdAt: "2026-10-01T00:00:00.000Z",
                        actor: { __typename: "User", ...person(github.closedBy) },
                      },
                    ],
            },
          },
        },
      },
    });
  }, options);
  return { ...fake, github };
}

const ref = { repository: "acme/web", number: 9 };
const handOver = { ...ref, account: "me", assign: "colleague", unassign: "me", seen: ["me"] };
const takeBack = { ...handOver, assign: "me", unassign: "colleague", seen: ["colleague"] };
const message = sentBody("Yours.", "1");
const finish = { ...ref, account: "me", seen: ["me"], done: true };

describe("GitHub approvals", () => {
  it.effect("lists requested reviews that still lack the approval that counts", () => {
    const { read, tokens } = harness(() =>
      json({
        data: {
          viewer,
          pullRequests: search([
            pullRequest(1, "REVIEW_REQUIRED"),
            // Approved by someone, but not by the required reviewer.
            pullRequest(2, "REVIEW_REQUIRED", "APPROVED"),
            pullRequest(3, "APPROVED", "APPROVED"),
            // The repository requires no review, so GitHub gives no decision.
            pullRequest(4, null),
            pullRequest(5, null, "APPROVED"),
            pullRequest(6, "CHANGES_REQUESTED", "CHANGES_REQUESTED"),
          ]),
          issues: search([node("Issue", 9, { author: null })], true),
        },
      }),
    );
    return Effect.gen(function* () {
      const result = yield* read;
      expect(result.account).toEqual({ id: "7", login: "me" });
      expect(result.pullRequests.items.map((item) => item.number)).toEqual([1, 2, 4, 6]);
      expect(result.pullRequests.items[0]).toEqual({
        number: 1,
        title: "Item 1",
        url: "https://github.com/acme/web/pull/1",
        repository: "acme/web",
        author: { login: "octo", name: "Octo", avatarUrl: "https://example.com/a" },
        createdAt: "2026-10-01T00:00:00.000Z",
      });
      expect(result.pullRequests.hasMore).toBe(false);
      expect(result.issues.items.map((item) => [item.number, item.author])).toEqual([[9, null]]);
      expect(result.issues.hasMore).toBe(true);
      for (const [{ url }, whose] of [
        [result.issues, "assignee:@me"],
        [result.pullRequests, "review-requested:@me"],
      ] as const) {
        const query = new URL(url).searchParams.get("q");
        expect(query).toContain(whose);
        // Nothing can be decided in an archived repository.
        expect(query).toContain("archived:false");
      }

      expect(tokens).toEqual(["Bearer personal"]);
    });
  });

  it.effect(
    "says the server is signed out instead of answering with the app's repositories",
    () => {
      const { read, tokens } = harness(() => json({}), { token: "" });
      return Effect.gen(function* () {
        expect(yield* Effect.flip(read)).toMatchObject({
          _tag: "ApprovalsError",
          reason: "signed-out",
        });
        expect(tokens).toEqual([]);
      });
    },
  );

  it.effect("passes on when GitHub lifts its limit", () => {
    const { read } = harness(() =>
      json(
        { message: "You have exceeded a secondary rate limit" },
        { status: 403, headers: { "retry-after": "120" } },
      ),
    );
    return Effect.gen(function* () {
      expect(yield* Effect.flip(read)).toMatchObject({
        reason: "rate-limited",
        retryAt: NOW + 120_000,
      });
    });
  });

  it.effect("fails when GitHub answers only part of the search", () => {
    const { read } = harness(() =>
      json({
        data: { viewer, pullRequests: search([]), issues: null },
        errors: [{ type: "INTERNAL", message: "Something went wrong" }],
      }),
    );
    return Effect.gen(function* () {
      expect(yield* Effect.flip(read)).toMatchObject({ reason: "failed" });
    });
  });
});

describe("GitHub approval requests", () => {
  it.effect("reads one request with what the account may do with it", () => {
    const { run, tokens } = issueHarness({ assignees: ["me", "other"] });
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.request(ref))).toMatchObject({
        repository: "acme/web",
        number: 9,
        title: "Item 9",
        body: "Please **decide**.",
        open: true,
        author: { login: "author" },
        assignees: [{ login: "me" }, { login: "other" }],
        canReassign: true,
        canReturnToAuthor: true,
      });
      expect(new Set(tokens)).toEqual(new Set(["Bearer personal"]));
    });
  });

  it.effect.each<[string, IssueOptions, boolean]>([
    ["the account wrote it", { author: "me" }, true],
    ["an app wrote it", { author: "dependabot", authorType: "Bot" }, true],
    ["the author left the repository", { assignable: ["me", "colleague"] }, true],
    ["a longer login only contains the author's", { assignable: ["me", "author-two"] }, true],
    ["the account may not assign", { permission: "READ" }, false],
    ["the request is closed", { state: "CLOSED" }, true],
  ])("does not offer returning to the author when %s", ([, options, canReassign]) => {
    const { run } = issueHarness(options);
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.request(ref))).toMatchObject({
        canReassign,
        canReturnToAuthor: false,
      });
    });
  });

  it.effect("offers people GitHub can assign, without the account itself", () => {
    const { run, tokens } = issueHarness({ morePeople: true });
    return Effect.gen(function* () {
      const all = yield* run((approvals) => approvals.colleagues({ repository: "acme/web" }));
      expect(all.people.map(({ login }) => login)).toEqual(["author", "colleague", "other"]);
      expect(all.truncated).toBe(true);
      const found = yield* run((approvals) =>
        approvals.colleagues({ repository: "acme/web", query: " coll " }),
      );
      expect(found.people.map(({ login }) => login)).toEqual(["colleague"]);
      expect(new Set(tokens)).toEqual(new Set(["Bearer personal"]));
    });
  });

  it.effect("hands over by adding, then writing the message, then removing", () => {
    const { run, github, tokens } = issueHarness({ assignees: ["other", "me"] });
    return Effect.gen(function* () {
      const seen = ["Me", "other"];
      expect(yield* run((approvals) => approvals.reassign({ ...handOver, seen, message }))).toEqual(
        { added: true, failed: null },
      );
      expect(github.writes).toEqual(["add colleague", "message", "remove me"]);
      expect(github.assignees).toEqual(["other", "colleague"]);
      expect(github.comments).toEqual([{ author: "me", body: message }]);
      expect(new Set(tokens)).toEqual(new Set(["Bearer personal"]));
    });
  });

  it.effect("returns to the author and takes it back", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...handOver, assign: "author", message }));
      expect(github.assignees).toEqual(["author"]);
      expect(
        yield* run((approvals) =>
          approvals.reassign({ ...takeBack, unassign: "author", seen: ["author"] }),
        ),
      ).toEqual({ added: true, failed: null });
      expect(github.assignees).toEqual(["me"]);
      expect(github.comments).toEqual([{ author: "me", body: message }]);
    });
  });

  it.effect("says that the colleague already had it, and keeps them", () => {
    const { run, github } = issueHarness({ assignees: ["me", "colleague"] });
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.reassign(handOver))).toEqual({
        added: false,
        failed: null,
      });
      expect(github.writes).toEqual(["remove me"]);
      // So taking it back leaves them where they were.
      yield* run((approvals) => approvals.reassign({ ...takeBack, keep: true }));
      expect(github.writes).toEqual(["remove me", "add me"]);
      expect(github.assignees).toEqual(["colleague", "me"]);
    });
  });

  it.effect("does not mind that somebody the person saw has given it up", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...handOver, seen: ["Me", "other"] }));
      expect(github.assignees).toEqual(["colleague"]);
    });
  });

  it.effect("keeps whoever somebody else assigned in the meantime", () => {
    const { run, github } = issueHarness({
      meanwhile: ({ assignees }, write) => {
        if (write === "add colleague") assignees.push("other");
        if (write === "remove me") assignees.push("author");
      },
    });
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign(handOver));
      expect(github.assignees).toEqual(["other", "colleague", "author"]);
    });
  });

  it.effect("says when GitHub leaves the account assigned without a word", () => {
    const { run } = issueHarness({
      refuse: (write) => (write === "remove me" ? issueAnswer(["me", "colleague"]) : undefined),
    });
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.reassign({ ...handOver, message }))).toEqual({
        added: true,
        failed: { step: "unassign", reason: "forbidden" },
      });
    });
  });

  it.effect.each<[string, () => Response, string]>([
    ["an answer it cannot read", () => json({ ok: true }), "failed"],
    ["a refusal", () => json({ message: "Not Found" }, { status: 404 }), "not-found"],
  ])("writes nothing more after %s", ([, answer, reason]) => {
    const { run, github } = issueHarness({
      refuse: (write) => (write === "add colleague" ? answer() : undefined),
    });
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(run((approvals) => approvals.reassign({ ...handOver, message }))),
      ).toMatchObject({ reason });
      expect(github.writes).toEqual(["add colleague"]);
      expect(github.assignees).toEqual(["me"]);
    });
  });

  it.effect("writes everything as the person who was signed in at the start", () => {
    // The app is signed in too, and the GitHub CLI names another account each time it is asked.
    let asked = 0;
    const { run, tokens } = issueHarness({ token: "", cli: () => `cli-${(asked += 1)}` });
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...handOver, message }));
      expect(tokens.length).toBeGreaterThan(3);
      expect(new Set(tokens)).toEqual(new Set(["Bearer cli-1"]));
    });
  });

  it.effect("leaves the request where it was when GitHub cannot assign the person", () => {
    const { run, github } = issueHarness({ assignees: ["me", "other"] });
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(
          run((approvals) =>
            approvals.reassign({
              ...handOver,
              assign: "stranger",
              seen: ["me", "other"],
              message,
            }),
          ),
        ),
      ).toMatchObject({ reason: "unassignable" });
      expect(github.assignees).toEqual(["me", "other"]);
      expect(github.comments).toEqual([]);
    });
  });

  it.effect.each<[string, IssueOptions, Partial<ApprovalReassignInput>, string]>([
    ["the account may not assign", { permission: "READ" }, {}, "forbidden"],
    ["somebody else took it", { assignees: ["other"] }, {}, "moved"],
    ["nobody has it", { assignees: [] }, {}, "moved"],
    ["it was closed", { state: "CLOSED" }, {}, "moved"],
    [
      "another window gave it to somebody the person did not see",
      { assignees: ["me", "other"] },
      {},
      "moved",
    ],
    [
      "the colleague passed it on before it was taken back",
      { assignees: ["other"] },
      { ...takeBack, seen: ["colleague", "other"] },
      "moved",
    ],
    [
      "somebody the person did not see got it before it was taken back",
      { assignees: ["colleague", "other"] },
      takeBack,
      "moved",
    ],
    ["the server changed its account", { viewer: "somebody" }, {}, "account-changed"],
    ["there is no personal sign-in", { token: "" }, {}, "signed-out"],
    ["it would go to whom it is taken from", {}, { assign: "Me" }, "failed"],
    [
      "neither side is the account",
      { assignees: ["me", "other"] },
      { unassign: "other" },
      "failed",
    ],
  ])("writes nothing when %s", ([, options, input, reason]) => {
    const { run, github } = issueHarness(options);
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(
          run((approvals) => approvals.reassign({ ...handOver, message, ...input })),
        ),
      ).toMatchObject({ _tag: "ApprovalsError", reason });
      expect(github.writes).toEqual([]);
    });
  });
});

describe("a request that is done", () => {
  it.effect.each<[boolean]>([[true], [false]])(
    "says whether the account may close it: %s",
    ([canClose]) => {
      const { run } = issueHarness({ canClose });
      return Effect.gen(function* () {
        expect(yield* run((approvals) => approvals.request(ref))).toMatchObject({
          canFinish: canClose,
        });
      });
    },
  );

  it.effect("closes after the message is written, and opens again with whom it was", () => {
    const { run, github, tokens } = issueHarness({ canClose: true, assignees: ["me", "other"] });
    const seen = ["Me", "other"];
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.finish({ ...finish, seen, message }));
      expect(github.writes).toEqual(["message", "closed as completed"]);
      expect(github.comments).toEqual([{ author: "me", body: message }]);
      yield* run((approvals) => approvals.finish({ ...finish, seen, done: false }));
      expect(github.writes.slice(2)).toEqual(["open"]);
      expect(github).toMatchObject({ state: "OPEN", assignees: ["me", "other"] });
      expect(new Set(tokens)).toEqual(new Set(["Bearer personal"]));
    });
  });

  it.effect("has nothing to write when the account has closed it already", () => {
    const { run, github } = issueHarness({ canClose: true, state: "CLOSED", closedBy: "Me" });
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.finish(finish));
      expect(github.writes).toEqual([]);
    });
  });

  it.effect("has nothing to write when somebody else has opened it again", () => {
    const { run, github } = issueHarness({ canClose: true });
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.finish({ ...finish, done: false }));
      expect(github.writes).toEqual([]);
    });
  });

  it.effect.each<[string, IssueOptions, string]>([
    ["the account may not close it", { canClose: false }, "forbidden"],
    ["somebody else closed it", { state: "CLOSED", closedBy: "other" }, "moved"],
    ["nobody knows who closed it", { state: "CLOSED" }, "moved"],
    ["the account closed it without this message", { state: "CLOSED", closedBy: "me" }, "moved"],
    ["somebody else has it now", { assignees: ["other"] }, "moved"],
    ["somebody the person did not see has it too", { assignees: ["me", "other"] }, "moved"],
    ["the server changed its account", { viewer: "somebody" }, "account-changed"],
  ])("writes nothing when %s", ([, options, reason]) => {
    const { run, github } = issueHarness({ canClose: true, ...options });
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(run((approvals) => approvals.finish({ ...finish, message }))),
      ).toMatchObject({ _tag: "ApprovalsError", reason });
      expect(github.writes).toEqual([]);
    });
  });
});

describe("a write whose answer got lost", () => {
  /** A fake GitHub whose first answer to `step` gets lost, before the step is done or after. */
  const losing = (step: string, when: "before" | "after", options?: IssueOptions) => {
    let first = true;
    const isLost = (write: string) => {
      if (write !== step || !first) return false;
      first = false;
      return true;
    };
    return issueHarness({
      ...options,
      ...(when === "after"
        ? { lose: isLost }
        : { refuse: (write) => (isLost(write) ? noAnswer() : undefined) }),
    });
  };

  it.effect.each<[string, "before" | "after", ReadonlyArray<string>]>([
    ["add colleague", "before", ["add colleague", "message", "remove me"]],
    ["add colleague", "after", ["message", "remove me"]],
    ["message", "before", ["message", "remove me"]],
    ["message", "after", ["remove me"]],
    ["remove me", "before", ["remove me"]],
    ["remove me", "after", []],
  ])("adds only what is missing when it was lost at: %s, %s", ([step, when, rest]) => {
    const { run, github } = losing(step, when);
    const send = run((approvals) => Effect.result(approvals.reassign({ ...handOver, message })));
    return Effect.gen(function* () {
      const attempt = yield* send;
      expect(
        attempt._tag === "Failure" ? attempt.failure.reason : attempt.success.failed?.reason,
      ).toBe("failed");
      // Until GitHub has everything else, the request stays with the person too.
      if (step !== "remove me") expect(github.assignees).toContain("me");
      github.writes.length = 0;
      expect(yield* send).toMatchObject({ _tag: "Success", success: { failed: null } });
      expect(github.writes).toEqual(rest);
      expect(github.assignees).toEqual(["colleague"]);
      expect(github.comments).toEqual([{ author: "me", body: message }]);
    });
  });

  it.effect.each<[string, "before" | "after", ReadonlyArray<string>]>([
    ["add me", "before", ["add me", "remove colleague"]],
    ["add me", "after", ["remove colleague"]],
    ["remove colleague", "before", ["remove colleague"]],
    ["remove colleague", "after", []],
  ])("takes back only what is missing when it was lost at: %s, %s", ([step, when, rest]) => {
    const { run, github } = losing(step, when, { assignees: ["colleague"] });
    const send = run((approvals) => Effect.result(approvals.reassign(takeBack)));
    return Effect.gen(function* () {
      yield* send;
      expect(github.assignees).not.toEqual([]);
      github.writes.length = 0;
      expect(yield* send).toMatchObject({ _tag: "Success", success: { failed: null } });
      expect(github.writes).toEqual(rest);
      expect(github.assignees).toEqual(["me"]);
    });
  });

  it.effect.each<[string, "before" | "after", ReadonlyArray<string>]>([
    ["message", "before", ["message", "closed as completed"]],
    ["message", "after", ["closed as completed"]],
    ["closed as completed", "before", ["closed as completed"]],
    ["closed as completed", "after", []],
  ])("closes with what is missing when it was lost at: %s, %s", ([step, when, rest]) => {
    const { run, github } = losing(step, when, { canClose: true });
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(run((approvals) => approvals.finish({ ...finish, message }))),
      ).toMatchObject({ reason: "failed" });
      github.writes.length = 0;
      yield* run((approvals) => approvals.finish({ ...finish, message }));
      expect(github.writes).toEqual(rest);
      expect(github).toMatchObject({ state: "CLOSED", assignees: ["me"] });
      expect(github.comments).toEqual([{ author: "me", body: message }]);
    });
  });

  it.effect.each<[string, "before" | "after", ReadonlyArray<string>]>([
    ["message", "before", []],
    ["message", "after", [message]],
    ["closed as completed", "before", [message]],
  ])(
    "leaves what somebody else closed after an attempt lost at: %s, %s",
    ([step, when, comments]) => {
      const { run, github } = losing(step, when, { canClose: true });
      return Effect.gen(function* () {
        yield* Effect.flip(run((approvals) => approvals.finish({ ...finish, message })));
        github.state = "CLOSED";
        github.closedBy = "other";
        github.writes.length = 0;
        expect(
          yield* Effect.flip(run((approvals) => approvals.finish({ ...finish, message }))),
        ).toMatchObject({ reason: "moved" });
        expect(github.writes).toEqual([]);
        expect(github.comments.map(({ body }) => body)).toEqual(comments);
      });
    },
  );

  it.effect("does not take the same words from elsewhere for the message", () => {
    const { run, github } = losing("message", "before", {
      comments: [
        { author: "me", body: "Yours." },
        { author: "me", body: sentBody("Yours.", "2") },
        { author: "other", body: message },
      ],
      // An agent signed in as the same account writes them in the very moment too.
      meanwhile: ({ comments }, write) => {
        if (write === "message") comments.push({ author: "me", body: "Yours." });
      },
    });
    const send = run((approvals) => approvals.reassign({ ...handOver, message }));
    return Effect.gen(function* () {
      expect(yield* send).toMatchObject({ failed: { step: "message" } });
      expect(github.assignees).toEqual(["me", "colleague"]);
      expect(yield* send).toEqual({ added: false, failed: null });
      const mine = github.comments.filter(
        ({ author, body }) => author === "me" && body === message,
      );
      expect(mine).toHaveLength(1);
      expect(github.assignees).toEqual(["colleague"]);
    });
  });

  it.effect("adds the new words when the person changed them before the next attempt", () => {
    const { run, github } = losing("message", "after");
    const other = sentBody("Yours, please.", "1");
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...handOver, message }));
      yield* run((approvals) => approvals.reassign({ ...handOver, message: other }));
      expect(github.comments.map(({ body }) => body)).toEqual([message, other]);
      expect(github.assignees).toEqual(["colleague"]);
    });
  });

  it.effect("adds the colleague and the message again when they gave it back meanwhile", () => {
    const { run, github } = losing("remove me", "before");
    const send = run((approvals) => approvals.reassign({ ...handOver, message }));
    return Effect.gen(function* () {
      yield* send;
      github.assignees = ["me"];
      github.writes.length = 0;
      expect(yield* send).toEqual({ added: true, failed: null });
      expect(github.writes).toEqual(["add colleague", "message", "remove me"]);
    });
  });

  it.effect("writes nothing once somebody has it whom the person has not seen", () => {
    const { run, github } = losing("remove me", "before");
    const send = run((approvals) => approvals.reassign({ ...handOver, message }));
    return Effect.gen(function* () {
      yield* send;
      github.assignees.push("other");
      github.writes.length = 0;
      expect(yield* Effect.flip(send)).toMatchObject({ reason: "moved" });
      expect(github.writes).toEqual([]);
    });
  });
});

describe("a write GitHub refused or got twice", () => {
  it.effect("keeps the request with the person until the refused message is left out", () => {
    const { run, github } = issueHarness({
      refuse: (write) =>
        write === "message"
          ? json({ message: "Unable to create comment because issue is locked." }, { status: 403 })
          : undefined,
    });
    return Effect.gen(function* () {
      const result = yield* run((approvals) => approvals.reassign({ ...handOver, message }));
      expect(result).toMatchObject({
        added: true,
        failed: { step: "message", reason: "forbidden" },
      });
      expect(result.failed?.detail).toContain("issue is locked");
      expect(github.assignees).toEqual(["me", "colleague"]);

      expect(yield* run((approvals) => approvals.reassign(handOver))).toEqual({
        added: false,
        failed: null,
      });
      expect(github.assignees).toEqual(["colleague"]);
      expect(github.comments).toEqual([]);
    });
  });

  it.effect("hands the request to one person when two windows send it to two", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      const handedOver = yield* run((approvals) =>
        Effect.forEach(
          ["colleague", "other"],
          (assign) => Effect.result(approvals.reassign({ ...handOver, assign, message })),
          { concurrency: "unbounded" },
        ),
      );
      expect(handedOver).toMatchObject([
        { _tag: "Success", success: { added: true, failed: null } },
        { _tag: "Failure", failure: { reason: "moved" } },
      ]);
      expect(github.assignees).toEqual(["colleague"]);
      expect(github.comments).toHaveLength(1);
    });
  });

  it.effect("writes one sending once although it arrives twice", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      yield* run((approvals) => {
        const sent = approvals.reassign({ ...handOver, message });
        return Effect.all([sent, sent], { concurrency: "unbounded" });
      });
      expect(github.writes).toEqual(["add colleague", "message", "remove me"]);
    });
  });
});
