import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { useCloseAppModal } from "~/components/sidebar/mainAppLocation";
import { PHONE_MEDIA_QUERY } from "~/hooks/useMediaQuery";

/** On a phone, the address of Settings itself shows the list of its sections. */
export const SETTINGS_LIST = "/settings";
export const isSettingsList = (pathname: string) => pathname.replace(/\/+$/, "") === SETTINGS_LIST;

export const isPhoneWindow = () =>
  typeof window !== "undefined" && window.matchMedia(PHONE_MEDIA_QUERY).matches;

/** One history entry of Settings, oldest first in the trail. */
export interface TrailEntry {
  readonly index: number;
  readonly pathname: string;
  /** Opened in a wide window, where the list stands beside the section and takes no entry. */
  readonly wide: boolean;
}

export function addToTrail(trail: ReadonlyArray<TrailEntry>, entry: TrailEntry) {
  const same = trail.find(
    ({ index, pathname }) => index === entry.index && pathname === entry.pathname,
  );
  return [...trail.filter(({ index }) => index < entry.index), same ?? entry];
}

/**
 * Where the arrow of a phone leads from the last entry: that many entries of history, the list in
 * place of a section that a wide window opened, or out of Settings when the tab began there.
 */
export function trailBack(trail: ReadonlyArray<TrailEntry>): number | "list" | "close" {
  const first = trail[0];
  const here = trail.at(-1);
  if (!first || !here) return "close";
  if (!isSettingsList(here.pathname)) {
    if (here.wide) return "list";
    // Choosing another project or Environment adds entries of the same section.
    const before = trail.findLast(({ pathname }) => pathname !== here.pathname);
    if (before) return before.index - here.index;
  }
  return first.index > 0 ? first.index - 1 - here.index : "close";
}

/** Survives a reload, like the history it describes. */
const TRAIL_KEY = "lazurio:settings-trail";

function readTrail(): TrailEntry[] {
  try {
    const trail: unknown = JSON.parse(sessionStorage.getItem(TRAIL_KEY) ?? "[]");
    return Array.isArray(trail) ? trail : [];
  } catch {
    return [];
  }
}

function writeTrail(trail: ReadonlyArray<TrailEntry>) {
  try {
    if (trail.length > 0) sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail));
    else sessionStorage.removeItem(TRAIL_KEY);
  } catch {
    // Without storage the arrow leaves Settings.
  }
}

/** Follows the history of Settings while it is open. */
export function useSettingsTrail() {
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the router's finished navigations in session storage
  useEffect(() => {
    const record = () => {
      const { pathname, state } = router.state.location;
      if (!pathname.startsWith(SETTINGS_LIST)) return;
      const entry = { index: state.__TSR_index, pathname, wide: !isPhoneWindow() };
      writeTrail(addToTrail(readTrail(), entry));
    };
    record();
    const unsubscribe = router.subscribe("onResolved", record);
    return () => {
      unsubscribe();
      writeTrail([]);
    };
  }, [router]);
}

/** The arrow of a phone: from a section to the list, or to the page that led straight to it. */
export function useSettingsBack() {
  const router = useRouter();
  const close = useCloseAppModal();
  return () => {
    const back = trailBack(readTrail());
    if (typeof back === "number") router.history.go(back);
    else if (back === "list") void router.navigate({ to: SETTINGS_LIST, replace: true });
    else void close();
  };
}
