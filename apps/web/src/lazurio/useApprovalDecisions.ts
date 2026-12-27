import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ApprovalsError,
  type ApprovalAccount,
  type ApprovalsFailureReason,
} from "@t3tools/contracts/lazurioApprovals";
import type { PullRequestActor, PullRequestRef } from "@t3tools/contracts/pullRequest";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { readableFailure } from "~/components/pullRequest/pullRequestDetail.logic";
import { useClientSettings } from "~/hooks/useSettings";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import type { ApprovalEffect, ApprovalMove, ApprovalOutcome, ApprovalRow } from "./approvals.logic";
import { reassignApproval, recordApproval } from "./approvalsState";

export const isApprovalsError = Schema.is(ApprovalsError);

/** A failure of the Approvals calls in the person's words, with GitHub's own where it gave any. */
export function useApprovalsFailureText() {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (failure: {
    readonly reason: ApprovalsFailureReason;
    readonly detail?: string | undefined;
    readonly retryAt?: number | undefined;
  }): string => {
    switch (failure.reason) {
      case "signed-out":
        return gt`This environment has no GitHub account to read with. Sign in to the GitHub CLI or save a token, then try again.`;
      case "rate-limited":
        return failure.retryAt === undefined
          ? gt`GitHub is limiting requests. Try again later.`
          : gt`GitHub is limiting requests until ${{ time: formatShortTimestamp(new Date(failure.retryAt).toISOString(), timestampFormat) }}. Try again then.`;
      case "account-changed":
        return gt`This environment is now signed in to GitHub with another account. Refresh the list and decide again.`;
      case "moved":
        return gt`This request has changed on GitHub meanwhile. Nothing was written.`;
      case "unassignable":
        return gt`GitHub did not change who has the request. Your account may not have the right to do it here, or this person cannot take requests.`;
      case "not-found":
        return gt`GitHub does not show this request to your account any more.`;
      case "forbidden":
        return failure.detail === undefined
          ? gt`Your GitHub account may not do this.`
          : gt`Your GitHub account may not do this. GitHub says: ${{ detail: failure.detail }}`;
      case "failed":
        return failure.detail === undefined
          ? gt`GitHub did not answer as expected. Try again.`
          : gt`GitHub refused it: ${{ detail: failure.detail }}`;
    }
  };
}

const GITHUB_SAID = "GitHub returned an error: ";

type Moved =
  | { readonly move: ApprovalMove; readonly problem: null }
  /** `over` when the item is no longer where the move left it, so repeating it leads nowhere. */
  | { readonly move: null; readonly problem: string; readonly over?: boolean };

