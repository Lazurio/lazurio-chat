import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useComposerDraftModelState, useComposerDraftStore } from "~/composerDraftStore";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { draftModelSelectionApplies } from "~/lib/chatThreadActions";
import {
  providerInstanceEntriesFor,
  resolveSelectableProviderInstanceEntry,
} from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useProject, useServerConfigs, useThreadShell } from "~/state/entities";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { nearestLimit, type NearestLimit } from "./usageLimit";

/** Opens Usage and shows how much is left of the limit that the open chat runs into first. */
export function UsageRing() {
  const { shownTarget } = useShownThreadRouteTarget();
  const [hiddenEntries] = useHiddenNavigationEntries();
  if (hiddenEntries.includes("usage")) return null;
  return shownTarget === null ? <Ring limit={null} /> : <ChatRing target={shownTarget} />;
}

function ChatRing({ target }: { readonly target: ThreadRouteTarget }) {
  const thread = useThreadShell(target.kind === "server" ? target.threadRef : null);
  const session = useComposerDraftStore((store) =>
    target.kind === "draft" ? store.getDraftSession(target.draftId) : null,
  );
  const chat = thread ?? session;
  return chat ? <LimitRing target={target} thread={thread} chat={chat} /> : <Ring limit={null} />;
}

/** Reads only what the server already sent for Usage and the thread details. */
function LimitRing({
  target,
  thread,
  chat,
}: {
  readonly target: ThreadRouteTarget;
  readonly thread: EnvironmentThreadShell | null;
  readonly chat: ScopedProjectRef;
}) {
  const { environmentId, projectId } = chat;
  const draft = useComposerDraftModelState(
    target.kind === "server" ? target.threadRef : target.draftId,
  );
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const config = useServerConfigs().get(environmentId);
  const nowMinute = useNowMinute();
  if (!config) return <Ring limit={null} />;

  const picked = draftModelSelectionApplies(draft, thread?.latestRun != null)
    ? draft.activeProvider
    : null;
  const entries = providerInstanceEntriesFor(providers, config.settings, projectId);
  // The agent that the composer shows for this chat.
  const entry =
    [picked, thread?.modelSelection.instanceId, project?.defaultModelSelection?.instanceId]
      .map((id) =>
        entries.find((item) => item.instanceId === id && item.enabled && item.isAvailable),
      )
      .find((item) => item !== undefined) ??
    resolveSelectableProviderInstanceEntry(entries, undefined);
  if (!entry) return <Ring limit={null} />;
  const model =
    [
      picked && draft.modelSelectionByProvider[picked],
      thread?.modelSelection,
      project?.defaultModelSelection,
    ].find((selection) => selection && selection.instanceId === entry.instanceId)?.model ?? null;
  return (
    <Ring
      limit={nearestLimit({
        providerInstanceId: entry.instanceId,
        model,
        providers,
        sources: config.usageLimitSources ?? [],
        now: Date.parse(`${nowMinute}:00Z`),
      })}
    />
  );
}

function Ring({ limit }: { readonly limit: NearestLimit | null }) {
  const gt = useGT();
  const navigate = useNavigate();
  const names = {
    session: gt`Session limit`,
    weekly: gt`Weekly limit`,
    monthly: gt`Monthly limit`,
    other: limit?.label ?? "",
  };
  const label = limit
    ? gt`${{ limit: names[limit.kind] }} · ${{ left: limit.left }}% left`
    : gt`Usage`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          variant="ghost-muted"
          size="icon-sm-pill"
          className="size-8.5 shrink-0 pointer-coarse:size-11"
          onClick={() => void navigate({ to: "/usage" })}
        />
      }
      label={label}
      align="end"
    >
      <svg aria-hidden viewBox="0 0 24 24" fill="none" className="size-5">
        <circle cx="12" cy="12" r="9" strokeWidth="1.75" className="stroke-current opacity-35" />
        <circle
          cx="12"
          cy="12"
          r="9"
          pathLength="100"
          strokeWidth="2.4"
          strokeDasharray={`${limit?.left ?? 0} 100`}
          transform="rotate(-90 12 12)"
          className="stroke-current"
        />
        <path d="M12 9l3 3-3 3-3-3z" className="fill-current opacity-60" />
      </svg>
    </SharedTooltipTrigger>
  );
}
