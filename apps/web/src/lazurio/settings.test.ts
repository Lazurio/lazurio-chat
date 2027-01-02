import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import {
  searchSettings,
  settingsNavGroups,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "../components/settings/settingsSearch";
import { listSettingsSections } from "./settings";

/** The pages of Settings that are not sections: opened from one, or an old address of one. */
const NOT_SECTIONS = [
  "/settings/beta",
  "/settings/diagnostics",
  "/settings/integrations",
  "/settings/lazurio/$section",
  "/settings/open-source-licenses",
  "/settings/storage",
];
const T3_SECTIONS = Object.keys(import.meta.glob("../routes/_chat.settings.*.tsx"))
  .map((file) => file.replace("../routes/_chat.", "/").replace(".tsx", "").replaceAll(".", "/"))
  .filter((path) => !NOT_SECTIONS.includes(path))
  .toSorted() as SettingsPath[];

const list = (withPlatform: boolean, { withSecrets = true, withSkills = true } = {}) =>
  listSettingsSections(settingsNavGroups(withSecrets), withPlatform, withSkills);
const allOf = ({ groups, advanced }: ReturnType<typeof list>) => [
  ...groups.flatMap(({ paths }) => paths),
  ...advanced,
];
const inPlatform = (path: string) => path.startsWith("/settings/lazurio/");

it("lists every page of T3's Settings once, in the list or in Advanced", () => {
  expect(T3_SECTIONS.length).toBeGreaterThan(20);
  for (const withPlatform of [true, false]) {
    const listed = allOf(list(withPlatform));
    expect(listed.filter((path) => !inPlatform(path)).toSorted()).toEqual(
      // T3 makes no worktree in a Lazurio Environment.
      T3_SECTIONS.filter((path) => !(withPlatform && path === "/settings/worktrees")),
    );
    expect(new Set(listed).size).toBe(listed.length);
  }
});

it("finds every section by its name", () => {
  for (const path of T3_SECTIONS) {
    const name = mSource(SETTINGS_SECTION_LABELS[path]);
    expect(
      searchSettings(name).some(({ to }) => to === path),
      name,
    ).toBe(true);
  }
});

it("keeps the design's order and folds the rest of T3 away", () => {
  expect(list(true).groups.map(({ heading, paths }) => [heading, ...paths])).toEqual([
    [
      "Preferences",
      "/settings/lazurio/start",
      "/settings/general",
      "/settings/appearance",
      "/settings/chat",
      "/settings/keybindings",
    ],
    [
      "Agents",
      "/settings/providers",
      "/settings/lazurio/agents",
      "/settings/lazurio/skills",
      "/settings/scheduled-tasks",
    ],
    ["Code", "/settings/projects"],
    [
      "Connections",
      "/settings/lazurio/environment",
      "/settings/lazurio/devices",
      "/settings/lazurio/vault",
      "/settings/lazurio/account",
    ],
  ]);
  expect(list(true).advanced).toContain("/settings/connections");
  expect(list(true, { withSecrets: false }).advanced).not.toContain("/settings/secrets");
});

it("leaves out only the skills where the Platform has none to show", () => {
  const skills = "/settings/lazurio/skills" as SettingsPath;
  expect(allOf(list(true, { withSkills: false }))).toEqual(
    allOf(list(true)).filter((path) => path !== skills),
  );
  expect(allOf(list(false))).not.toContain(skills);
});

it("has the same short list without the Platform, with T3's environments in the Environment's place", () => {
  const { groups, advanced } = list(false);
  expect(groups.map(({ heading, paths }) => [heading, ...paths])).toEqual([
    [
      "Preferences",
      "/settings/general",
      "/settings/appearance",
      "/settings/chat",
      "/settings/keybindings",
    ],
    ["Agents", "/settings/providers", "/settings/scheduled-tasks"],
    ["Code", "/settings/projects"],
    ["Connections", "/settings/connections"],
  ]);
  // The rest is folded in T3's order, also "Diffs & pull requests", which T3 lists before Keybindings.
  const listed = new Set(groups.flatMap(({ paths }) => paths));
  const t3Order = settingsNavGroups(true).flatMap(({ paths }) => paths);
  expect(advanced[0]).toBe("/settings/diffs");
  expect(advanced).toEqual(t3Order.filter((path) => !listed.has(path)));
});
