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
import { isSaid, missingOf, sameLogin, sentBody } from "@t3tools/shared/lazurioApprovals";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { readableFailure } from "~/components/pullRequest/pullRequestDetail.logic";
import { useClientSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import {
  approvalEffect,
  EMPTY_DRAFT,
  includesLogin,
  isReady,
  isSameWork,
  personName,
  type ApprovalDraft,
  type ApprovalOutcome,
  type ApprovalRow,
  type ApprovalSending,
} from "./approvals.logic";
import {
  readApprovalComments,
  readApprovalWork,
  reassignApproval,
  recordApproval,
} from "./approvalsState";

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
        return gt`This request may have changed on GitHub meanwhile. Check it and decide again.`;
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
/** What an attempt changes in the draft. GitHub has confirmed all of it once nothing is left. */
type Attempt = Promise<Partial<ApprovalDraft>>;

const logins = (people: ReadonlyArray<PullRequestActor>) => people.map(({ login }) => login);

/**
 * Everything the page writes. The answer to a write can get lost, so only GitHub knows what it
 * has. Every attempt reads that first and writes only what is missing, and the person starts it.
 */
export function useApprovalDecisions({
  row,
  draft,
  environmentId,
  account,
  reference,
  work,
  holders,
}: {
  row: ApprovalRow;
  draft: ApprovalDraft;
  environmentId: EnvironmentId;
  /** The account the list was read with, which every write has to be made with too. */
  account: ApprovalAccount;
  /** Null for a request. */
  reference: PullRequestRef | null;
  /** Finished work as the person sees it, which is what they decide about. Null for a request. */
  work: PullRequestDetail | null;
  /** Who has the item on the person's screen. */
  holders: ReadonlyArray<PullRequestActor>;
}) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const quiet = { reportFailure: false };
  const reassign = useAtomCommand(reassignApproval, quiet);
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, quiet);
  const readWork = useAtomCommand(readApprovalWork, quiet);
  const readComments = useAtomCommand(readApprovalComments, quiet);
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, quiet);
  const requestReviewers = useAtomCommand(pullRequestEnvironment.requestReviewers, quiet);
  const comment = useAtomCommand(pullRequestEnvironment.comment, quiet);
  const me = account.login;
  const { item, kind } = row;

  const unexpected = gt`GitHub did not answer as expected. Try again.`;
  const workChanged = gt`This work has changed on GitHub meanwhile. Check it and decide again.`;
  const problemOf = (result: Failed) => {
    if (isAtomCommandOutcomeUnknown(result)) return unexpected;
    const failure = squashAtomCommandFailure(result);
    if (isApprovalsError(failure)) return failureText(failure);
    const text = readableFailure(failure, unexpected);
    // The server puts GitHub's own words after this, in English only.
    const said = text.startsWith(GITHUB_SAID) ? text.slice(GITHUB_SAID.length) : null;
    return said === null ? text : gt`GitHub refused it: ${{ detail: said }}`;
  };
  const problemOfWrite = (result: Failed, describe = (reason: string) => reason) =>
    isAtomCommandOutcomeUnknown(result)
      ? gt`The answer did not come, so it is not known what was written. Trying again is safe.`
      : describe(problemOf(result));
  /** What GitHub did not confirm once the first step was done, and why. */
  const withoutText = (to: PullRequestActor) => (reason: string) => {
    const text = gt`${{ name: personName(to) }} already has it, but GitHub did not confirm the text.`;
    return draft.form === "hand"
      ? `${text} ${reason} ${gt`You can delete the text and hand it over without it.`}`
      : `${text} ${reason}`;
  };
  const stillYours = (to: PullRequestActor) => (reason: string) =>
    `${gt`${{ name: personName(to) }} already has it, but GitHub did not confirm that it was taken off you.`} ${reason}`;
  const stillTheirs = (from: PullRequestActor) => (reason: string) =>
    `${gt`You have it again, but GitHub did not confirm that ${{ name: personName(from) }} no longer has it.`} ${reason}`;

  /** The work as GitHub has it right now. The server otherwise answers from its last read. */
  const readNow = async (reviewed: PullRequestRef) => {
    const forgotten = await invalidate({ environmentId, input: { reference: reviewed } });
    return forgotten._tag === "Failure"
      ? forgotten
      : readWork({ environmentId, input: { ...reviewed, allowStale: false } });
  };
  const ask = (reviewed: PullRequestRef, login: string, requested: boolean) =>
    requestReviewers({
      environmentId,
      input: { ...reviewed, reviewers: [{ id: login, kind: "user" }], requested },
    });

  const sending = (named: boolean): ApprovalSending =>
    draft.sent ?? { id: randomUUID(), named, gaveTo: null };
  const settle = (outcome: ApprovalOutcome | null) => {
    recordApproval({ account: account.id, kind, item, outcome });
    return EMPTY_DRAFT;
  };
  const passed = (
    to: PullRequestActor,
    message: string | null,
    { gaveTo, named }: ApprovalSending,
    teamAsked: boolean,
  ) =>
    settle({
      kind: "passed",
      to,
      message,
      added: gaveTo !== null && sameLogin(gaveTo, to.login),
      named,
      teamAsked,
    });

  const passRequest = async (to: PullRequestActor, message: string | null): Attempt => {
    const sent = sending(true);
    const result = await reassign({
      environmentId,
      input: {
        repository: item.repository,
        number: item.number,
        account: me,
        assign: to.login,
        unassign: me,
        seen: [me, ...logins(holders)],
        ...(message === null ? {} : { message: sentBody(message, sent.id) }),
      },
    });
    if (result._tag === "Failure") return { problem: problemOfWrite(result), sent };
    const { added, failed } = result.value;
    const now = added ? { ...sent, gaveTo: to.login } : sent;
    if (failed === null) return passed(to, message, now, false);
    const describe = failed.step === "message" ? withoutText(to) : stillYours(to);
    return { problem: describe(failureText(failed)), sent: now };
  };

  /** In the order the server keeps for a request: add, then write the message, then remove. */
  const passReview = async (
    reviewed: PullRequestRef,
    to: PullRequestActor,
    message: string | null,
  ): Attempt => {
    const read = await readNow(reviewed);
    if (read._tag === "Failure") return { problem: problemOf(read) };
    const { reviewers } = read.value;
    let sent = sending(includesLogin([...holders, ...reviewers], me));
    const missing = missingOf(
      // Asked only through a team, the person has nothing of their own to give up.
      { assign: to.login, unassign: sent.named ? me : null, seen: [me, ...logins(holders)] },
      logins(reviewers),
    );
    if (missing === null || !isReady(read.value)) {
      const isTheirs = includesLogin(reviewers, me) || includesLogin(reviewers, to.login);
      // Once neither of them has it, the person decides anew about what they see now.
      return { problem: workChanged, ...(isTheirs ? {} : { sent: null }) };
    }
    if (missing.add) {
      const result = await ask(reviewed, to.login, true);
      if (result._tag === "Failure") return { problem: problemOfWrite(result), sent };
      sent = { ...sent, gaveTo: to.login };
    }
    if (message !== null) {
      const body = sentBody(message, sent.id);
      // Whoever has just got it has not been told about it, whatever was written before.
      const earlier =
        draft.sent === null || missing.add
          ? null
          : await readComments({ environmentId, input: reviewed });
      if (earlier?._tag === "Failure") return { problem: problemOf(earlier), sent };
      if (earlier === null || !isSaid(earlier.value.comments, me, body)) {
        const result = await comment({ environmentId, input: { ...reviewed, body } });
        if (result._tag === "Failure")
          return { problem: problemOfWrite(result, withoutText(to)), sent };
      }
    }
    if (missing.remove) {
      const result = await ask(reviewed, me, false);
      if (result._tag === "Failure")
        return { problem: problemOfWrite(result, stillYours(to)), sent };
    }
    // A team stands among them as `owner/team`.
    const teamAsked = reviewers.some(({ login }) => login.includes("/"));
    return passed(to, message, sent, teamAsked);
  };

  return {
    /** A verdict about the version on screen. Only one with a text can be found again. */
    decide: async (form: "approve" | "changes", note: string): Attempt => {
      if (reference === null || work?.headSha === undefined) return { problem: unexpected };
      const { headSha } = work;
      const read = await readNow(reference);
      if (read._tag === "Failure") return { problem: problemOf(read) };
      const isAsked = ({ reviewers }: PullRequestDetail) => includesLogin(reviewers, me);
      const sent = sending(isAsked(work));
      const body = form === "approve" ? "" : sentBody(note, sent.id);
      const outcome: ApprovalOutcome =
        form === "approve"
          ? { kind: "approved", headSha, effect: approvalEffect(work) }
          : { kind: "returned", headSha, note };
      if (draft.sent !== null && form === "changes") {
        const earlier = await readComments({ environmentId, input: reference });
        if (earlier._tag === "Failure") return { problem: problemOf(earlier) };
        if (isSaid(earlier.value.comments, me, body)) return settle(outcome);
      }
      // After an attempt it may be the verdict itself that ended the request.
      if (draft.sent === null && isAsked(work) && !isAsked(read.value))
        return {
          problem: gt`GitHub no longer asks you for this check. If you still want to decide, send it again.`,
        };
      if (!isSameWork(form, work, read.value)) return { problem: workChanged };
      const result = await submitReview({
        environmentId,
        input: {
          ...reference,
          verdict: form === "approve" ? "approve" : "request-changes",
          body,
          expectedHeadSha: headSha,
          comments: [],
        },
      });
      return result._tag === "Failure"
        ? { problem: problemOfWrite(result), sent }
        : settle(outcome);
    },

    passOn: async (to: PullRequestActor, message: string | null): Attempt => {
      if (kind === "request") return passRequest(to, message);
      return reference === null ? { problem: unexpected } : passReview(reference, to, message);
    },

    /** The person has it as before. The colleague loses it only if this hand-over gave it to them. */
    takeBack: async ({
      to,
      added,
      named,
    }: ApprovalOutcome & { readonly kind: "passed" }): Attempt => {
      if (kind === "request") {
        const result = await reassign({
          environmentId,
          input: {
            repository: item.repository,
            number: item.number,
            account: me,
            assign: me,
            unassign: to.login,
            ...(added ? {} : { keep: true }),
          },
        });
        if (result._tag === "Failure") return { problem: problemOfWrite(result) };
        const { failed } = result.value;
        return failed === null ? settle(null) : { problem: stillTheirs(to)(failureText(failed)) };
      }
      if (reference === null) return { problem: unexpected };
      const read = await readNow(reference);
      if (read._tag === "Failure") return { problem: problemOf(read) };
      const missing = missingOf(
        { assign: named ? me : null, unassign: to.login, keep: !added },
        logins(read.value.reviewers),
      );
      if (missing === null || read.value.state !== "open") return { problem: workChanged };
      if (missing.add) {
        const result = await ask(reference, me, true);
        if (result._tag === "Failure") return { problem: problemOfWrite(result) };
      }
      if (missing.remove) {
        const result = await ask(reference, to.login, false);
        if (result._tag === "Failure")
          return { problem: problemOfWrite(result, named ? stillTheirs(to) : undefined) };
      }
      return settle(null);
    },
  };
}
