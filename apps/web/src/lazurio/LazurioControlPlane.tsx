import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { LayoutDashboardIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { useRightPanelStore } from "~/rightPanelStore";

import "./controlPlanePhone.css";

import {
  CONTROL_PLANE_NAME,
  CONTROL_PLANE_ROUTE,
  type ControlPlaneSnapshot,
  controlPlaneAttachment,
  parseControlPlaneSnapshot,
  withControlPlaneOpen,
  withControlPlaneRevision,
} from "./controlPlane";
import { useIsOwnBuddyChat } from "./mainChat";
import { PhoneOption } from "./PhoneOptions";

const parseData = (data: unknown): unknown => {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
};

const snapshots = new Map<string, ControlPlaneSnapshot>();
const snapshotListeners = new Set<() => void>();
const subscribeSnapshots = (listener: () => void) => {
  snapshotListeners.add(listener);
  return () => snapshotListeners.delete(listener);
};

/** A revision Buddy's window received; the panel's form reads the thread's latest one. */
export function receiveControlPlaneSnapshot(environmentId: string, snapshot: ControlPlaneSnapshot) {
  // When it arrived, so an open form judges its due times by then at the latest.
  snapshots.set(`${environmentId}:${snapshot.threadId}`, { ...snapshot, receivedAt: Date.now() });
  for (const listener of snapshotListeners) listener();
}

/** The thread's latest snapshot outside React, so an async send loop checks live revisions. */
export function getControlPlaneSnapshot(threadKey: string): ControlPlaneSnapshot | null {
  return snapshots.get(threadKey) ?? null;
}

/** The thread's latest Control Plane revision as Buddy's window received it, for the panel's form. */
export function useControlPlaneSnapshot(
  threadRef: ScopedThreadRef | null,
): ControlPlaneSnapshot | null {
  const key = threadRef === null ? null : `${threadRef.environmentId}:${threadRef.threadId}`;
  return useSyncExternalStore(subscribeSnapshots, () =>
    key === null ? null : (snapshots.get(key) ?? null),
  );
}

/** The thread's Control Plane as published now; each new revision replaces its open tab in place. */
export function useControlPlane(threadRef: ScopedThreadRef | null): ControlPlaneSnapshot | null {
  const [latest, setLatest] = useState<ControlPlaneSnapshot | null>(null);
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the server's EventSource of the thread's Control Plane
  useEffect(() => {
    if (environmentId === null || threadId === null) return;
    const ref = scopeThreadRef(environmentId, threadId);
    const events = new EventSource(
      `${CONTROL_PLANE_ROUTE}/events?threadId=${encodeURIComponent(threadId)}`,
    );
    events.addEventListener("snapshot", (event) => {
      const next = parseControlPlaneSnapshot(parseData(event.data));
      if (next === null || next.threadId !== threadId) return;
      setLatest(next);
      receiveControlPlaneSnapshot(environmentId, next);
      useRightPanelStore
        .getState()
        .lazurio(ref, true, (current) =>
          withControlPlaneRevision(current, controlPlaneAttachment(next)),
        );
    });
    return () => events.close();
  }, [environmentId, threadId]);
  // Another thread's last page is not this one's.
  return latest !== null && latest.threadId === threadId ? latest : null;
}

/**
 * Opens the Control Plane of Buddy's Chat in the right panel, null while he has published none. Every
 * other Chat asks for nothing. The header calls it, which stays while its options come and go.
 */
export function useBuddyControlPlane(threadRef: ScopedThreadRef): (() => void) | null {
  const isBuddy = useIsOwnBuddyChat(threadRef);
  const snapshot = useControlPlane(isBuddy ? threadRef : null);
  if (!isBuddy || snapshot === null) return null;
  return () =>
    useRightPanelStore
      .getState()
      .lazurio(threadRef, false, (current) =>
        withControlPlaneOpen(current, controlPlaneAttachment(snapshot)),
      );
}

/** The header's button, which a phone has among the options of the Chat. */
export function ControlPlaneButton({
  open,
  phone,
}: {
  readonly open: (() => void) | null;
  readonly phone: boolean;
}) {
  if (open === null) return null;
  return phone ? (
    <PhoneOption Icon={LayoutDashboardIcon} onSelect={open}>
      {CONTROL_PLANE_NAME}
    </PhoneOption>
  ) : (
    <Button
      aria-label={CONTROL_PLANE_NAME}
      onClick={open}
      size="icon-sm"
      title={CONTROL_PLANE_NAME}
      variant="ghost"
    >
      <LayoutDashboardIcon />
    </Button>
  );
}
