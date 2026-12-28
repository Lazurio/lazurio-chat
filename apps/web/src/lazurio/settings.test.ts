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

const list = (withPlatform: boolean, withSecrets = true) =>
  listSettingsSections(settingsNavGroups(withSecrets), withPlatform);
const allOf = ({ groups, advanced }: ReturnType<typeof list>) => [
  ...groups.flatMap(({ paths }) => paths),
  ...advanced,
];
const inPlatform = (path: string) => path.startsWith("/settings/lazurio/");

it("lists every page of T3's Settings once, in the list or in Advanced", () => {
  expect(T3_SECTIONS.length).toBeGreaterThan(20);
  for (const withPlatform of [true, false]) {
    const listed = allOf(list(withPlatform));
    expect(listed.filter((path) => !inPlatform(path)).toSorted()).toEqual(T3_SECTIONS);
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
    ["Agents", "/settings/providers", "/settings/lazurio/agents", "/settings/scheduled-tasks"],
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
  expect(list(true, false).advanced).not.toContain("/settings/secrets");
});

it("has T3's environments in the place of the Environment without the Platform", () => {
  const { groups, advanced } = list(false);
  expect(groups.at(-1)?.paths).toEqual(["/settings/connections"]);
  expect(groups.every(({ paths }) => paths.length > 0)).toBe(true);
  expect(allOf({ groups, advanced }).some(inPlatform)).toBe(false);
});
