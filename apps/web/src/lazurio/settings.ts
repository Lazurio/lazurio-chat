import { msg, type Msg } from "gt-react";
import {
  ClockIcon,
  FolderIcon,
  LockIcon,
  MessagesSquareIcon,
  MonitorIcon,
  PaletteIcon,
  RouteIcon,
  ServerIcon,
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
import { isTerminalSetting, TERMINAL_ITEM, useShowsTerminalSettings } from "./terminal";

/** One route shows every section. T3's type names its static routes only. */
const sectionPath = (section: string) => `/settings/lazurio/${section}` as SettingsPath;

/** Where the shell's own link to the Settings of the Environment leads in Chat. */
export const ENVIRONMENT_SETTINGS = sectionPath("environment");
/** Where the phone's tile for a phone and a computer leads. */
export const DEVICE_SETTINGS = sectionPath("devices");

const SKILLS = sectionPath("skills");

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
    at: "agents",
    label: msg("Agent communication"),
    Icon: MessagesSquareIcon,
    searchTerms: msg("language tone detail coordination own instructions"),
  },
  {
    at: "skills",
    label: msg("Skills"),
    Icon: RouteIcon,
    searchTerms: msg("procedures rules organization agents"),
  },
  {
    at: "environment",
    label: msg("Environment"),
    Icon: ServerIcon,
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

/** The sections of the Platform, and T3's own that go by another name. */
export const LAZURIO_SETTINGS_LABELS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(SECTIONS.map(({ at, label }) => [sectionPath(at), label])),
  "/settings/scheduled-tasks": msg("Automations"),
};
export const LAZURIO_SETTINGS_ICONS: Readonly<
  Record<string, ComponentType<{ className?: string }>>
> = {
  ...Object.fromEntries(SECTIONS.map(({ at, Icon }) => [sectionPath(at), Icon])),
  "/settings/projects": FolderIcon,
  "/settings/scheduled-tasks": ClockIcon,
};
/** The theme is a part of Appearance, not an entry of its own. */
export const LAZURIO_SETTINGS_PARENTS: Readonly<Record<string, SettingsPath>> = {
  [sectionPath("theme")]: "/settings/appearance",
};

/** T3 calls its list "Environments". Beside the Environment itself, it is what that connects to. */
const CONNECTED_ENVIRONMENTS = msg("Connected environments");

/** Where the Environment's theme is in Appearance. */
export const ENVIRONMENT_THEME_ID = "environment-theme";

const SEARCH_ITEMS: ReadonlyArray<SettingsSearchItem> = [
  ...SECTIONS.map(({ at, label, searchTerms }) => ({
    ...(at === "theme"
      ? { id: ENVIRONMENT_THEME_ID, to: "/settings/appearance" as const }
      : { id: `lazurio-${at}`, to: sectionPath(at) }),
    title: label,
    searchTerms: ["Lazurio", searchTerms],
  })),
  {
    id: "connected-environments",
    title: CONNECTED_ENVIRONMENTS,
    to: "/settings/connections",
  },
  TERMINAL_ITEM,
];
const SEARCH_ITEMS_WITHOUT_SKILLS = SEARCH_ITEMS.filter(({ to }) => to !== SKILLS);
const NO_SEARCH_ITEMS: typeof SEARCH_ITEMS = [];

/** Whether Settings has the Platform's sections: only with its panel, and a shell that draws them. */
export const useLazurioSettings = () => use(ShellPanel) !== null && shellDrawsScreens();

/** T3's section for the worktrees it makes. In a Lazurio Environment it makes none, see `workFolder.ts`. */
const WORKTREES: SettingsPath = "/settings/worktrees";

/**
 * T3's rows that mislead in a Lazurio Environment: its phone app does not pass the Environment's
 * sign-in, Getting started does what its Welcome page is for, and its privacy policy says how T3
 * handles data that an Environment does not send it.
 */
const LEFT_OUT: ReadonlySet<string> = new Set([
  "mobile-app",
  "welcome-page",
  "privacy-policy",
  // Where a new Chat starts.
  "new-threads",
]);

