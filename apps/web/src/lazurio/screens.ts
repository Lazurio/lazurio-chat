/** The Platform's screens that Chat shows as pages and tabs, by the names the shell gives them. */
const SCREENS = ["files", "apps", "connections"] as const;
export type Screen = (typeof SCREENS)[number];

export const isScreen = (name: string): name is Screen => SCREENS.some((screen) => screen === name);

const screenAddress = (screen: Screen) => `/lazurio/${screen}` as const;

/** The screen at one of Chat's own paths. */
export const screenAt = (pathname: string) =>
  SCREENS.find((screen) => screenAddress(screen) === pathname.replace(/\/$/, ""));

/** The pages with Lazurio's own header, which leads back to Chat (PageHeader). */
export const hasPageHeader = (pathname: string) =>
  pathname.startsWith("/lazurio/") || /^\/approvals\/?$/.test(pathname);

/** Whether the loaded shell can draw a screen. An older one cannot. */
export const shellDrawsScreens = () => customElements.get("lazurio-screen") !== undefined;

/** The addresses of Chat's screens for the shell's tools, or undefined to keep the shell's own. */
export const hostedScreens = () =>
  shellDrawsScreens()
    ? JSON.stringify(Object.fromEntries(SCREENS.map((screen) => [screen, screenAddress(screen)])))
    : undefined;

/**
 * The place inside a screen from the address. The router reads a bare `?at=2026` as a number, and a
 * folder may be called that.
 */
export const screenPlace = (value: unknown): string | undefined =>
  (typeof value === "string" ? value : JSON.stringify(value)) || undefined;
