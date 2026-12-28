import { msg } from "gt-react";
import {
  BoxIcon,
  LanguagesIcon,
  LockIcon,
  MonitorIcon,
  PaletteIcon,
  UserRoundIcon,
} from "lucide-react";
import { use, type ComponentType } from "react";

import type {
  settingsNavGroups,
  SettingsPath,
  SettingsSearchItem,
} from "~/components/settings/settingsSearch";
import { Sparks } from "./icons/drawings";
import { shellDrawsScreens } from "./screens";
import { ShellPanel } from "./shellPanelState";

/** One route shows every section. T3's type names its static routes only. */
const sectionPath = (section: string) => `/settings/lazurio/${section}` as SettingsPath;

/** Where the shell's own link to the Settings of the Environment leads in Chat. */
export const ENVIRONMENT_SETTINGS = sectionPath("environment");
/** Where the phone's tile for a phone and a computer leads. */
export const DEVICE_SETTINGS = sectionPath("devices");

const SECTIONS: ReadonlyArray<{
  /** The place the Platform's `settings` screen knows the section by. */
  readonly at: string;
  readonly label: string;
  readonly Icon: ComponentType<{ className?: string }>;
  readonly searchTerms: string;
}> = [
  {
    at: "start",
    label: msg("Getting started"),
    Icon: Sparks,
    searchTerms: msg("setup first steps onboarding"),
  },
  {
    // Not the two bubbles of T3's own "Threads" beside it: a phone shows only the icons.
    at: "agents",
    label: msg("Agent communication"),
    Icon: LanguagesIcon,
    searchTerms: msg("language tone detail coordination own instructions"),
  },
  {
    // T3's own "Environments" lists the connections beside it.
    at: "environment",
    label: msg("This Environment"),
    Icon: BoxIcon,
    searchTerms: msg("Buddy organization support recovery colleagues"),
  },
  {
    at: "devices",
    label: msg("Phone and computer"),
    Icon: MonitorIcon,
    searchTerms: msg("mobile laptop pairing SSH key"),
  },
  {
    at: "vault",
    label: msg("Vault"),
    Icon: LockIcon,
    searchTerms: msg("passwords secrets"),
  },
  {
    at: "account",
    label: msg("Account"),
    Icon: UserRoundIcon,
    searchTerms: msg("sign in access profile"),
  },
  {
    at: "theme",
    label: msg("Environment theme"),
    Icon: PaletteIcon,
    searchTerms: msg("color appearance"),
  },
];

export const LAZURIO_SETTINGS_LABELS = Object.fromEntries(
  SECTIONS.map(({ at, label }) => [sectionPath(at), label]),
);
export const LAZURIO_SETTINGS_ICONS = Object.fromEntries(
  SECTIONS.map(({ at, Icon }) => [sectionPath(at), Icon]),
);
/** The theme is a part of Appearance, not an entry of its own. */
export const LAZURIO_SETTINGS_PARENTS: Readonly<Record<string, SettingsPath>> = {
  [sectionPath("theme")]: "/settings/appearance",
};

const SEARCH_ITEMS: ReadonlyArray<SettingsSearchItem> = SECTIONS.map(
  ({ at, label, searchTerms }) => ({
    id: `lazurio-${at}`,
    title: label,
    to: sectionPath(at),
    searchTerms: ["Lazurio", searchTerms],
  }),
);
const NO_SEARCH_ITEMS: typeof SEARCH_ITEMS = [];

/** Where the sections go in T3's list: before one of its own, or after it. */
const BEFORE: Partial<Record<SettingsPath, ReadonlyArray<SettingsPath>>> = {
  "/settings/general": [sectionPath("start")],
  "/settings/connections": ["environment", "devices", "vault", "account"].map(sectionPath),
};
const AFTER: typeof BEFORE = {
  "/settings/providers": [sectionPath("agents")],
};

/** Whether Settings has the Platform's sections: only with its panel, and a shell that draws them. */
export const useLazurioSettings = () => use(ShellPanel) !== null && shellDrawsScreens();

export function useLazurioSettingsSearchItems() {
  return useLazurioSettings() ? SEARCH_ITEMS : NO_SEARCH_ITEMS;
}

export function useLazurioSettingsNavGroups(groups: ReturnType<typeof settingsNavGroups>) {
  if (!useLazurioSettings()) return groups;
  return groups.map((group) => ({
    ...group,
    paths: group.paths.flatMap((path) => [...(BEFORE[path] ?? []), path, ...(AFTER[path] ?? [])]),
  }));
}
