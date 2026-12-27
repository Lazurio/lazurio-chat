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
  options?: { readonly token?: string | undefined },
) {
  const tokens: Array<string | undefined> = [];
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
    );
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
          run: () =>
            Effect.succeed({
              exitCode: ChildProcessSpawner.ExitCode(1),
              stdout: "",
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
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
  readonly assignees?: ReadonlyArray<string>;
  readonly assignable?: ReadonlyArray<string>;
  readonly morePeople?: boolean;
  readonly token?: string;
  /** Answers a write instead of applying it. */
  readonly refuse?: (sent: Sent, writes: number) => Response | undefined;
}

/** One issue on a fake GitHub that keeps its assignees and comments between requests. */
function issueHarness(options?: IssueOptions) {
  const github = {
    assignees: [...(options?.assignees ?? ["me"])],
    comments: [] as string[],
    writes: [] as string[],
  };
  const assignable = options?.assignable ?? ["me", "author", "colleague", "other"];
  const login = options?.viewer ?? "me";
  const fake = harness((sent) => {
    if (sent.operation === null) {
      const detail =
        sent.method === "PATCH" ? `assignees ${String(sent.body["assignees"])}` : "message";
      github.writes.push(detail);
      const refused = options?.refuse?.(sent, github.writes.length);
      if (refused !== undefined) return refused;
      if (sent.method === "PATCH") {
        // GitHub drops people it cannot assign and answers with success.
        github.assignees = (sent.body["assignees"] as string[]).filter((wanted) =>
          assignable.includes(wanted),
        );
        return json({ labels: [], assignees: github.assignees.map((name) => ({ login: name })) });
      }
      github.comments.push(String(sent.body["body"]));
      return json({ id: 1 }, { status: 201 });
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
            author: { __typename: "User", ...person(options?.author ?? "author") },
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
              nodes: [],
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
      expect(new URL(result.issues.url).searchParams.get("q")).toContain("assignee:@me");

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
    ["an app wrote it", { author: "dependabot" }, true],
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
      expect(github.writes).toEqual([
        "assignees other,me,colleague",
        "assignees other,colleague",
        "message",
      ]);
      expect(github.assignees).toEqual(["other", "colleague"]);
      expect(github.comments).toEqual(["Yours."]);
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
      expect(github.comments).toEqual(["Which account?"]);
    });
  });

  it.effect("says that the colleague already had it, and keeps them", () => {
    const { run, github } = issueHarness({ assignees: ["me", "colleague"] });
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.reassign(handOver))).toEqual({
        added: false,
        failed: null,
      });
      expect(github.writes).toEqual(["assignees colleague"]);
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
    ["the server changed its account", { viewer: "somebody" }, {}, "account-changed"],
    ["there is no personal sign-in", { token: "" }, {}, "signed-out"],
    ["it would go to whom it is taken from", {}, { assign: "Me" }, "failed"],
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
    const { run, github } = issueHarness({
      refuse: (sent, writes) =>
        sent.method === "POST" && writes === 3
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

      github.writes.length = 0;
      expect(yield* run((approvals) => approvals.reassign({ ...input, resume: true }))).toEqual({
        added: false,
        failed: null,
      });
      expect(github.writes).toEqual(["message"]);
      expect(github.comments).toEqual(["Yours."]);
    });
  });

  it.effect("stops before the message when the account could not be removed", () => {
    const { run, github } = issueHarness({
      refuse: (_, writes) => (writes === 2 ? json({}, { status: 502 }) : undefined),
    });
    const input = { ...handOver, message: "Yours." };
    return Effect.gen(function* () {
      expect(yield* run((approvals) => approvals.reassign(input))).toMatchObject({
        added: true,
        failed: { step: "unassign", reason: "failed" },
      });
      expect(github.assignees).toEqual(["me", "colleague"]);
      expect(github.comments).toEqual([]);

      yield* run((approvals) => approvals.reassign({ ...input, resume: true }));
      expect(github.assignees).toEqual(["colleague"]);
      expect(github.comments).toEqual(["Yours."]);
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
