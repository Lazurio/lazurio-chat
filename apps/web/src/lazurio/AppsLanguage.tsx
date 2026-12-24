import { useEffect } from "react";

import { setHostLocale } from "../i18n/runtime";
import { loadShell } from "./shellScript";

/** The part of the shell's interface version 1 that reports the language of Apps. */
interface ShellWithLanguage {
  /** Reports at once and on every change "cs", "en" or null while the language is unknown. */
  readonly subscribeAppsLocale: (listener: (locale: unknown) => void) => () => void;
}

function offersLanguage(shell: unknown): shell is ShellWithLanguage {
  return (
    typeof shell === "object" &&
    shell !== null &&
    "subscribeAppsLocale" in shell &&
    typeof shell.subscribeAppsLocale === "function"
  );
}

/**
 * Shows Chat in the language of Apps to a person who has not chosen one in Chat. A missing or older
 * shell and an unknown language leave the browser's.
 *
 * Only the signed-in web app mounts it, above the first-run gate, so Welcome follows Apps too.
 */
export function AppsLanguage({ load = loadShell }: { readonly load?: () => Promise<unknown> }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shell script, which loads after the app
  useEffect(() => {
    let stopped = false;
    let unsubscribe: (() => void) | undefined;
    void load().then(
      (shell) => {
        if (stopped || !offersLanguage(shell)) return;
        unsubscribe = shell.subscribeAppsLocale((locale) => {
          if (!stopped) setHostLocale(locale === "cs" || locale === "en" ? locale : null);
        });
      },
      () => {
        // Without the shell the browser's language stays.
      },
    );
    return () => {
      stopped = true;
      unsubscribe?.();
      setHostLocale(null);
    };
  }, [load]);

  return null;
}
