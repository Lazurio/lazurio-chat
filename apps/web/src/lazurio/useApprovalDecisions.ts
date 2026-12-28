import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ApprovalsError,
  type ApprovalAccount,
  type ApprovalsFailureReason,
} from "@t3tools/contracts/lazurioApprovals";
import type {
  PullRequestActor,
  PullRequestDetail,
  PullRequestRef,
} from "@t3tools/contracts/pullRequest";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { readableFailure } from "~/components/pullRequest/pullRequestDetail.logic";
import { useClientSettings } from "~/hooks/useSettings";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import {
  approvalEffect,
  EMPTY_DRAFT,
  includesLogin,
  sameLogin,
  workChange,
  type ApprovalDraft,
  type ApprovalMove,
  type ApprovalOutcome,
  type ApprovalRow,
} from "./approvals.logic";
import { readApprovalWork, reassignApproval, recordApproval } from "./approvalsState";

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
        return gt`This request may have changed on GitHub meanwhile. Nothing was written. Check it and decide again.`;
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

type Failed = Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>;

type Moved =
  | { readonly move: ApprovalMove; readonly problem: null }
  /** `over` when the item is no longer where the move left it, so repeating it leads nowhere. */
  | { readonly move: null; readonly problem: string; readonly over?: boolean };

/**
 * Everything the page writes. Each call resolves to what changes in the draft of the item, which is
 * empty once GitHub has all of it.
 */
