import {
  ApprovalsError,
  type ApprovalColleagues,
  type ApprovalFinishInput,
  type ApprovalItem,
  type ApprovalList,
  type ApprovalReassignInput,
  type ApprovalReassignResult,
  type ApprovalRequest,
  type ApprovalRequestRef,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import { isSaid, missingOf, sameLogin } from "@t3tools/shared/lazurioApprovals";
import type { SourceControlApprovals } from "@t3tools/source-control-core/server/driver";
import type { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as GraphQLClient from "effect/graphql/GraphQLClient";
import type * as GraphQLClientError from "effect/graphql/GraphQLClientError";

import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import * as GitHubIssueTracker from "./GitHubIssueTracker.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";
import { LazurioApprovalsGraphQLGroup, type Approvals } from "./lazurioApprovals.graphql.ts";

const HOST = "github.com";

/**
 * `review-requested:@me` covers the account and every team it is on. An archived repository takes
 * no decision any more. The search says nothing about the approval: `review:required` leaves out
 * repositories that demand no review, and `-review:approved` hides a pull request whose approval
 * did not come from the required reviewer. `isApproved` reads that from each pull request instead.
 */
const PULL_REQUESTS =
  "is:open is:pr draft:false archived:false review-requested:@me sort:created-desc";
const ISSUES = "is:open is:issue archived:false assignee:@me sort:created-desc";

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
    case "GitHubApiNotFoundError":
      return new ApprovalsError({ reason: "not-found", cause: error });
    case "GitHubApiResponseError": {
      const said = error.githubErrors?.join("; ");
      return new ApprovalsError({
        reason: GitHubRequestPolicy.isForbiddenResponse(error) ? "forbidden" : "failed",
        ...(said ? { detail: said } : {}),
        cause: error,
      });
    }
    default:
      return new ApprovalsError({ reason: "failed", cause: error });
  }
}

const isResponseError = Schema.is(GitHubRequestPolicy.GitHubApiResponseError);

const issueError = (error: IssueTrackerError): ApprovalsError =>
  isResponseError(error.cause)
    ? toApprovalsError(error.cause)
    : new ApprovalsError({
        reason:
          error.reason === "missing-tool" || error.reason === "unauthenticated"
            ? "signed-out"
            : error.reason,
        ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
        cause: error,
      });

const decodeAssignees = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ assignees: Schema.Array(Schema.Struct({ login: Schema.String })) }),
  ),
);

