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

/**
 * The name the New tab is saved under, in the place of a screen's. The Platform has no such screen,
 * so an older Chat keeps the tab and says that it cannot open it.
 */
export const NEW_TAB = "new";
const NEW_TAB_ID = screenSurface(NEW_TAB).id;

export const isNewTab = (surface: { readonly id: string } | null | undefined) =>
  surface?.id === NEW_TAB_ID;

/** The tabs with `surface` among them. What is opened from the New tab takes its place. */
export function surfacesWith<Surface extends { readonly id: string }>(
  current: { readonly surfaces: Surface[]; readonly activeSurfaceId: string | null },
  surface: Surface,
): Surface[] {
  const { surfaces, activeSurfaceId } = current;
  const open = surfaces.some((entry) => entry.id === surface.id);
  if (activeSurfaceId !== NEW_TAB_ID || isNewTab(surface))
    return open ? surfaces : [...surfaces, surface];
  return surfaces.flatMap((entry) => (isNewTab(entry) ? (open ? [] : [surface]) : [entry]));
}
