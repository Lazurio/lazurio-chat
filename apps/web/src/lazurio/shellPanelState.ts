import { createContext } from "react";

/**
 * The access mark while the shell offers its tools and profile, or null for the standalone layout.
 * Only ShellPanelHost provides it, and the app does not mount that host.
 */
export const ShellPanel = createContext<string | null>(null);

/** Ctrl+Shift+E and ⌘⇧E open the shell's Environment picker while it draws the panel. */
export const isShellShortcut = (event: KeyboardEvent) =>
  event.code === "KeyE" && event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey);
