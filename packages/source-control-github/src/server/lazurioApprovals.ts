import {
  ApprovalsError,
  type ApprovalItem,
  type ApprovalList,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import * as Effect from "effect/Effect";
import * as GraphQLClient from "effect/graphql/GraphQLClient";
import type * as GraphQLClientError from "effect/graphql/GraphQLClientError";

import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import { LazurioApprovalsGraphQLGroup, type Approvals } from "./lazurioApprovals.graphql.ts";

const HOST = "github.com";

/**
 * `review-requested:@me` covers the account and every team it is on. The search says nothing about
 * the approval: `review:required` leaves out repositories that demand no review, and
 * `-review:approved` hides a pull request whose approval did not come from the required reviewer.
 * `isApproved` reads that from each pull request instead.
 */
const PULL_REQUESTS = "is:open is:pr draft:false review-requested:@me sort:created-desc";
const ISSUES = "is:open is:issue assignee:@me sort:created-desc";

type PullRequestNode = Extract<
  NonNullable<NonNullable<Approvals.Result["pullRequests"]["nodes"]>[number]>,
  { readonly __typename: "PullRequest" }
>;
type IssueNode = Extract<
  NonNullable<NonNullable<Approvals.Result["issues"]["nodes"]>[number]>,
  { readonly __typename: "Issue" }
>;

/** GitHub decides where a review is required. Elsewhere one approval from a writer is enough. */
const isApproved = (pullRequest: PullRequestNode) =>
  pullRequest.reviewDecision === null
    ? (pullRequest.latestOpinionatedReviews?.nodes ?? []).some(
        (review) => review?.state === "APPROVED",
      )
    : pullRequest.reviewDecision === "APPROVED";

const toItem = (node: PullRequestNode | IssueNode): ApprovalItem => ({
  number: node.number,
  title: node.title,
  url: node.url,
  repository: node.repository.nameWithOwner,
  author:
    node.author === null
      ? null
      : {
          login: node.author.login,
          name: "name" in node.author ? node.author.name : null,
          avatarUrl: node.author.avatarUrl,
        },
  createdAt: node.createdAt,
});

const toList = (
  items: ReadonlyArray<ApprovalItem>,
  hasMore: boolean,
  type: "pullrequests" | "issues",
  query: string,
): ApprovalList => ({
  items,
  hasMore,
  url: `https://${HOST}/search?${new URLSearchParams({ q: query, type })}`,
});

function toApprovalsError(
  error: GitHubRequestPolicy.GitHubApiError | GraphQLClientError.GraphQLClientError,
): ApprovalsError {
  switch (error._tag) {
    case "GitHubCliMissingError":
    case "GitHubNotSignedInError":
    case "GitHubHostDisabledError":
    case "SettingsSecretUnresolvedError":
    case "GitHubApiAuthenticationError":
      return new ApprovalsError({ reason: "signed-out", cause: error });
    case "GitHubApiRateLimitError":
    case "SourceControlRateLimitPausedError":
      return new ApprovalsError({
        reason: "rate-limited",
        ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
        cause: error,
      });
    default:
      return new ApprovalsError({ reason: "failed", cause: error });
  }
}

/** What waits for the server's own GitHub account, in every repository that account can see. */
export const makeApprovals = Effect.gen(function* () {
  const policy = yield* GitHubRequestPolicy.GitHubRequestPolicy;
  const client = yield* GraphQLClient.make(
    LazurioApprovalsGraphQLGroup.middleware(GitHubGraphQlClient.GitHubGraphQlAuth),
  ).pipe(Effect.provide(GitHubGraphQlClient.layer));

  return Effect.fn("GitHubDriver.approvals")(function* () {
    // The app sign-in sees only repositories the app is installed in, so its answer would leave
    // the rest out without a word.
    const held = yield* policy.credential(HOST, { personal: true });
    const result = yield* client.Approvals({ pullRequests: PULL_REQUESTS, issues: ISSUES }).pipe(
      GitHubGraphQlClient.call({ host: HOST, operation: "approvals" }),
      Effect.provideService(GitHubRequestPolicy.PinnedGitHubCredential, {
        host: HOST,
        token: held.token,
        credentialFingerprint: held.fingerprint,
        ...(held.source === undefined ? {} : { source: held.source }),
        ...(held.account === undefined ? {} : { account: held.account }),
      }),
    );
    const pullRequests = (result.pullRequests.nodes ?? []).flatMap((node) =>
      node?.__typename === "PullRequest" && !isApproved(node) ? [toItem(node)] : [],
    );
    const issues = (result.issues.nodes ?? []).flatMap((node) =>
      node?.__typename === "Issue" ? [toItem(node)] : [],
    );
    return {
      pullRequests: toList(
        pullRequests,
        result.pullRequests.pageInfo.hasNextPage,
        "pullrequests",
        PULL_REQUESTS,
      ),
      issues: toList(issues, result.issues.pageInfo.hasNextPage, "issues", ISSUES),
    } satisfies ApprovalsResult;
  }, Effect.mapError(toApprovalsError));
});