/** What waits for the server's own GitHub account, in every repository that account can see. */
export const makeApprovals = Effect.gen(function* () {
  const policy = yield* GitHubRequestPolicy.GitHubRequestPolicy;
  const client = yield* GraphQLClient.make(
    LazurioApprovalsGraphQLGroup.middleware(GitHubGraphQlClient.GitHubGraphQlAuth),
  ).pipe(Effect.provide(GitHubGraphQlClient.layer));
  const tracker = yield* GitHubIssueTracker.make;
  const api = yield* GitHubRest.GitHubRest;
  const moving = yield* Semaphore.make(1);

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
      canFinish: issue.viewerPermissions.setState,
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
   * Adds or removes one person and leaves whoever else has the issue alone. GitHub silently drops
   * a person it cannot assign and a removal the account may not make, so only its answer counts.
   */
  const setAssigned = Effect.fnUntraced(function* (
    ref: ApprovalRequestRef,
    login: string,
    assigned: boolean,
  ) {
    const response = yield* api
      .rest({
        host: HOST,
        operation: "approvalAssignees",
        method: assigned ? "POST" : "DELETE",
        path: `repos/${ref.repository}/issues/${ref.number}/assignees`,
        body: { assignees: [login] },
      })
      .pipe(Effect.mapError(toApprovalsError));
    const { assignees } = yield* decodeAssignees(response.body).pipe(
      Effect.mapError((cause) => new ApprovalsError({ reason: "failed", cause })),
    );
    if (assignees.some((assignee) => sameLogin(assignee.login, login)) !== assigned) {
      return yield* new ApprovalsError({ reason: assigned ? "unassignable" : "forbidden" });
    }
  });

  /**
   * Adds, then writes the message, then removes. The issue stays with whom it is taken from until
   * GitHub has the rest, so nothing gets lost when a step fails and the move is sent again.
   */
  const reassign = Effect.fn("GitHubDriver.approvals.reassign")(function* (
    input: ApprovalReassignInput,
  ) {
    const { account, assign, unassign, message } = input;
    const isAccount = (login: string) => sameLogin(login, account);
    if (sameLogin(assign, unassign) || !(isAccount(assign) || isAccount(unassign))) {
      return yield* new ApprovalsError({ reason: "failed" });
    }
    const issue = yield* tracker.getIssue(target(input));
    if (issue.viewer === null || !isAccount(issue.viewer)) {
      return yield* new ApprovalsError({ reason: "account-changed" });
    }
    const missing = missingOf(
      input,
      issue.assignees.map(({ login }) => login),
    );
    if (issue.state.category !== "open" || missing === null) {
      return yield* new ApprovalsError({ reason: "moved" });
    }
    const { add, remove } = missing;
    if ((add || remove) && !issue.viewerPermissions.assignees) {
      return yield* new ApprovalsError({ reason: "forbidden" });
    }
    if (add) yield* setAssigned(input, assign, true);

    const step = (name: "message" | "unassign", write: Effect.Effect<void, ApprovalsError>) =>
      write.pipe(
        Effect.as(null),
        Effect.catch(({ reason, detail }) =>
          Effect.succeed({ step: name, reason, ...(detail === undefined ? {} : { detail }) }),
        ),
      );
    // Whoever has just got the issue has not been told about it, whatever was written before.
    const said = message === undefined || (!add && isSaid(issue.comments, account, message));
    const failed =
      (said
        ? null
        : yield* step(
            "message",
            tracker.comment({ ...target(input), body: message }).pipe(Effect.mapError(issueError)),
          )) ?? (remove ? yield* step("unassign", setAssigned(input, unassign, false)) : null);
    return { added: add, failed } satisfies ApprovalReassignResult;
  }, asPerson);

  /**
   * Writes the message, then closes the issue. Whoever has it keeps it, so opening it again gives it
   * back to the same people. An issue that is closed already gets no message.
   */
  const finish = Effect.fn("GitHubDriver.approvals.finish")(function* (input: ApprovalFinishInput) {
    const { account, seen, done, message } = input;
    const issue = yield* tracker.getIssue(target(input));
    if (issue.viewer === null || !sameLogin(issue.viewer, account)) {
      return yield* new ApprovalsError({ reason: "account-changed" });
    }
    const holders = issue.assignees.map(({ login }) => login);
    const isOpen = issue.state.category === "open";
    const unsaid =
      message === undefined || isSaid(issue.comments, account, message) ? null : message;
    // The answer to an attempt before this one may have got lost. That one closed the issue only if
    // this account did, and its message was there first.
    const closer = issue.events.findLast(({ kind }) => kind === "closed")?.actor;
    const isOurs = unsaid === null && sameLogin(closer?.login ?? "", account);
    if (
      !holders.some((login) => sameLogin(login, account)) ||
      !holders.every((login) => [account, ...seen].some((known) => sameLogin(known, login))) ||
      (done && !isOpen && !isOurs)
    ) {
      return yield* new ApprovalsError({ reason: "moved" });
    }
    if (isOpen !== done) return;
    if (!issue.viewerPermissions.setState) {
      return yield* new ApprovalsError({ reason: "forbidden" });
    }
    if (unsaid !== null) yield* tracker.comment({ ...target(input), body: unsaid });
    // A repository may name its own statuses. The first that means it is the usual one.
    const states = issue.states.filter(({ category }) => category === (done ? "closed" : "open"));
    const state = states.find(({ closeReason }) => closeReason === "completed") ?? states[0];
    if (state === undefined) return yield* new ApprovalsError({ reason: "failed" });
    yield* tracker.setState({ ...target(input), state: state.name });
  }, asPerson);

  return {
    list,
    request,
    colleagues,
    // One at a time, so two open windows cannot give the issue to two people.
    reassign: (input) => moving.withPermit(reassign(input)),
    finish: (input) => moving.withPermit(finish(input)),
  } satisfies SourceControlApprovals;
});
