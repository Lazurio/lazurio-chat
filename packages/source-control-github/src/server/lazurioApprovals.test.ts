import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";

import * as GitHubRest from "./GitHubRest.ts";
import { makeApprovals } from "./lazurioApprovals.ts";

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

/**
 * The GitHub request stack of a server signed in to the app, over a fake GitHub. The app's token
 * reaches only the repositories it is installed in, so it must never be the one that reads the list.
 */
function harness(respond: () => Response, options?: { readonly token?: string }) {
  const tokens: Array<string | undefined> = [];
  const http = HttpClient.make((request) => {
    tokens.push(request.headers["authorization"]);
    return Effect.succeed(HttpClientResponse.fromWeb(request, respond()));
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
  const read = Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const approvals = yield* makeApprovals;
    return yield* approvals();
  }).pipe(Effect.provide(services));
  return { read, tokens };
}

describe("GitHub approvals", () => {
  it.effect("lists requested reviews that still lack the approval that counts", () => {
    const { read, tokens } = harness(() =>
      json({
        data: {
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
        data: { pullRequests: search([]), issues: null },
        errors: [{ type: "INTERNAL", message: "Something went wrong" }],
      }),
    );
    return Effect.gen(function* () {
      expect(yield* Effect.flip(read)).toMatchObject({ reason: "failed" });
    });
  });
});
