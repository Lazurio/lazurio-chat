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
  readonly state?: "OPEN" | "CLOSED";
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
}

const issueAnswer = (assignees: ReadonlyArray<string>) =>
  json({ assignees: assignees.map((login) => ({ login })) });

interface FakeIssue {
  assignees: string[];
  comments: Array<{ readonly author: string; readonly body: string }>;
  writes: string[];
}

/** One issue on a fake GitHub that keeps its assignees and comments between requests. */
function issueHarness(options?: IssueOptions) {
  const github: FakeIssue = {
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
          default:
            throw new Error(`Unexpected write: ${sent.method} ${sent.path}`);
        }
      })();
      options?.meanwhile?.(github, write);
      github.writes.push(write);
      const refused = options?.refuse?.(write);
      if (refused !== undefined) return refused;
      if (write === "message") {
        github.comments.push({ author: login, body: String(sent.body["body"]) });
        return json({ id: 1 }, { status: 201 });
      }
      // GitHub drops people it cannot assign and answers with success.
      if (sent.method === "DELETE") {
        github.assignees = github.assignees.filter((assignee) => assignee !== name);
      } else if (assignable.includes(name) && !github.assignees.includes(name)) {
        github.assignees.push(name);
      }
      return issueAnswer(github.assignees);
    }
    if (sent.operation === "IssueNodeId") {
      return json({
        data: { repository: { issue: { id: "I_9", state: "OPEN", stateReason: null } } },
      });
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
            state: options?.state ?? "OPEN",
            stateReason: null,
            status: null,
            viewerCanSetStatus: false,
            updatedAt: "2026-10-01T00:00:00.000Z",
            closedAt: null,
            body: "Please **decide**.",
            viewerCanUpdate: false,
            viewerCanClose: false,
            viewerCanReopen: false,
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
            timelineItems: { nodes: [] },
          },
        },
      },
    });
  }, options);
  return { ...fake, github };
}