export function useApprovalDecisions({
  environmentId,
  account,
  reference,
  work,
}: {
  environmentId: EnvironmentId;
  /** The account the list was read with, which every write has to be made with too. */
  account: ApprovalAccount;
  /** Null for a request, or without a project to reach GitHub through. */
  reference: PullRequestRef | null;
  /** Finished work as the person sees it, which is what they decide about. Null for a request. */
  work: PullRequestDetail | null;
}) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const quiet = { reportFailure: false };
  const reassign = useAtomCommand(reassignApproval, quiet);
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, quiet);
  const readWork = useAtomCommand(readApprovalWork, quiet);
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, quiet);
  const requestReviewers = useAtomCommand(pullRequestEnvironment.requestReviewers, quiet);
  const comment = useAtomCommand(pullRequestEnvironment.comment, quiet);
  const unexpected = gt`GitHub did not answer as expected. Try again.`;
  const problemOf = (result: Failed) => {
    const failure = squashAtomCommandFailure(result);
    if (isApprovalsError(failure)) return failureText(failure);
    const text = readableFailure(failure, unexpected);
    // The server puts GitHub's own words after this, in English only.
    const said = text.startsWith(GITHUB_SAID) ? text.slice(GITHUB_SAID.length) : null;
    return said === null ? text : gt`GitHub refused it: ${{ detail: said }}`;
  };
  /** For what would be on GitHub twice if it were sent again after only its answer got lost. */
  const problemOfText = (result: Failed) =>
    isAtomCommandOutcomeUnknown(result)
      ? gt`The answer did not come, so it may already be on GitHub. Check it there before you try again.`
      : problemOf(result);

  /** The work as GitHub has it right now, or why the decision must not be written. */
  const readNow = async (
    reviewed: PullRequestRef,
    changeOf: (now: PullRequestDetail) => ReturnType<typeof workChange>,
  ) => {
    // The server otherwise answers from what it read up to a minute ago.
    const forgotten = await invalidate({ environmentId, input: { reference: reviewed } });
    const result =
      forgotten._tag === "Failure"
        ? forgotten
        : await readWork({ environmentId, input: { ...reviewed, allowStale: false } });
    if (result._tag === "Failure") return { now: null, problem: problemOf(result) };
    switch (changeOf(result.value)) {
      case null:
        return { now: result.value, problem: null };
      case "not-asked":
        return {
          now: null,
          problem: gt`This check is no longer asked of you. Nothing was written.`,
        };
      case "changed":
        return {
          now: null,
          problem: gt`This work has changed on GitHub meanwhile. Nothing was written. Check it and decide again.`,
        };
    }
  };

  const moveRequest = async (
    row: ApprovalRow,
    move: ApprovalMove & { readonly assign: string },
  ): Promise<Moved> => {
    const { repository, number } = row.item;
    const { assign, failed, seen } = move;
    const result = await reassign({
      environmentId,
      input: {
        repository,
        number,
        account: account.login,
        assign,
        // Once only the message is missing, whoever has the request now keeps it.
        ...(move.unassign === null || failed?.step === "message"
          ? {}
          : { unassign: move.unassign }),
        ...(move.keep ? { keep: true } : {}),
        ...(move.message === null ? {} : { message: move.message }),
        ...(failed !== null ? { resume: true } : seen === undefined ? {} : { seen }),
      },
    });
    if (result._tag === "Success") {
      const { value } = result;
      return {
        problem: null,
        move: {
          ...move,
          added: move.added || value.added,
          failed: value.failed && { step: value.failed.step, text: failureText(value.failed) },
        },
      };
    }
    if (failed === null && seen !== undefined && isAtomCommandOutcomeUnknown(result)) {
      // The server may have done any part of it. Repeating it as unfinished does only the rest.
      const text = gt`The answer did not come, so it is not known what was written. Trying again adds only what is missing.`;
      const added = !seen.some((login) => sameLogin(login, assign));
      return { problem: null, move: { ...move, added, failed: { step: "answer", text } } };
    }
    const failure = squashAtomCommandFailure(result);
    const over = isApprovalsError(failure) && failure.reason === "moved";
    return { move: null, problem: problemOf(result), over };
  };

  /** The same order as the server keeps for a request: add, then remove, then write the message. */
  const moveReview = async (reviewed: PullRequestRef, move: ApprovalMove): Promise<Moved> => {
    const ask = (login: string, requested: boolean) =>
      requestReviewers({
        environmentId,
        input: { ...reviewed, reviewers: [{ id: login, kind: "user" }], requested },
      });
    if (move.failed === null && move.assign !== null) {
      const result = await ask(move.assign, true);
      if (result._tag === "Failure") return { move: null, problem: problemOf(result) };
    }
    if (move.unassign !== null && !move.keep && move.failed?.step !== "message") {
      const result = await ask(move.unassign, false);
      if (result._tag === "Failure") {
        // With nobody added first, nothing has changed yet.
        if (move.assign === null) return { move: null, problem: problemOf(result) };
        const failed = { step: "unassign", text: problemOf(result) } as const;
        return { problem: null, move: { ...move, failed } };
      }
    }
    if (move.message !== null) {
      const result = await comment({ environmentId, input: { ...reviewed, body: move.message } });
      if (result._tag === "Failure") {
        const failed = { step: "message", text: problemOfText(result) } as const;
        return { problem: null, move: { ...move, failed } };
      }
    }
    return { problem: null, move: { ...move, failed: null } };
  };

  const carryOut = (row: ApprovalRow, move: ApprovalMove): Promise<Moved> => {
    if (row.kind === "review" && reference !== null) return moveReview(reference, move);
    if (row.kind === "request" && move.assign !== null)
      return moveRequest(row, { ...move, assign: move.assign });
    return Promise.resolve({ move: null, problem: unexpected });
  };

  const record = ({ kind, item }: ApprovalRow, outcome: ApprovalOutcome | null) =>
    recordApproval({ account: account.id, kind, item, outcome });

  const settle = async (
    row: ApprovalRow,
    move: ApprovalMove,
    outcomeOf: (move: ApprovalMove) => ApprovalOutcome | null,
  ): Promise<Partial<ApprovalDraft>> => {
    const done = await carryOut(row, move);
    if (done.move === null) {
      const { outcome } = row;
      const unfinished = outcome !== null && "move" in outcome && outcome.move.failed !== null;
      if (done.over && unfinished) record(row, null);
      return { problem: done.problem };
    }
    const outcome = outcomeOf(done.move);
    record(row, outcome);
    // Until the colleague has all of it, the draft is where the person finds what they wrote.
    return outcome?.kind === "passed" && done.move.failed === null ? EMPTY_DRAFT : {};
  };

  const review = async (
    row: ApprovalRow,
    form: "approve" | "changes",
    body: string,
    outcomeOf: (headSha: string) => ApprovalOutcome,
  ): Promise<Partial<ApprovalDraft>> => {
    if (reference === null || work?.headSha === undefined) return { problem: unexpected };
    const { headSha } = work;
    const { problem } = await readNow(reference, (now) =>
      workChange(form, account.login, work, now),
    );
    if (problem !== null) return { problem };
    const verdict = form === "approve" ? "approve" : "request-changes";
    const result = await submitReview({
      environmentId,
      input: { ...reference, verdict, body, expectedHeadSha: headSha, comments: [] },
    });
    if (result._tag === "Failure") return { problem: problemOfText(result) };
    record(row, outcomeOf(headSha));
    return EMPTY_DRAFT;
  };

  return {
    approve: (row: ApprovalRow) =>
      review(row, "approve", "", (headSha) => ({
        kind: "approved",
        headSha,
        effect: work === null ? "merge" : approvalEffect(work),
      })),

    requestChanges: (row: ApprovalRow, note: string) =>
      review(row, "changes", note, (headSha) => ({ kind: "returned", headSha, note })),

    passOn: async (
      row: ApprovalRow,
      to: PullRequestActor,
      message: string | null,
      /** Who has the item on the person's screen. */
      holders: ReadonlyArray<PullRequestActor>,
    ) => {
      const start = { assign: to.login, keep: false, message, failed: null };
      if (row.kind === "request") {
        const seen = holders.map(({ login }) => login);
        return settle(row, { ...start, unassign: account.login, seen, added: false }, (move) => ({
          kind: "passed",
          to,
          teamAsked: false,
          move,
        }));
      }
      if (reference === null || work === null) return { problem: unexpected };
      const { now, problem } = await readNow(reference, (read) =>
        workChange("hand", account.login, work, read),
      );
      if (now === null) return { problem };
      const asked = (login: string) => includesLogin(now.reviewers, login);
      // A team stands among them as `owner/team`.
      const teamAsked = now.reviewers.some(({ login }) => login.includes("/"));
      return settle(
        row,
        {
          ...start,
          // Asked only through a team, the person has nothing of their own to give up.
          unassign: asked(account.login) ? account.login : null,
          added: !asked(to.login),
        },
        (move) => ({ kind: "passed", to, teamAsked, move }),
      );
    },

    /** Repeats the step that failed and those after it. */
    finish: (row: ApprovalRow, outcome: ApprovalOutcome & { readonly move: ApprovalMove }) =>
      settle(row, outcome.move, (move) =>
        outcome.kind === "taken-back" && move.failed === null ? null : { ...outcome, move },
      ),

    /** Whoever has the item keeps it. Only the text that did not get through is given up. */
    discardMessage: (row: ApprovalRow, outcome: ApprovalOutcome & { readonly kind: "passed" }) => {
      record(row, { ...outcome, move: { ...outcome.move, message: null, failed: null } });
      return EMPTY_DRAFT;
    },

    takeBack: async (
      row: ApprovalRow,
      outcome: ApprovalOutcome & { readonly kind: "passed" },
    ): Promise<Partial<ApprovalDraft>> => {
      const { move, to } = outcome;
      if (reference !== null) {
        // The server makes sure of the same for a request.
        const { problem } = await readNow(reference, ({ reviewers, state }) =>
          state === "open" && includesLogin(reviewers, to.login) ? null : "changed",
        );
        if (problem !== null) return { problem };
      }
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
