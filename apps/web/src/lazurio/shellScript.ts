// Served by the Environment on the page's own origin. Chat reads nothing else of the shell.
const SHELL_SCRIPT = "/.lazurio/shell.js";

/** The browser runs the script once, however many parts of Chat ask for it. */
export const loadShell = (): Promise<unknown> => import(/* @vite-ignore */ SHELL_SCRIPT);
