import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  INCOGNITO_BROWSER_PROFILE_ID,
} from "@t3tools/contracts/browserProfile";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg, useMessages } from "gt-react";

import type { SettingsSearchItem } from "~/components/settings/settingsSearch";
import { environmentServerConfigsAtom } from "~/state/server";

// An Environment has one browser for everyone in it, so T3's profiles would separate nothing there.
// See docs/internals/lazurio-environment-browser.md.

const SHARED_BROWSER = msg("Shared browser");
const PROFILES = [
  { id: DEFAULT_BROWSER_PROFILE_ID, name: SHARED_BROWSER },
  { id: INCOGNITO_BROWSER_PROFILE_ID, name: msg("Incognito window") },
];

const sharesBrowser = (config: Pick<ServerConfig, "lazurioManagedFolder"> | null | undefined) =>
  config?.lazurioManagedFolder !== undefined;

/** What the panel offers in this Environment instead of T3's profiles, or null outside one. */
export function useSharedBrowserProfiles(environmentId: EnvironmentId | null) {
  const messages = useMessages();
  const shared = useAtomValue(
    environmentServerConfigsAtom,
    (configs) => environmentId !== null && sharesBrowser(configs.get(environmentId)),
  );
  return shared ? PROFILES.map(({ id, name }) => ({ id, name: messages(name) })) : null;
}

/** The same for one tab. A profile that the person saved in T3 is the shared browser too. */
export function useSharedBrowserProfile(environmentId: EnvironmentId, profileId: string) {
  const profiles = useSharedBrowserProfiles(environmentId);
  return profiles && (profiles.find(({ id }) => id === profileId) ?? profiles[0]!);
}

/** What Settings has to say about these environments. T3's profiles stay for any other one. */
export function browserSettingsFor(
  environments: ReadonlyArray<{
    readonly serverConfig: Pick<ServerConfig, "lazurioManagedFolder"> | null;
  }>,
) {
  const sharing = environments.filter(({ serverConfig }) => sharesBrowser(serverConfig)).length;
  return { shared: sharing > 0, profiles: sharing === 0 || sharing < environments.length };
}

const T3_PROFILE_ITEMS = new Set(["browser-profiles", "browser-default-profile"]);
export const SHARED_BROWSER_ITEM: SettingsSearchItem = {
  id: "shared-browser",
  title: SHARED_BROWSER,
  to: "/settings/browser",
  searchTerms: [msg("Browser profiles"), msg("incognito sign-ins logins cookies")],
};

/** The search of Settings and the command palette, with what Settings shows. */
export const browserSearchItems = (
  items: ReadonlyArray<SettingsSearchItem>,
  shared: boolean,
  profiles: boolean,
) => [
  ...(profiles ? items : items.filter(({ id }) => !T3_PROFILE_ITEMS.has(id))),
  ...(shared ? [SHARED_BROWSER_ITEM] : []),
];
