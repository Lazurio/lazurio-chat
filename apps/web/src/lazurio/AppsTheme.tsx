import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { getThemeSnapshot, setTheme } from "~/hooks/useTheme";
import { themeServerEnvironmentThemesAtom, themeServerSettingsAtom } from "~/state/server";
import { getThemeDefinition } from "~/themePalette";
import { loadShell } from "./shellScript";

/** The look of Apps itself. Chat wears its server's default theme for it. */
const STANDARD_THEME = "lazurio";
/** The theme of Apps that this browser answered last. */
const SEEN_THEME_KEY = "lazurio:apps-theme";

/** Apps names T3's built-in themes by T3's own ids. Null for a theme that this release lacks. */
function chatThemeFor(appsTheme: string, defaultTheme: string): string | null {
  const theme = appsTheme === STANDARD_THEME ? defaultTheme : appsTheme;
  if (getThemeDefinition(theme) !== null) return theme;
  // The stock look is named by the appearance that the person has.
  return appsTheme === STANDARD_THEME ? getThemeSnapshot().appearanceMode : null;
}

/**
 * Takes the theme of Apps once after each change. A theme that the person picked in Chat stays
 * until it is the default or the one of Apps again.
 */
function takeAppsTheme(defaultTheme: string) {
  // The shell marks the document with the theme that it declares there.
  const appsTheme = document.documentElement.dataset.lazurioEnvironmentTheme;
  const seen = readLocalStorageValue(SEEN_THEME_KEY, "", Schema.String);
  if (!appsTheme || appsTheme === seen) return;
  const next = chatThemeFor(appsTheme, defaultTheme);
  if (next === null) return;
  const { theme, themeHalves } = getThemeSnapshot();
  const picked =
    themeHalves !== null ||
    (getThemeDefinition(theme) !== null && theme !== defaultTheme && theme !== seen);
  if (!picked && theme !== next && !setTheme(next)) return;
  writeLocalStorageValue(SEEN_THEME_KEY, appsTheme, "", Schema.String);
}

/**
 * Shows Chat in the colors chosen in Apps for the whole Environment. Light or dark stays the
 * person's own. A missing or older shell leaves T3's themes as they are.
 */
export function AppsTheme({ load = loadShell }: { readonly load?: () => Promise<unknown> }) {
  // Before the server says its themes, T3 has yet to adopt its default over whatever is here.
  const ready = useAtomValue(themeServerEnvironmentThemesAtom) !== null;
  const { defaultTheme } = useAtomValue(themeServerSettingsAtom);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shell script, which loads after the app
  useEffect(() => {
    if (!ready) return;
    const take = () => takeAppsTheme(defaultTheme);
    document.addEventListener("lazurio-theme", take);
    void load().then(take, () => {
      // Without the shell Chat keeps its own theme.
    });
    return () => document.removeEventListener("lazurio-theme", take);
  }, [defaultTheme, load, ready]);

  return null;
}
