import * as Schema from "effect/Schema";

import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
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

export const ApprovalsResult = Schema.Struct({
  /** Ready pull requests that ask the account or one of its teams for a review nobody gave yet. */
  pullRequests: ApprovalList,
  /** Issues assigned to the account. */
  issues: ApprovalList,
});
export type ApprovalsResult = typeof ApprovalsResult.Type;

export class ApprovalsError extends Schema.TaggedError<ApprovalsError>()("ApprovalsError", {
  reason: Schema.Literals(["signed-out", "rate-limited", "failed"]),
  /** When GitHub said a rate limit ends, in epoch milliseconds. */
  retryAt: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "signed-out":
        return "No personal GitHub sign-in is available on this server.";
      case "rate-limited":
        return "GitHub API rate limit exceeded.";
      case "failed":
        return "GitHub could not be read.";
    }
  }
}
