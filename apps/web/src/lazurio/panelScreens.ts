import { msg } from "gt-react";
import { FolderIcon, LayoutGridIcon } from "lucide-react";

import type { Screen } from "./screens";
import type { ScreenSurface } from "./screenSurface";

/** The screens that the panel's "+" offers, in its order. */
const PANEL_SCREENS = [
  { screen: "apps", label: msg("Apps"), icon: LayoutGridIcon, shortcut: "O" },
  // Beside T3's own Files, which are the project's.
  { screen: "files", label: msg("Lazurio Files"), icon: FolderIcon, shortcut: "Z" },
] as const satisfies ReadonlyArray<{ readonly screen: Screen; readonly [key: string]: unknown }>;

export const screenTabLabel = (surface: ScreenSurface) =>
  PANEL_SCREENS.find(({ screen }) => screen === surface.screen)?.label ?? "Lazurio";

/** The "+" actions, none where the panel offers no screens. */
export const panelScreenActions = (add: ((screen: Screen) => void) | undefined) =>
  add === undefined
    ? []
    : PANEL_SCREENS.map(({ screen, label, icon, shortcut }) => ({
        label,
        icon,
        shortcut,
        available: true as const,
        disabledReason: "",
        onClick: () => add(screen),
      }));
