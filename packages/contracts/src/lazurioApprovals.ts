import * as Schema from "effect/Schema";

import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { IssueComment } from "./issue.ts";
import { PullRequestActor } from "./pullRequest.ts";

/** One open pull request or issue waiting for the account the server reads GitHub with. */
export const ApprovalItem = Schema.Struct({
  number: PositiveInt,
  title: Schema.String,
  url: TrimmedNonEmptyString,
  /** `owner/name`. */
  repository: TrimmedNonEmptyString,
  author: Schema.NullOr(PullRequestActor),
  createdAt: Schema.String,
});
export type ApprovalItem = typeof ApprovalItem.Type;

export const ApprovalList = Schema.Struct({
  items: Schema.Array(ApprovalItem),
  /** GitHub matched more than the one page this list was read from. */
  hasMore: Schema.Boolean,
  /** The same search on GitHub. */
  url: TrimmedNonEmptyString,
});
export type ApprovalList = typeof ApprovalList.Type;

/** The personal GitHub account the list was read with. Decisions are written with the same one. */
export const ApprovalAccount = Schema.Struct({
  /** GitHub's numeric user id, the form `expectedAccountId` takes on pull request calls. */
  id: TrimmedNonEmptyString,
  login: TrimmedNonEmptyString,
});
export type ApprovalAccount = typeof ApprovalAccount.Type;

export const ApprovalsResult = Schema.Struct({
  account: ApprovalAccount,
  /** Ready pull requests that ask the account or one of its teams for a review nobody gave yet. */
  pullRequests: ApprovalList,
  /** Issues assigned to the account. */
  issues: ApprovalList,
});
export type ApprovalsResult = typeof ApprovalsResult.Type;

const Login = TrimmedNonEmptyString.check(Schema.isMaxLength(100));

/** One issue on github.com, wherever the account can see it. */
export const ApprovalRequestRef = Schema.Struct({
  /** `owner/name`. */
  repository: TrimmedNonEmptyString.check(
    Schema.isMaxLength(200),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/),
  ),
  number: PositiveInt,
});
export type ApprovalRequestRef = typeof ApprovalRequestRef.Type;

export const ApprovalRequest = Schema.Struct({
  ...ApprovalItem.fields,
  body: Schema.String,
  open: Schema.Boolean,
  assignees: Schema.Array(PullRequestActor),
  /** The latest comments, oldest first. */
  comments: Schema.Array(IssueComment),
  commentCount: Schema.Number,
  /** The account may change who the issue is assigned to. */
  canReassign: Schema.Boolean,
  /** The author is someone else whom GitHub offers as an assignee in this repository. */
  canReturnToAuthor: Schema.Boolean,
  /** The account may close the issue, or open it again. Absent from a server that cannot do it. */
  canFinish: Schema.optional(Schema.Boolean),
});
export type ApprovalRequest = typeof ApprovalRequest.Type;

export const ApprovalColleaguesInput = Schema.Struct({
  repository: ApprovalRequestRef.fields.repository,
  /** Matched by GitHub against logins and names. */
  query: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});
export type ApprovalColleaguesInput = typeof ApprovalColleaguesInput.Type;

export const ApprovalColleagues = Schema.Struct({
  /** People GitHub accepts as assignees in the repository, without the account itself. */
  people: Schema.Array(PullRequestActor),
  /** GitHub matched more people than it returned. */
  truncated: Schema.Boolean,
});
export type ApprovalColleagues = typeof ApprovalColleagues.Type;

/**
 * "This issue goes from `unassign` to `assign`, and say `message`." Handing over, returning to the
 * author and taking either back are all this write. One of the two is always `account`. Sent once
 * more, it writes only what GitHub still lacks.
 */
export const ApprovalReassignInput = Schema.Struct({
  ...ApprovalRequestRef.fields,
  /** `ApprovalAccount.login` of the list the decision was made on. */
  account: Login,
  assign: Login,
  unassign: Login,
  /** Who else had the issue on the person's screen. Anybody new who has it stops the move. */
  seen: Schema.Array(Login),
  /** `unassign` has the issue afterwards too. */
  keep: Schema.optional(Schema.Boolean),
  /** Written as it is. Its last line tells this sending from the same words sent another time. */
  message: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(65_536))),
});
export type ApprovalReassignInput = typeof ApprovalReassignInput.Type;

/**
 * "This issue is done, and say `message`", or the way back. Sent once more, it writes only what
 * GitHub still lacks. An issue that somebody else closed is left as it is.
 */
export const ApprovalFinishInput = Schema.Struct({
  ...ApprovalRequestRef.fields,
  /** `ApprovalAccount.login` of the list the decision was made on. */
  account: Login,
  /** Who else had the issue on the person's screen. Anybody new who has it stops the write. */
  seen: Schema.Array(Login),
  /** False opens the issue again. It stays with whom it was. */
  done: Schema.Boolean,
  /** Written as it is, before the issue closes. See `ApprovalReassignInput`. */
  message: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(65_536))),
});
export type ApprovalFinishInput = typeof ApprovalFinishInput.Type;

const ApprovalsFailureReason = Schema.Literals([
  "signed-out",
  "rate-limited",
  "failed",
  "not-found",
  /** The server now signs in to GitHub as somebody else than the list was read with. */
  "account-changed",
  /** The issue is closed, or not with the people it was with when the decision was made. */
  "moved",
  /** The account may not change this issue. */
  "forbidden",
  /** GitHub does not accept this person as an assignee in the repository. */
  "unassignable",
]);
export type ApprovalsFailureReason = typeof ApprovalsFailureReason.Type;

export const ApprovalReassignResult = Schema.Struct({
  /** This write assigned `assign`, who was not assigned before it. */
  added: Schema.Boolean,
  /**
   * The step GitHub did not confirm once `assign` had the issue. Steps after it were not tried, so
   * `unassign` keeps the issue until the message is there.
   */
  failed: Schema.NullOr(
    Schema.Struct({
      step: Schema.Literals(["message", "unassign"]),
      reason: ApprovalsFailureReason,
      detail: Schema.optional(Schema.String),
    }),
  ),
});
export type ApprovalReassignResult = typeof ApprovalReassignResult.Type;

const FAILURE_MESSAGE: Record<ApprovalsFailureReason, string> = {
  "signed-out": "No personal GitHub sign-in is available on this server.",
  "rate-limited": "GitHub API rate limit exceeded.",
  failed: "The GitHub request failed.",
  "not-found": "GitHub could not find the issue.",
  "account-changed": "This server is now signed in to GitHub with another account.",
  moved: "The issue is closed or assigned to somebody else now.",
  forbidden: "This GitHub account may not change the issue.",
  unassignable: "GitHub does not accept this person as an assignee.",
};

export class ApprovalsError extends Schema.TaggedError<ApprovalsError>()("ApprovalsError", {
  reason: ApprovalsFailureReason,
  /** What GitHub itself said, when it said something. */
  detail: Schema.optional(Schema.String),
  /** When GitHub said a rate limit ends, in epoch milliseconds. */
  retryAt: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail ?? FAILURE_MESSAGE[this.reason];
  }
}
