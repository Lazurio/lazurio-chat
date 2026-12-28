import {
  parseThemeColor,
  themeColorToHex,
  themeContrastRatio,
  themeOklchToRgb,
} from "@t3tools/shared/themeColors";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  applyThemeColorPreview,
  applyThemePalette,
  CUSTOM_THEMES_STORAGE_KEY,
  getStandardThemeColors,
  getThemeColorsForMode,
  getThemeDefinition,
  invalidateCustomThemes,
  publishedThemeDefinitions,
  type ThemeColorRole,
  type ThemeColors,
} from "../themePalette";
import { neutralTheme, SERVER_THEME_ID } from "./palette";

/** The server's default theme in the colors that the neutral look replaces or keeps. */
const SERVER_THEME = {
  id: SERVER_THEME_ID,
  name: "Lazurio Lazurit",
  appearance: "light",
  colors: {
    canvas: "oklch(0.985 0.007 266)",
    sidebar: "oklch(0.975 0.019 266)",
    accent: "oklch(0.42 0.27 266)",
    messageAction: "oklch(0.42 0.27 266)",
    errorForeground: "#c33350",
    warningForeground: "#93600c",
    updateForeground: "oklch(0.42 0.27 266)",
  },
  variants: {
    dark: {
      canvas: "oklch(0.235 0.026 266)",
      sidebar: "oklch(0.205 0.026 266)",
      accent: "oklch(0.715 0.21 266)",
      messageAction: "oklch(0.63 0.21 266)",
      errorForeground: "#ff9a9e",
      warningForeground: "#e9c279",
      updateForeground: "oklch(0.715 0.21 266)",
    },
  },
} as const;

const published = publishedThemeDefinitions([SERVER_THEME]);
const themes = [...BUILT_IN_THEMES.map(neutralTheme), ...published];
const cases = themes.flatMap((theme) =>
  (["light", "dark"] as const).map((mode) => ({
    id: theme.id,
    mode,
    colors: getThemeColorsForMode(theme, mode)!,
  })),
);

const rgb = (color: string) => themeOklchToRgb(parseThemeColor(color)!.color);
const contrast = (colors: ThemeColors, text: ThemeColorRole, surface: ThemeColorRole) =>
  themeContrastRatio(rgb(colors[text]), rgb(colors[surface]));

describe("neutral surfaces", () => {
  it("covers the server's theme and T3's built-in ones", () => {
    expect(themes.map(({ id }) => id)).toEqual([
      "t3-chat",
      "grove",
      "ocean",
      "ember",
      "iris",
      "lazurio-lazurit",
    ]);
  });

  it.each(cases)("$id $mode keeps text readable", ({ colors }) => {
    for (const surface of [
      "canvas",
      "sidebar",
      "surface",
      "surfaceRaised",
      "messageSurface",
    ] as const) {
      for (const text of [
        "text",
        "textMuted",
        "mutedForeground",
        "placeholder",
        "accent",
        "errorForeground",
        "warningForeground",
        "updateForeground",
      ] as const) {
        expect(contrast(colors, text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
    for (const [text, surface] of [
      ["messageActionForeground", "messageAction"],
      ["messageActionForeground", "messageActionHover"],
      ["accentForeground", "accent"],
      ["secondaryForeground", "secondary"],
      ["errorForeground", "errorSurface"],
      ["warningForeground", "warningSurface"],
      ["updateForeground", "updateSurface"],
      ["codeForeground", "codeBackground"],
      ["terminalForeground", "terminalBackground"],
      ["terminalForeground", "terminalSelection"],
    ] as const) {
      expect(contrast(colors, text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(cases)("$id $mode paints the page and the sidebar of the design", (theme) => {
    const { id, mode, colors } = theme;
    const page = mode === "light" ? "#ffffff" : "#070708";
    for (const role of ["canvas", "chrome", "toolbar", "terminalBackground"] as const) {
      expect(themeColorToHex(colors[role]), role).toBe(page);
    }
    if (id === SERVER_THEME_ID) {
      expect(colors.sidebar).toBe(mode === "light" ? "#f5f6f8" : "#101012");
    }
  });

  it("gives the same colors again for a theme stored by an earlier visit", () => {
    const [theme] = published;
    expect(neutralTheme(theme!)).toEqual(theme);
  });
});

describe("other themes", () => {
  const stored = new Map<string, string>();
  const own = {
    id: SERVER_THEME_ID,
    label: "My own",
    appearance: "light",
    colors: { canvas: "#fdf6ec", sidebar: "#f0e4d0", accent: "#c2571b" },
  };
  const variables = new Map<string, string>();
  const root = {
    dataset: {} as Record<string, string | undefined>,
    classList: { toggle: () => false },
    style: {
      setProperty: (name: string, value: string) => variables.set(name, value),
      removeProperty: (name: string) => variables.delete(name),
    },
  };

  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("window", {
      localStorage: { getItem: (key: string) => stored.get(key) ?? null },
    });
    vi.stubGlobal("document", {
      documentElement: root,
      getElementById: () => null,
      querySelector: () => null,
    });
    invalidateCustomThemes();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  });

  it("leaves a person's own theme alone, also under the id of the server's", () => {
    stored.set(CUSTOM_THEMES_STORAGE_KEY, JSON.stringify([own]));
    const { colors } = getThemeDefinition(SERVER_THEME_ID)!;
    expect(themeColorToHex(colors.canvas)).toBe(own.colors.canvas);
    expect(themeColorToHex(colors.sidebar)).toBe(own.colors.sidebar);
    expect(themeColorToHex(colors.accent)).toBe(own.colors.accent);

    applyThemePalette("grove");
    expect(root.dataset.lazurioNeutral).toBe("");
    applyThemePalette(SERVER_THEME_ID);
    expect(root.dataset.lazurioNeutral).toBeUndefined();
  });

  it("leaves another theme of the server alone", () => {
    const [theme] = publishedThemeDefinitions([{ ...SERVER_THEME, id: "nightfall" }]);
    expect(themeColorToHex(theme!.colors.canvas)).toBe(themeColorToHex(SERVER_THEME.colors.canvas));
  });

  it("leaves the preview of the theme editor alone", () => {
    applyThemePalette("grove");
    const colors = getStandardThemeColors("light");
    applyThemeColorPreview(colors, "light", undefined);
    expect(root.dataset.lazurioNeutral).toBeUndefined();
    expect(variables.get("--app-theme-canvas")).toBe(colors.canvas);
  });
});
