import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg } from "gt-react";
import { use } from "react";

import type { SettingsSearchItem } from "~/components/settings/settingsSearch";
import { environmentServerConfigsAtom } from "~/state/server";
import { useOffersPanels } from "./buddyPanels";
import { ShellPanel } from "./shellPanelState";
import { worksInFolder } from "./workFolder";

// Agents do the work that the terminal is for, so people in a Lazurio Environment see it only after
// someone turns it on in Settings. Anywhere else T3 shows it as always.

type Config = Pick<ServerConfig, "lazurioManagedFolder" | "settings">;

const showsTerminal = (config: Config) => !worksInFolder(config) || config.settings.lazurioTerminal;

/** Whether this environment's Chats show the terminal. */
export function useShowsTerminal(environmentId: EnvironmentId | null) {
  // Until the server answers, the Platform's panel says that this is a Lazurio Environment.
  const inLazurio = use(ShellPanel) !== null;
  const shown = useAtomValue(environmentServerConfigsAtom, (configs) => {
    const config = environmentId === null ? undefined : configs.get(environmentId);
    return config === undefined ? !inLazurio : showsTerminal(config);
  });
  return useOffersPanels() && shown;
}

/** Whether Settings has anything to say about the terminal: some environment shows it. */
export function useShowsTerminalSettings() {
  const inLazurio = use(ShellPanel) !== null;
  return useAtomValue(environmentServerConfigsAtom, (configs) =>
    configs.size === 0 ? !inLazurio : [...configs.values()].some(showsTerminal),
  );
}

/** T3's settings and shortcuts that say nothing without the terminal. */
export const isTerminalSetting = (id: string) =>
  id === "terminal-close-confirmation" ||
  id === "terminal-font" ||
  id.startsWith("keybinding-terminal.");

export const TERMINAL_ITEM: SettingsSearchItem = {
  id: "lazurio-terminal",
  title: msg("Terminal"),
  to: "/settings/general",
  scope: "environment-defaults",
  searchTerms: [msg("For advanced users"), msg("console command line shell developer")],
};
