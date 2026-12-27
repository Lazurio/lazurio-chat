import {
  ApprovalsError,
  type ApprovalColleagues,
  type ApprovalItem,
  type ApprovalList,
  type ApprovalReassignInput,
  type ApprovalReassignResult,
  type ApprovalRequest,
  type ApprovalRequestRef,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import type { SourceControlApprovals } from "@t3tools/source-control-core/server/driver";
import type { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as GraphQLClient from "effect/graphql/GraphQLClient";
import type * as GraphQLClientError from "effect/graphql/GraphQLClientError";

import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import * as GitHubIssueTracker from "./GitHubIssueTracker.ts";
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

const isResponseError = Schema.is(GitHubRequestPolicy.GitHubApiResponseError);

const issueError = (error: IssueTrackerError): ApprovalsError => {
  const response = isResponseError(error.cause) ? error.cause : undefined;
  const said = response?.githubErrors?.join("; ");
  const reason = (() => {
    switch (error.reason) {
      case "missing-tool":
      case "unauthenticated":
        return "signed-out";
      case "rate-limited":
      case "not-found":
        return error.reason;
      case "failed":
        if (response !== undefined) {
          return GitHubRequestPolicy.isForbiddenResponse(response) ? "forbidden" : "failed";
        }
        // The tracker's own refusal, without a cause: GitHub answered and dropped the assignee.
        return error.operation === "update" && error.cause === undefined
          ? "unassignable"
          : "failed";
    }
  })();
  return new ApprovalsError({
    reason,
    ...(said ? { detail: said } : {}),
    ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
    cause: error,
  });
};

const sameLogin = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** What waits for the server's own GitHub account, in every repository that account can see. */
export const makeApprovals = Effect.gen(function* () {
  const policy = yield* GitHubRequestPolicy.GitHubRequestPolicy;
  const client = yield* GraphQLClient.make(
    LazurioApprovalsGraphQLGroup.middleware(GitHubGraphQlClient.GitHubGraphQlAuth),
  ).pipe(Effect.provide(GitHubGraphQlClient.layer));
  const tracker = yield* GitHubIssueTracker.make;

  /**
   * Everything here runs as the personal account. The app sign-in sees only repositories the app
   * is installed in, so its answer would leave the rest out without a word.
   */
  const asPerson = <A, R>(
    effect: Effect.Effect<
      A,
      | ApprovalsError
      | GitHubRequestPolicy.GitHubApiError
      | GraphQLClientError.GraphQLClientError
      | IssueTrackerError,
      R
    >,
  ) =>
    policy.credential(HOST, { personal: true }).pipe(
      Effect.flatMap((held) =>
        effect.pipe(
          Effect.provideService(GitHubRequestPolicy.PinnedGitHubCredential, {
            host: HOST,
            token: held.token,
            credentialFingerprint: held.fingerprint,
            ...(held.source === undefined ? {} : { source: held.source }),
            ...(held.account === undefined ? {} : { account: held.account }),
          }),
        ),
      ),
      Effect.mapError((error) =>
        error._tag === "ApprovalsError"
          ? error
          : error._tag === "IssueTrackerError"
            ? issueError(error)
            : toApprovalsError(error),
      ),
    );

  const target = (ref: ApprovalRequestRef) => ({
    cwd: "",
    host: HOST,
    scope: ref.repository,
    key: String(ref.number),
  });

  const assignable = Effect.fnUntraced(function* (repository: string, query: string | undefined) {
    const [owner = "", name = ""] = repository.split("/");
    const result = yield* client
      .ApprovalColleagues({ owner, name, query })
      .pipe(GitHubGraphQlClient.call({ host: HOST, operation: "approvalColleagues" }));
    const users = result.repository?.assignableUsers;
    return {
      people: (users?.nodes ?? []).flatMap((user) =>
        user === null ? [] : [{ login: user.login, name: user.name, avatarUrl: user.avatarUrl }],
      ),
      truncated: users?.pageInfo.hasNextPage === true,
      viewer: result.viewer.login,
    };
  });

  const list = Effect.fn("GitHubDriver.approvals.list")(function* () {
    const result = yield* client
      .Approvals({ pullRequests: PULL_REQUESTS, issues: ISSUES })
      .pipe(GitHubGraphQlClient.call({ host: HOST, operation: "approvals" }));
    if (result.viewer.databaseId === null) return yield* new ApprovalsError({ reason: "failed" });
    const pullRequests = (result.pullRequests.nodes ?? []).flatMap((node) =>
      node?.__typename === "PullRequest" && !isApproved(node) ? [toItem(node)] : [],
    );
    const issues = (result.issues.nodes ?? []).flatMap((node) =>
      node?.__typename === "Issue" ? [toItem(node)] : [],
    );
    return {
      account: { id: String(result.viewer.databaseId), login: result.viewer.login },
      pullRequests: toList(
        pullRequests,
        result.pullRequests.pageInfo.hasNextPage,
        "pullrequests",
        PULL_REQUESTS,
      ),
      issues: toList(issues, result.issues.pageInfo.hasNextPage, "issues", ISSUES),
    } satisfies ApprovalsResult;
  }, asPerson);

  const request = Effect.fn("GitHubDriver.approvals.request")(function* (
    input: ApprovalRequestRef,
  ) {
    const issue = yield* tracker.getIssue(target(input));
    const { author } = issue;
    const open = issue.state.category === "open";
    const canReassign = issue.viewerPermissions.assignees;
    // An app is never among the people GitHub assigns, so this leaves apps out as well.
    const canReturnToAuthor =
      open &&
      canReassign &&
      author !== null &&
      issue.viewer !== null &&
      !sameLogin(author.login, issue.viewer) &&
      (yield* assignable(input.repository, author.login)).people.some((person) =>
        sameLogin(person.login, author.login),
      );
    return {
      ...input,
      title: issue.title,
      url: issue.url,
      author,
      createdAt: issue.createdAt,
      body: issue.body,
      open,
      assignees: issue.assignees,
      comments: issue.comments,
      commentCount: issue.commentCount,
      canReassign,
      canReturnToAuthor,
    } satisfies ApprovalRequest;
  }, asPerson);

  const colleagues = Effect.fn("GitHubDriver.approvals.colleagues")(function* (input: {
    readonly repository: string;
    readonly query?: string | undefined;
  }) {
    const found = yield* assignable(input.repository, input.query?.trim() || undefined);
    return {
      people: found.people.filter((person) => !sameLogin(person.login, found.viewer)),
      truncated: found.truncated,
    } satisfies ApprovalColleagues;
  }, asPerson);

  /**
   * Adds, then removes, then writes the message. GitHub silently drops a person it cannot assign,
   * so writing the final assignees at once could leave the issue with nobody. The tracker notices
   * a dropped person and fails, and by then the issue still belongs to whom it did.
   */
  const reassign = Effect.fn("GitHubDriver.approvals.reassign")(function* (
    input: ApprovalReassignInput,
  ) {
    const { assign, unassign } = input;
    if (unassign !== undefined && sameLogin(assign, unassign)) {
      return yield* new ApprovalsError({ reason: "failed" });
    }
    const issue = yield* tracker.getIssue(target(input));
    if (issue.viewer === null || !sameLogin(issue.viewer, input.account)) {
      return yield* new ApprovalsError({ reason: "account-changed" });
    }
    const current = issue.assignees.map((assignee) => assignee.login);
    const holds = (login: string) => current.some((assignee) => sameLogin(assignee, login));
    // An unfinished write is recognised by its first step; a new one by whom it takes the issue from.
    const stillHere =
      input.resume === true ? holds(assign) : unassign === undefined || holds(unassign);
    if (issue.state.category !== "open" || !stillHere) {
      return yield* new ApprovalsError({ reason: "moved" });
    }
    const added = !holds(assign);
    const removes = unassign !== undefined && holds(unassign);
    if ((added || removes) && !issue.viewerPermissions.assignees) {
      return yield* new ApprovalsError({ reason: "forbidden" });
    }
    const assignees = added ? [...current, assign] : current;
    if (added) yield* tracker.update({ ...target(input), assignees });

    const step = (name: "unassign" | "message", write: Effect.Effect<void, IssueTrackerError>) =>
      write.pipe(
        Effect.as(null),
        Effect.catch((error) => {
          const { reason, detail } = issueError(error);
          return Effect.succeed({
            step: name,
            // Here it is the removal GitHub dropped, which is a matter of permission.
            reason: reason === "unassignable" ? ("forbidden" as const) : reason,
            ...(detail === undefined ? {} : { detail }),
          });
        }),
      );
    const failed =
      (removes
        ? yield* step(
            "unassign",
            tracker.update({
              ...target(input),
              assignees: assignees.filter((assignee) => !sameLogin(assignee, unassign)),
            }),
          )
        : null) ??
      (input.message === undefined
        ? null
        : yield* step("message", tracker.comment({ ...target(input), body: input.message })));
    return { added, failed } satisfies ApprovalReassignResult;
  }, asPerson);

  return { list, request, colleagues, reassign } satisfies SourceControlApprovals;
});