/** Everything the page writes. Each call resolves to why nothing changed, or null. */
export function useApprovalDecisions({
  environmentId,
  account,
  reference,
}: {
  environmentId: EnvironmentId;
  /** The account the list was read with, which every write has to be made with too. */
  account: ApprovalAccount;
  /** Null for a request, or without a project to reach GitHub through. */
  reference: PullRequestRef | null;
}) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const quiet = { reportFailure: false };
  const reassign = useAtomCommand(reassignApproval, quiet);
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, quiet);
  const requestReviewers = useAtomCommand(pullRequestEnvironment.requestReviewers, quiet);
  const comment = useAtomCommand(pullRequestEnvironment.comment, quiet);
  const problemOf = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const failure = squashAtomCommandFailure(result);
    if (isApprovalsError(failure)) return failureText(failure);
    const text = readableFailure(failure, gt`GitHub did not answer as expected. Try again.`);
    // The server puts GitHub's own words after this, in English only.
    const said = text.startsWith(GITHUB_SAID) ? text.slice(GITHUB_SAID.length) : null;
    return said === null ? text : gt`GitHub refused it: ${{ detail: said }}`;
  };

  const moveRequest = async (
    row: ApprovalRow,
    move: ApprovalMove & { readonly assign: string },
  ): Promise<Moved> => {
    const { repository, number } = row.item;
    const result = await reassign({
      environmentId,
      input: {
        repository,
        number,
        account: account.login,
        assign: move.assign,
        // Once only the message is missing, whoever has the request now keeps it.
        ...(move.unassign === null || move.failed?.step === "message"
          ? {}
          : { unassign: move.unassign }),
        ...(move.keep ? { keep: true } : {}),
        ...(move.message === null ? {} : { message: move.message }),
        ...(move.failed === null ? {} : { resume: true }),
      },
    });
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      const over = isApprovalsError(failure) && failure.reason === "moved";
      return { move: null, problem: problemOf(result), over };
    }
    const { added, failed } = result.value;
    return {
      problem: null,
      move: {
        ...move,
        added: move.added || added,
        failed: failed && { step: failed.step, text: failureText(failed) },
      },
    };
  };

  /** The same order as the server keeps for a request: add, then remove, then write the message. */
  const moveReview = async (reviewed: PullRequestRef, move: ApprovalMove): Promise<Moved> => {
    const ask = (login: string, requested: boolean) =>
      requestReviewers({
        environmentId,
        input: { ...reviewed, reviewers: [{ id: login, kind: "user" }], requested },
      });
    let added = move.added;
    if (move.failed === null && move.assign !== null) {
      const result = await ask(move.assign, true);
      if (result._tag === "Failure") return { move: null, problem: problemOf(result) };
      added = true;
    }
    if (move.unassign !== null && !move.keep && move.failed?.step !== "message") {
      const result = await ask(move.unassign, false);
      if (result._tag === "Failure") {
        // With nobody added first, nothing has changed yet.
        if (move.assign === null) return { move: null, problem: problemOf(result) };
        const failed = { step: "unassign", text: problemOf(result) } as const;
        return { problem: null, move: { ...move, added, failed } };
      }
    }
    if (move.message !== null) {
      const result = await comment({ environmentId, input: { ...reviewed, body: move.message } });
      if (result._tag === "Failure") {
        const failed = { step: "message", text: problemOf(result) } as const;
        return { problem: null, move: { ...move, added, failed } };
      }
    }
    return { problem: null, move: { ...move, added, failed: null } };
  };

  const carryOut = (row: ApprovalRow, move: ApprovalMove): Promise<Moved> => {
    if (row.kind === "review" && reference !== null) return moveReview(reference, move);
    if (row.kind === "request" && move.assign !== null)
      return moveRequest(row, { ...move, assign: move.assign });
    return Promise.resolve({
      move: null,
      problem: gt`GitHub did not answer as expected. Try again.`,
    });
  };

  const record = (row: ApprovalRow, outcome: ApprovalOutcome | null) =>
    recordApproval(row.key, { account: account.id, kind: row.kind, item: row.item, outcome });

  const settle = async (
    row: ApprovalRow,
    move: ApprovalMove,
    outcomeOf: (move: ApprovalMove) => ApprovalOutcome | null,
  ) => {
    const done = await carryOut(row, move);
    if (done.move === null) {
      const { outcome } = row;
      const unfinished = outcome !== null && "move" in outcome && outcome.move.failed !== null;
      if (done.over && unfinished) record(row, null);
      return done.problem;
    }
    record(row, outcomeOf(done.move));
    return null;
  };

  const review = async (
    row: ApprovalRow,
    headSha: string,
    input: { readonly verdict: "approve" | "request-changes"; readonly body: string },
    outcome: ApprovalOutcome,
  ) => {
    if (reference === null) return gt`GitHub did not answer as expected. Try again.`;
    const result = await submitReview({
      environmentId,
      input: { ...reference, ...input, expectedHeadSha: headSha, comments: [] },
    });
    if (result._tag === "Failure") return problemOf(result);
    record(row, outcome);
    return null;
  };

  return {
    approve: (row: ApprovalRow, headSha: string, effect: ApprovalEffect) =>
      review(row, headSha, { verdict: "approve", body: "" }, { kind: "approved", headSha, effect }),

    requestChanges: (row: ApprovalRow, headSha: string, note: string) =>
      review(
        row,
        headSha,
        { verdict: "request-changes", body: note },
        { kind: "returned", headSha, note },
      ),

    passOn: (
      row: ApprovalRow,
      input: {
        readonly to: PullRequestActor;
        readonly message: string | null;
        /** False when GitHub asks a team of theirs and not the person, who has nothing to give up. */
        readonly own: boolean;
        /** The colleague was asked for a review before, so taking it back leaves them asked. */
        readonly alreadyAsked: boolean;
        readonly teamAsked: boolean;
      },
    ) =>
      settle(
        row,
        {
          assign: input.to.login,
          unassign: input.own ? account.login : null,
          keep: false,
          message: input.message,
          added: false,
          failed: null,
        },
        (move) => ({
          kind: "passed",
          to: input.to,
          teamAsked: input.teamAsked,
          move: { ...move, added: move.added && !input.alreadyAsked },
        }),
      ),

    /** Repeats the step that failed and those after it. */
    finish: (row: ApprovalRow, outcome: ApprovalOutcome & { readonly move: ApprovalMove }) =>
      settle(row, outcome.move, (move) =>
        outcome.kind === "taken-back" && move.failed === null ? null : { ...outcome, move },
      ),

    /** Whoever has the item keeps it. Only the text that did not get through is given up. */
    discardMessage: (row: ApprovalRow, outcome: ApprovalOutcome & { readonly kind: "passed" }) =>
      record(row, { ...outcome, move: { ...outcome.move, message: null, failed: null } }),

    takeBack: (row: ApprovalRow, outcome: ApprovalOutcome & { readonly kind: "passed" }) => {
      const { move, to } = outcome;
      const reviewLeftToTeam = row.kind === "review" && move.unassign === null;
      return settle(
        row,
        {
          assign: reviewLeftToTeam ? null : account.login,
          unassign: to.login,
          keep: !move.added,
          message: null,
          added: false,
          failed: null,
        },
        (back) => (back.failed === null ? null : { kind: "taken-back", from: to, move: back }),
      );
    },
  };
}
