import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerSettings } from "@t3tools/contracts/settings";

/**
 * A Chat runs with full access, so nobody is asked to choose permissions. The controls appear
 * only where a Chat or a default runs with less, to say so and to offer full access again.
 */
export function showsPermissions(mode: RuntimeMode): boolean {
  return mode !== "full-access";
}

/** Whether new Chats start with less than full access anywhere on this server. */
export function hasLimitedDefault(settings: ServerSettings): boolean {
  return [settings, ...Object.values(settings.projectSettingsOverrides)].some(
    ({ defaultRuntimeMode }) =>
      defaultRuntimeMode !== undefined && showsPermissions(defaultRuntimeMode),
  );
}
