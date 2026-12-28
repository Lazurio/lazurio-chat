/** A screen of the Platform as a tab of a thread's right panel. The tab keeps the place in it. */
export interface ScreenSurface {
  id: `lazurio:${string}`;
  kind: "lazurio";
  screen: string;
  at?: string;
}

export const screenSurface = (screen: string, at?: string): ScreenSurface => ({
  id: `lazurio:${screen}`,
  kind: "lazurio",
  screen,
  ...(at ? { at } : {}),
});

/** A saved screen tab with its id rebuilt, or null when its fields are not usable. */
export function decodeScreenSurface(surface: object): ScreenSurface | null {
  const { screen, at } = surface as Record<string, unknown>;
  if (typeof screen !== "string" || screen === "") return null;
  return screenSurface(screen, typeof at === "string" ? at : undefined);
}
