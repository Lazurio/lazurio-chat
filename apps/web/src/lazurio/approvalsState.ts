import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "~/connection/runtime";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import {
  approvalRows,
  isUnsent,
  isWaiting,
  type ApprovalRecord,
  type ApprovalRecords,
} from "./approvals.logic";

const MIN_INTERVAL_MS = 60_000;

const approvalsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:approvals",
  tag: WS_METHODS.approvalsList,
  staleTimeMs: MIN_INTERVAL_MS,
});

export const approvalRequestQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:approvals:request",
  tag: WS_METHODS.approvalsRequest,
  staleTimeMs: 15_000,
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

const approvalRecordsAtom = Atom.make<ApprovalRecords>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio:approval-records"),
);

export const useApprovalRecords = () => useAtomValue(approvalRecordsAtom);

export function recordApproval(key: string, record: Omit<ApprovalRecord, "at" | "left">) {
  const next = new Map(appAtomRegistry.get(approvalRecordsAtom));
  next.set(key, { ...record, at: Date.now(), left: false });
  appAtomRegistry.set(approvalRecordsAtom, next);
}

/** Decided rows stay only while the person can see them, or until what they wrote is sent. */
export function leaveApprovals() {
  const records = appAtomRegistry.get(approvalRecordsAtom);
  if (records.size === 0) return;
  appAtomRegistry.set(
    approvalRecordsAtom,
    new Map(
      [...records].map(([key, record]) => [
        key,
        isUnsent(record.outcome) ? record : { ...record, left: true },
      ]),
    ),
  );
}

/**
 * The one reading of the list, shared by the page and the count at its entry. It repeats at most
 * once a minute, and not at all while nobody uses the window.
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

/** How many items wait, as text, or null when that is not known or nothing does. */
export function useApprovalsCount(): string | null {
  const { query } = useApprovals();
  const records = useApprovalRecords();
  if (query.data === null || !query.isSuccess) return null;
  const rows = approvalRows(query.data, query.dataUpdatedAt, records);
  const count = rows.filter((row) => isWaiting(row.outcome)).length;
  const more = query.data.pullRequests.hasMore || query.data.issues.hasMore;
  return count === 0 ? null : more ? `${count}+` : String(count);
}