/** Whether Settings and its search show a row of T3. */
export function useShowsT3Row() {
  const withPlatform = useLazurioSettings();
  const withTerminal = useShowsTerminalSettings();
  return (id: string, section?: SettingsPath) =>
    (withTerminal || !isTerminalSetting(id)) &&
    (!withPlatform || (section !== WORKTREES && !LEFT_OUT.has(id)));
}

/**
 * Whether the shell has skills to show here. Its screen says which sections it has; an older one
 * says nothing and has no skills in Settings.
 */
const shellHasSkills = () => {
  const screen = customElements.get("lazurio-screen");
  return (
    screen !== undefined &&
    "settingsSections" in screen &&
    Array.isArray(screen.settingsSections) &&
    screen.settingsSections.includes("skills")
  );
};

export function useLazurioSettingsSearchItems() {
  if (!useLazurioSettings()) return NO_SEARCH_ITEMS;
  return shellHasSkills() ? SEARCH_ITEMS : SEARCH_ITEMS_WITHOUT_SKILLS;
}

/** T3's names of the sections, as the person reads them now. */
export function useSettingsLabels<T extends Readonly<Record<string, string | Msg>>>(labels: T): T {
  return useLazurioSettings()
    ? { ...labels, "/settings/connections": CONNECTED_ENVIRONMENTS }
    : labels;
}

type NavGroups = ReturnType<typeof settingsNavGroups>;

/** What people look for, in order. Whatever else T3 has goes to Advanced. */
const MAIN_GROUPS: NavGroups = [
  {
    heading: msg("Preferences"),
    headingHidden: true,
    paths: [
      sectionPath("start"),
      "/settings/general",
      "/settings/appearance",
      "/settings/chat",
      "/settings/keybindings",
    ],
  },
  {
    heading: msg("Agents"),
    paths: ["/settings/providers", sectionPath("agents"), SKILLS, "/settings/scheduled-tasks"],
  },
  { heading: msg("Code"), paths: ["/settings/projects"] },
  {
    heading: msg("Connections"),
    paths: [
      sectionPath("environment"),
      "/settings/connections",
      sectionPath("devices"),
      sectionPath("vault"),
      sectionPath("account"),
    ],
  },
];

export interface SettingsSectionList {
  readonly groups: NavGroups;
  /** The rest of T3's sections, in T3's order. */
  readonly advanced: ReadonlyArray<SettingsPath>;
}

/**
 * Sorts T3's sections and the Platform's. A section that T3 adds later lands in Advanced, so none
 * gets lost. Without the Platform the list is the same but for its sections, and T3's environments
 * stand where its Environment would.
 */
export function listSettingsSections(
  t3Groups: NavGroups,
  withPlatform: boolean,
  withSkills: boolean,
) {
  const t3Paths = t3Groups.flatMap(({ paths }) => paths);
  const platformPaths = withPlatform
    ? SECTIONS.map(({ at }) => sectionPath(at)).filter((path) => withSkills || path !== SKILLS)
    : [];
  const main = new Set(
    [...t3Paths, ...platformPaths].filter(
      (path) => !(withPlatform && path === "/settings/connections"),
    ),
  );
  const groups = MAIN_GROUPS.map((group) => ({
    ...group,
    paths: group.paths.filter((path) => main.has(path)),
  })).filter(({ paths }) => paths.length > 0);
  const listed = new Set(groups.flatMap(({ paths }) => paths));
  return {
    groups,
    advanced: t3Paths.filter((path) => !listed.has(path) && !(withPlatform && path === WORKTREES)),
  } satisfies SettingsSectionList;
}

export const useSettingsSections = (t3Groups: NavGroups): SettingsSectionList =>
  listSettingsSections(t3Groups, useLazurioSettings(), shellHasSkills());

const ACCOUNT = sectionPath("account");
/** The person's own section, which a phone shows first. */
export const settingsAccountPath = ({ groups }: SettingsSectionList) =>
  groups.some(({ paths }) => paths.includes(ACCOUNT)) ? ACCOUNT : undefined;
