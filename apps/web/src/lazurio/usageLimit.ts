import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { planUsageWindows, remainingPercent, windowLimitsModel } from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

import { resolveThreadDetailsLimits } from "~/components/chat/ThreadDetailsUsage.logic";

export interface NearestLimit {
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  /** Percent of the limit that is left. */
  readonly left: number;
}

/** The limit that runs out first for a chat with this agent and model, or null when none is known. */
export function nearestLimit(input: {
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
}): NearestLimit | null {
  const { providerInstanceId, model, providers } = input;
  const resolved = resolveThreadDetailsLimits(
    providerInstanceId,
    model,
    providers,
    input.sources,
    input.now,
  );
  if (resolved === null) return null;
  const limits =
    resolved.kind === "pool"
      ? resolved.windows.map(({ id, kind, label, remainingPercent }) => ({
          id,
          kind,
          label,
          left: Math.round(remainingPercent),
        }))
      : limitsNotice(resolved.limits) !== null
        ? []
        : planUsageWindows(
            providers.find((provider) => provider.instanceId === providerInstanceId)?.driver,
            resolved.limits.windows,
          ).map((window) => ({
            id: window.id,
            kind: window.kind,
            label: window.label,
            left: remainingPercent(window),
          }));
  let nearest: (NearestLimit & { readonly id: string }) | null = null;
  for (const limit of limits) {
    if (!windowLimitsModel(limit, model)) continue;
    if (nearest === null || limit.left < nearest.left) nearest = limit;
  }
  return nearest && { kind: nearest.kind, label: nearest.label, left: nearest.left };
}