const ref = { repository: "acme/web", number: 9 };
const handOver = { ...ref, account: "me", assign: "colleague", unassign: "me" };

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

  it.effect("hands over by adding, then removing, then writing the message", () => {
    const { run, github, tokens } = issueHarness({ assignees: ["other", "me"] });
    return Effect.gen(function* () {
      expect(
        yield* run((approvals) => approvals.reassign({ ...handOver, message: "Yours." })),
      ).toEqual({ added: true, failed: null });
      expect(github.writes).toEqual(["add colleague", "remove me", "message"]);
      expect(github.assignees).toEqual(["other", "colleague"]);
      expect(github.comments).toEqual([{ author: "me", body: "Yours." }]);
      expect(new Set(tokens)).toEqual(new Set(["Bearer personal"]));
    });
  });

  it.effect("returns to the author and takes it back", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      yield* run((approvals) =>
        approvals.reassign({ ...handOver, assign: "author", message: "Which account?" }),
      );
      expect(github.assignees).toEqual(["author"]);
      expect(
        yield* run((approvals) =>
          approvals.reassign({ ...ref, account: "me", assign: "me", unassign: "author" }),
        ),
      ).toEqual({ added: true, failed: null });
      expect(github.assignees).toEqual(["me"]);
      expect(github.comments).toEqual([{ author: "me", body: "Which account?" }]);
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
      yield* run((approvals) =>
        approvals.reassign({
          ...ref,
          account: "me",
          assign: "me",
          unassign: "colleague",
          keep: true,
        }),
      );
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
    const { run, github } = issueHarness({
      refuse: (write) => (write === "remove me" ? issueAnswer(["me", "colleague"]) : undefined),
    });
    return Effect.gen(function* () {
      expect(
        yield* run((approvals) => approvals.reassign({ ...handOver, message: "Yours." })),
      ).toEqual({ added: true, failed: { step: "unassign", reason: "forbidden" } });
      expect(github.comments).toEqual([]);
    });
  });

  it.effect.each<[string, () => Response, string]>([
    ["an answer it cannot read", () => json({ ok: true }), "failed"],
    ["a refusal", () => json({ message: "Not Found" }, { status: 404 }), "not-found"],
  ])("removes nobody after %s", ([, answer, reason]) => {
    const { run, github } = issueHarness({
      refuse: (write) => (write === "add colleague" ? answer() : undefined),
    });
    return Effect.gen(function* () {
      expect(yield* Effect.flip(run((approvals) => approvals.reassign(handOver)))).toMatchObject({
        reason,
      });
      expect(github.writes).toEqual(["add colleague"]);
      expect(github.assignees).toEqual(["me"]);
    });
  });

  it.effect("writes everything as the person who was signed in at the start", () => {
    // The app is signed in too, and the GitHub CLI names another account each time it is asked.
    let asked = 0;
    const { run, tokens } = issueHarness({ token: "", cli: () => `cli-${(asked += 1)}` });
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...handOver, message: "Yours." }));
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
            approvals.reassign({ ...handOver, assign: "stranger", message: "Yours." }),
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
    ["it was closed", { state: "CLOSED" }, {}, "moved"],
    [
      "another window gave it to somebody the person did not see",
      { assignees: ["me", "other"] },
      { seen: ["me"] },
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
    ["it does not say whom it is taken from", {}, { unassign: undefined }, "failed"],
    [
      "an unfinished write is between two others",
      { assignees: ["colleague", "other"] },
      { unassign: "other", resume: true },
      "failed",
    ],
    [
      "an unfinished write has nobody to finish it for",
      { assignees: ["other"] },
      { resume: true },
      "moved",
    ],
  ])("writes nothing when %s", ([, options, input, reason]) => {
    const { run, github } = issueHarness(options);
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(
          run((approvals) => approvals.reassign({ ...handOver, ...input, message: "Yours." })),
        ),
      ).toMatchObject({ _tag: "ApprovalsError", reason });
      expect(github.writes).toEqual([]);
    });
  });

  it.effect("reports a failed message and repeats only the message", () => {
    let locked = true;
    const { run, github } = issueHarness({
      refuse: (write) =>
        write === "message" && locked
          ? json({ message: "Unable to create comment because issue is locked." }, { status: 403 })
          : undefined,
    });
    const input = { ...handOver, message: "Yours." };
    return Effect.gen(function* () {
      const result = yield* run((approvals) => approvals.reassign(input));
      expect(result).toMatchObject({
        added: true,
        failed: { step: "message", reason: "forbidden" },
      });
      expect(result.failed?.detail).toContain("issue is locked");
      expect(github.assignees).toEqual(["colleague"]);

      // Meanwhile the colleague gave it back as well, which finishing must not undo.
      github.assignees.push("me");
      github.writes.length = 0;
      locked = false;
      const { unassign: _, ...rest } = input;
      const resumed = run((approvals) => approvals.reassign({ ...rest, resume: true }));
      expect(yield* resumed).toEqual({ added: false, failed: null });
      expect(github.writes).toEqual(["message"]);
      expect(github.assignees).toEqual(["colleague", "me"]);

      // Its answer got lost, so it is sent once more.
      expect(yield* resumed).toEqual({ added: false, failed: null });
      expect(github.comments).toEqual([{ author: "me", body: "Yours." }]);
    });
  });

  it.effect("writes the message although somebody else wrote the same, or it did before", () => {
    const { run, github } = issueHarness({
      assignees: ["colleague"],
      comments: [{ author: "other", body: "Yours." }],
    });
    const input = { ...ref, account: "me", assign: "colleague", message: "Yours." };
    return Effect.gen(function* () {
      yield* run((approvals) => approvals.reassign({ ...input, resume: true }));
      expect(github.comments).toHaveLength(2);
      github.assignees = ["me"];
      yield* run((approvals) => approvals.reassign({ ...input, unassign: "me" }));
      expect(github.comments).toHaveLength(3);
    });
  });

  it.effect("stops before the message when the account could not be removed", () => {
    let down = true;
    const { run, github } = issueHarness({
      refuse: (write) => (write === "remove me" && down ? json({}, { status: 502 }) : undefined),
    });
    const input = { ...handOver, message: "Yours." };
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.reassign(input))).toMatchObject({
        added: true,
        failed: { step: "unassign", reason: "failed" },
      });
      expect(github.assignees).toEqual(["me", "colleague"]);
      expect(github.comments).toEqual([]);

      down = false;
      yield* run((approvals) => approvals.reassign({ ...input, resume: true }));
      expect(github.assignees).toEqual(["colleague"]);
      expect(github.comments).toEqual([{ author: "me", body: "Yours." }]);
    });
  });

  it.effect("hands the request to one person when two windows send it to two", () => {
    const { run, github } = issueHarness();
    return Effect.gen(function* () {
      const handedOver = yield* run((approvals) =>
        Effect.forEach(
          ["colleague", "other"],
          (assign) => Effect.result(approvals.reassign({ ...handOver, assign, message: "Yours." })),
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

  it.effect("writes a missing message once when two windows send it", () => {
    const { run, github } = issueHarness({ assignees: ["colleague"] });
    return Effect.gen(function* () {
      yield* run((approvals) => {
        const { unassign: _, ...rest } = handOver;
        const resumed = approvals.reassign({ ...rest, message: "Yours.", resume: true });
        return Effect.all([resumed, resumed], { concurrency: "unbounded" });
      });
      expect(github.comments).toEqual([{ author: "me", body: "Yours." }]);
    });
  });

  it.effect("takes nothing from a colleague who passed the request on", () => {
    const { run, github } = issueHarness({ assignees: ["other"] });
    return Effect.gen(function* () {
      expect(
        yield* Effect.flip(
          run((approvals) =>
            approvals.reassign({ ...ref, account: "me", assign: "me", unassign: "colleague" }),
          ),
        ),
      ).toMatchObject({ reason: "moved" });
      expect(github.writes).toEqual([]);
    });
  });
});
