import {
  mixThemeRgbColors,
  parseThemeColor,
  readableThemeColorOn,
  themeOklchToRgb,
  themeRgbToHexColor,
  toCanonicalThemeColor,
} from "@t3tools/shared/themeColors";
import type {
  ThemeAppearance,
  ThemeColors,
  ThemeDefinition,
} from "@t3tools/shared/themePalettes";

/** The theme that an Environment's server publishes as its default. */
export const SERVER_THEME_ID = "lazurio-lazurit";

/** The neutral look. index.html paints `page` and `ink` before the app loads. */
const NEUTRAL = {
  light: {
    page: "#ffffff",
    panel: "#ffffff",
    field: "#ffffff",
    raised: "#edf0f5",
    ink: "#191b21",
    dim: "#595f6d",
    line: "#1724461a",
    edge: "#17244630",
    hover: "#17244609",
    active: "#17244612",
    scrollbar: "#17244635",
    scrollbarHover: "#17244666",
    onAccent: "#ffffff",
    sidebar: { server: "#f5f6f8", base: "#f9f9fa", accent: 0.035 },
  },
  dark: {
    page: "#070708",
    panel: "#171719",
    field: "#121214",
    raised: "#202023",
    ink: "#f1f1f3",
    dim: "#a4a4ab",
    line: "#ffffff17",
    edge: "#ffffff21",
    hover: "#ffffff0b",
    active: "#ffffff15",
    scrollbar: "#ffffff30",
    scrollbarHover: "#ffffff55",
    onAccent: "#15151a",
    sidebar: { server: "#101012", base: "#0f0f10", accent: 0.06 },
  },
} as const;

const rgbOf = (color: string) => themeOklchToRgb(parseThemeColor(color)!.color, false);

/** `color` as it looks on the opaque `surface`. */
const flat = (color: string, surface: string) =>
  themeRgbToHexColor(
    mixThemeRgbColors(rgbOf(surface), rgbOf(color), parseThemeColor(color)!.alpha),
  );

/** CSS `color-mix(in oklab, …)`. */
function mixOklab(base: string, color: string, amount: number): string {
  const [from, to] = [base, color].map((value) => {
    const { L, C, h } = parseThemeColor(value)!.color;
    const hue = (h * Math.PI) / 180;
    return [L, C * Math.cos(hue), C * Math.sin(hue)] as const;
  }) as [readonly number[], readonly number[]];
  const mixed = from.map((channel, index) => channel + (to[index]! - channel) * amount);
  return toCanonicalThemeColor(`oklab(${mixed.join(" ")})`)!;
}

function neutralColors(
  id: string,
  colors: ThemeColors,
  appearance: ThemeAppearance,
): ThemeColors {
  const n = NEUTRAL[appearance];
  // Text on the bubble, the least contrasting surface, is readable on all the others.
  const readable = (color: string) => readableThemeColorOn(color, n.raised, 4.6);
  const accent = readable(colors.accent);
  return {
    ...colors,
    canvas: n.page,
    chrome: n.page,
    toolbar: n.page,
    toolbarForeground: n.ink,
    toolbarBorder: n.line,
    toolbarControl: n.page,
    toolbarControlForeground: n.ink,
    toolbarControlHover: n.active,
    surface: n.panel,
    surfaceRaised: n.field,
    surfaceOverlay: n.panel,
    text: n.ink,
    textMuted: n.dim,
    border: n.line,
    input: n.edge,
    focus: accent,
    accent,
    accentForeground: n.onAccent,
    secondary: n.raised,
    secondaryForeground: n.ink,
    muted: n.active,
    mutedForeground: n.dim,
    placeholder: n.dim,
    secondaryLabel: n.dim,
    iconMuted: n.dim,
    errorForeground: readable(colors.errorForeground),
    warningForeground: readable(colors.warningForeground),
    update: accent,
    updateForeground: readable(colors.updateForeground),
    accentSurface: n.active,
    accentSurfaceForeground: n.ink,
    messageSurface: n.raised,
    messageForeground: n.ink,
    messageAction: accent,
    messageActionForeground: n.onAccent,
    messageActionHover: mixOklab(accent, n.ink, 0.12),
    codeBackground: n.panel,
    codeForeground: n.ink,
    sidebar:
      id === SERVER_THEME_ID
        ? n.sidebar.server
        : mixOklab(n.sidebar.base, colors.accent, n.sidebar.accent),
    sidebarForeground: n.ink,
    sidebarMutedForeground: n.dim,
    sidebarControlSurface: n.raised,
    sidebarRowHover: n.hover,
    sidebarRowActive: n.active,
    sidebarRowSelected: n.active,
    sidebarBorder: n.line,
    terminalBackground: n.page,
    terminalForeground: n.ink,
    terminalCursor: accent,
    terminalScrollbar: flat(n.scrollbar, n.page),
    terminalScrollbarHover: flat(n.scrollbarHover, n.page),
  };
}

const neutralThemes = new WeakSet<ThemeDefinition>();

/** The theme on Lazurio's neutral surfaces. Its accent stays the color of the Environment. */
export function neutralTheme(theme: ThemeDefinition): ThemeDefinition {
  const neutral: ThemeDefinition = {
    ...theme,
    colors: neutralColors(theme.id, theme.colors, theme.appearance),
    ...(theme.variants
      ? {
          variants: Object.fromEntries(
            Object.entries(theme.variants).map(([appearance, colors]) => [
              appearance,
              neutralColors(theme.id, colors, appearance as ThemeAppearance),
            ]),
          ),
        }
      : {}),
  };
  neutralThemes.add(neutral);
  return neutral;
}

/** A theme that the server publishes. Only its default takes the neutral surfaces. */
export const publishedTheme = (theme: ThemeDefinition): ThemeDefinition =>
  theme.id === SERVER_THEME_ID ? neutralTheme(theme) : theme;

/** Marks the document for the few colors in index.css that no role of a theme covers. */
export function markNeutralTheme(root: HTMLElement, theme: ThemeDefinition | null): void {
  if (theme && neutralThemes.has(theme)) root.dataset.lazurioNeutral = "";
  else delete root.dataset.lazurioNeutral;
}
