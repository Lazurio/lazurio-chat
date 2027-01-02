import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "~/connection/runtime";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { queryUpdatedAt, useEnvironmentQuery } from "~/state/query";
import {
  approvalKey,
  approvalRows,
  EMPTY_DRAFT,
  isWaiting,
  ownKey,
  type ApprovalDraft,
  type ApprovalRecord,
  type ApprovalRecords,
} from "./approvals.logic";
import { useChatsThatAsk } from "./approvalChats";

const MIN_INTERVAL_MS = 60_000;

const approvalsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:approvals",
  tag: WS_METHODS.approvalsList,
  staleTimeMs: MIN_INTERVAL_MS,
});

const listedAtAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.map(approvalsQuery({ environmentId, input: {} }), queryUpdatedAt),
);

export const approvalRequestQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:approvals:request",
  tag: WS_METHODS.approvalsRequest,
  staleTimeMs: 15_000,
  // Read again with the list, which may say that the open request is back with the person.
  refreshTrigger: ({ environmentId }) => listedAtAtom(environmentId),
});

export const approvalColleaguesQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:approvals:colleagues",
  tag: WS_METHODS.approvalsColleagues,
  staleTimeMs: MIN_INTERVAL_MS,
});

export const reassignApproval = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:approvals:reassign",
  tag: WS_METHODS.approvalsReassign,
});

export const finishApproval = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:approvals:finish",
  tag: WS_METHODS.approvalsFinish,
});

/** A request read once, to see what an earlier attempt got through. */
export const readApprovalRequest = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:approvals:request-now",
  tag: WS_METHODS.approvalsRequest,
});

/** Finished work read once, to compare it right before a decision about it is written. */
export const readApprovalWork = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:approvals:work",
  tag: WS_METHODS.pullRequestsDetail,
});

/** What was written about finished work, to find what an earlier attempt got through. */
export const readApprovalComments = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:approvals:comments",
  tag: WS_METHODS.pullRequestsActivity,
});

const approvalDraftsAtom = Atom.make<ReadonlyMap<string, ApprovalDraft>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio:approval-drafts"),
);

/** By `ownKey`. They outlive the page, so leaving it loses no text and sends nothing twice. */
export const useApprovalDrafts = () => useAtomValue(approvalDraftsAtom);

export function changeApprovalDraft(key: string, change: Partial<ApprovalDraft>) {
  const drafts = appAtomRegistry.get(approvalDraftsAtom);
  const draft = { ...(drafts.get(key) ?? EMPTY_DRAFT), ...change };
  appAtomRegistry.set(approvalDraftsAtom, new Map(drafts).set(key, draft));
}

/** An answer to a Chat in the person's own words, and whether it is the one they chose. */
interface OwnAnswer {
  readonly picked: boolean;
  readonly text: string;
}

const ownAnswersAtom = Atom.make<ReadonlyMap<string, OwnAnswer>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio:own-answers"),
);

export const useOwnAnswers = () => useAtomValue(ownAnswersAtom);

/** Keeps the words when a choice takes their place, and that the person is about to write some. */
export const keepOwnAnswer = (key: string, answer: OwnAnswer) =>
  appAtomRegistry.set(
    ownAnswersAtom,
    new Map(appAtomRegistry.get(ownAnswersAtom)).set(key, answer),
  );

const approvalRecordsAtom = Atom.make<ApprovalRecords>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio:approval-records"),
);

export const useApprovalRecords = () => useAtomValue(approvalRecordsAtom);

export function recordApproval(record: Omit<ApprovalRecord, "at" | "left">) {
  const next = new Map(appAtomRegistry.get(approvalRecordsAtom));
  next.set(ownKey(record.account, approvalKey(record.kind, record.item)), {
    ...record,
    at: Date.now(),
    left: false,
  });
  appAtomRegistry.set(approvalRecordsAtom, next);
}

/** After every attempt to write, since GitHub alone knows what became of it. */
export const readApprovalsAgain = (environmentId: EnvironmentId) =>
  appAtomRegistry.refresh(approvalsQuery({ environmentId, input: {} }));

let views = 0;

/**
 * Approvals came on screen. Returns what to do when they leave it. A Chat in a window of its own may
 * have them in its panel while this window shows their page, and the last one to go counts.
 */
export function enterApprovals() {
  views += 1;
  return () => {
    views -= 1;
    if (views === 0) leaveApprovals();
  };
}

/**
 * Decided rows stay only while the person can see them. What they wrote stays, but not why the last
 * attempt failed, which may be long over when they return.
 */
function leaveApprovals() {
  const records = appAtomRegistry.get(approvalRecordsAtom);
  const drafts = appAtomRegistry.get(approvalDraftsAtom);
  appAtomRegistry.set(
    approvalDraftsAtom,
    new Map([...drafts].map(([key, draft]) => [key, { ...draft, problem: null }])),
  );
  appAtomRegistry.set(
    approvalRecordsAtom,
    new Map([...records].map(([key, record]) => [key, { ...record, left: true }])),
  );
}

/**
 * The one reading of the list, shared by the page and the count at its entry. It repeats every few
 * minutes and when the person returns to the window, and not at all while nobody uses it.
 */
export function useApprovals() {
  const environmentId = usePrimaryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null ? null : approvalsQuery({ environmentId, input: {} }),
  );
  useLiveRefresh(query.refresh, {
    enabled: environmentId !== null,
    key: `approvals:${environmentId}`,
    minIntervalMs: MIN_INTERVAL_MS,
  });
  return { environmentId, query };
}

/**
 * How many items wait, as text, or null when nothing is known to. Chats say it themselves, so when
 * GitHub does not answer, they are counted with a plus.
 */
export function useApprovalsCount(): string | null {
  const { query } = useApprovals();
  const records = useApprovalRecords();
  const chats = useChatsThatAsk().length;
  // Not yet, which is soon over.
  if (query.data === null && query.error === null) return null;
  const isKnown = query.data !== null && query.isSuccess;
  const rows = isKnown ? approvalRows(query.data, query.dataUpdatedAt, records) : [];
  const count = chats + rows.filter(isWaiting).length;
  const more = !isKnown || query.data.pullRequests.hasMore || query.data.issues.hasMore;
  return count === 0 ? null : more ? `${count}+` : String(count);
}
