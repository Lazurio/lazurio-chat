import { setHostLocale } from "../i18n/runtime";
import { followAppsLocale } from "./AppsLanguage";
import { buddyHostOfWindow } from "./buddySurfaceFrame";
import { loadShell } from "./shellScript";

/** How much later Chat may open for the shell. A later answer changes the page as it always could. */
const LONGEST_WAIT_MS = 300;

let loaded: unknown;
let answered: Promise<void> | undefined;

/** The shell once it has loaded, undefined before that and without one. */
export const loadedShell = (): unknown => loaded;

/** The shell says the language of Apps together with whether it draws the panel. */
async function askShell(load: () => Promise<unknown>): Promise<void> {
  loaded = await load();
  const known = Promise.withResolvers<void>();
  const stop = followAppsLocale(loaded, (locale) => {
    if (locale === null) return;
    setHostLocale(locale);
    known.resolve();
  });
  if (!stop) return;
  await known.promise;
  // AppsLanguage follows the later changes.
  stop();
}

/**
 * Asks the shell while the app still asks who is signed in. The first render then has the language of
 * Apps and the shell's panel, which would otherwise change under the person's eyes.
 */
export function startShell(load = loadShell): void {
  // Buddy's window takes the language of the page around it.
  if (buddyHostOfWindow(window) !== null) return;
  answered ??= askShell(load).catch(() => {
    // Without the shell Chat opens as it is.
  });
}

/** Holds the first render until the shell answers or fails, for a short while at most. */
export async function whenShellAnswered(): Promise<void> {
  if (!answered) return;
  await Promise.race([answered, new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS))]);
}

/** Each test opens a page of its own. */
export function __resetShellForTests(): void {
  loaded = undefined;
  answered = undefined;
}
