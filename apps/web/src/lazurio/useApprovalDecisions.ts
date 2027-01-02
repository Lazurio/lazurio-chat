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
import { isSaid, missingOf, sentBody } from "@t3tools/shared/lazurioApprovals";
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
  askedThrough,
  EMPTY_DRAFT,
  includesLogin,
  isReady,
  isSameWork,
  isTeam,
  personName,
  versionOf,
  type ApprovalDraft,
  type ApprovalOutcome,
  type ApprovalRow,
  type ApprovalSending,
} from "./approvals.logic";
import {
  finishApproval,
  readApprovalComments,
  readApprovalRequest,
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
        return gt`GitHub did not change who has it. Your account may not have the right to do it here, or this person cannot take it.`;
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
/** The server's words when GitHub gave it no answer. */
const GITHUB_SILENT = /^(?:Could not reach GitHub at |GitHub returned HTTP 5)/;

type Failed = Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>;
/** Nobody knows what became of it, neither the app nor the server. */
const isAnswerLost = (result: Failed) =>
  isAtomCommandOutcomeUnknown(result) ||
  GITHUB_SILENT.test(readableFailure(squashAtomCommandFailure(result), ""));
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
  /** Who had the item when the screen last read it. */
  holders: ReadonlyArray<PullRequestActor>;
}) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const quiet = { reportFailure: false };
  const reassign = useAtomCommand(reassignApproval, quiet);
  const finish = useAtomCommand(finishApproval, quiet);
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, quiet);
  const readRequest = useAtomCommand(readApprovalRequest, quiet);
  const readWork = useAtomCommand(readApprovalWork, quiet);
  const readComments = useAtomCommand(readApprovalComments, quiet);
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, quiet);
  const requestReviewers = useAtomCommand(pullRequestEnvironment.requestReviewers, quiet);
  const comment = useAtomCommand(pullRequestEnvironment.comment, quiet);
  const me = account.login;
  const { item, kind } = row;
  const request = { repository: item.repository, number: item.number };

  const unexpected = gt`GitHub did not answer as expected. Try again.`;
  const workChanged = gt`This work has changed on GitHub meanwhile. Check it and decide again.`;
  const problemOf = (result: Failed) => {
    if (isAnswerLost(result)) return unexpected;
    const failure = squashAtomCommandFailure(result);
    if (isApprovalsError(failure)) return failureText(failure);
    const text = readableFailure(failure, unexpected);
    // The server puts GitHub's own words after this, in English only.
    const said = text.startsWith(GITHUB_SAID) ? text.slice(GITHUB_SAID.length) : null;
    return said === null ? text : gt`GitHub refused it: ${{ detail: said }}`;
  };
  const problemOfWrite = (result: Failed, describe?: (reason: string) => string) => {
    if (isAnswerLost(result))
      return gt`The answer did not come, so it is not known what was written. Trying again is safe.`;
    const reason = problemOf(result);
    return describe?.(reason) ?? reason;
  };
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
  /** GitHub leaves out whom it does not know without a word, so only a new read confirms it. */
  const askInstead = async (reviewed: PullRequestRef, login: string) => {
    const asked = await ask(reviewed, login, true);
    const read = asked._tag === "Failure" ? asked : await readNow(reviewed);
    if (read._tag === "Failure") return problemOfWrite(read);
    return includesLogin(read.value.reviewers, login)
      ? null
      : failureText({ reason: "unassignable" });
  };

  const settle = (outcome: ApprovalOutcome | null) => {
    recordApproval({ account: account.id, kind, item, outcome });
    return EMPTY_DRAFT;
  };
  const seen = logins(holders);
  /** GitHub may have the last one. Other words, or for somebody else, are a sending of their own. */
  const sendingOf = (text: string, to: string | null): ApprovalSending =>
    draft.sent?.text === text && draft.sent.to === to ? draft.sent : { id: randomUUID(), text, to };
  /** Whoever has yet to get the item has not been told, whatever an earlier attempt wrote. */
  const sendingTo = (
    { login }: PullRequestActor,
    message: string | null,
    now: ReadonlyArray<PullRequestActor>,
  ) => {
    const sent = sendingOf(message ?? "", login);
    return includesLogin(now, login) ? sent : { ...sent, id: randomUUID() };
  };

  const passRequest = async (to: PullRequestActor, message: string | null): Attempt => {
    const read = draft.sent === null ? null : await readRequest({ environmentId, input: request });
    if (read?._tag === "Failure") return { problem: problemOf(read) };
    const sent = sendingTo(to, message, read?.value.assignees ?? []);
    const result = await reassign({
      environmentId,
      input: {
        ...request,
        account: me,
        assign: to.login,
        unassign: me,
        seen,
        ...(message === null ? {} : { message: sentBody(message, sent.id) }),
      },
    });
    if (result._tag === "Failure") return { problem: problemOfWrite(result), sent };
    const { added, failed } = result.value;
    if (failed === null)
      return settle({ kind: "passed", to, from: me, message, added, teamAsked: false });
    const describe = failed.step === "message" ? withoutText(to) : stillYours(to);
    return { problem: describe(failureText(failed)), sent };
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
    // What a team was asked for stays with the team as well.
    const from = askedThrough(holders, me) ?? me;
    const missing = missingOf(
      { assign: to.login, unassign: from, keep: isTeam(from), seen },
      logins(reviewers),
    );
    if (missing === null || !isReady(read.value)) return { problem: workChanged };
    const sent = sendingTo(to, message, reviewers);
    if (missing.add) {
      const problem = await askInstead(reviewed, to.login);
      if (problem !== null) return { problem, sent };
    }
    if (message !== null) {
      const body = sentBody(message, sent.id);
      const earlier =
        sent === draft.sent ? await readComments({ environmentId, input: reviewed }) : null;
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
    const teamAsked = reviewers.some(({ login }) => isTeam(login));
    return settle({ kind: "passed", to, from, message, added: missing.add, teamAsked });
  };

  return {
    /** A verdict about the version on screen. Only one with a text can be found again. */
    decide: async (form: "approve" | "changes", note: string): Attempt => {
      if (reference === null || work?.headSha === undefined) return { problem: unexpected };
      const { headSha } = work;
      const read = await readNow(reference);
      if (read._tag === "Failure") return { problem: problemOf(read) };
      const sent = form === "approve" ? null : sendingOf(note, null);
      const body = sent === null ? "" : sentBody(note, sent.id);
      const version = versionOf(work);
      const outcome: ApprovalOutcome =
        form === "approve"
          ? { kind: "approved", version, effect: approvalEffect(work) }
          : { kind: "returned", version, note };
      if (sent !== null && sent === draft.sent) {
        const earlier = await readComments({ environmentId, input: reference });
        if (earlier._tag === "Failure") return { problem: problemOf(earlier) };
        if (isSaid(earlier.value.comments, me, body)) return settle(outcome);
      }
      // Once the screen says that GitHub no longer asks them, the person may still decide.
      const from = askedThrough(holders, me);
      const { reviewers } = read.value;
      const isAsSeen =
        (from === undefined || includesLogin(reviewers, from)) &&
        reviewers.every(({ login }) => includesLogin(holders, login));
      if (!isAsSeen || !isSameWork(form, work, read.value)) return { problem: workChanged };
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

    /** The request is done. The server writes the text before it closes it. */
    finish: async (message: string | null): Attempt => {
      const sent = sendingOf(message ?? "", null);
      const result = await finish({
        environmentId,
        input: {
          ...request,
          account: me,
          seen,
          done: true,
          ...(message === null ? {} : { message: sentBody(message, sent.id) }),
        },
      });
      if (result._tag === "Success") return settle({ kind: "finished", message });
      const failure = squashAtomCommandFailure(result);
      // Then somebody else closed it or has it, and this attempt wrote nothing.
      const isMoved = isApprovalsError(failure) && failure.reason === "moved";
      return { problem: problemOfWrite(result), sent: isMoved ? null : sent };
    },

    /** The request is open again, with whoever had it. */
    reopen: async (): Attempt => {
      const input = { ...request, account: me, seen, done: false };
      const result = await finish({ environmentId, input });
      return result._tag === "Failure" ? { problem: problemOfWrite(result) } : settle(null);
    },

    passOn: async (to: PullRequestActor, message: string | null): Attempt => {
      if (kind === "request") return passRequest(to, message);
      return reference === null ? { problem: unexpected } : passReview(reference, to, message);
    },

    /** The person has it as before. The colleague loses it only if this hand-over gave it to them. */
    takeBack: async ({
      to,
      from,
      added,
    }: ApprovalOutcome & { readonly kind: "passed" }): Attempt => {
      if (kind === "request") {
        const result = await reassign({
          environmentId,
          input: {
            ...request,
            account: me,
            assign: me,
            unassign: to.login,
            seen,
            keep: !added,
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
        { assign: from, unassign: to.login, keep: !added, seen },
        logins(read.value.reviewers),
      );
      // What a team is no longer asked for is not the person's to ask it again.
      if (missing === null || (missing.add && isTeam(from)) || read.value.state !== "open")
        return { problem: workChanged };
      if (missing.add) {
        const problem = await askInstead(reference, me);
        if (problem !== null) return { problem };
      }
      if (missing.remove) {
        const result = await ask(reference, to.login, false);
        if (result._tag === "Failure")
          return { problem: problemOfWrite(result, isTeam(from) ? undefined : stillTheirs(to)) };
      }
      return settle(null);
    },
  };
}
