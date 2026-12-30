import { useSyncExternalStore } from "react";

const findBuddy = () => document.querySelector<HTMLElement & { open?: boolean }>("lazurio-buddy");

/**
 * Closes Buddy's window through the shell's own `open`. What is written in it and the focus stay. A
 * shell without that property leaves the window as it is.
 */
export function closeBuddyWindow() {
  const buddy = findBuddy();
  if (buddy?.open) buddy.open = false;
}

function subscribe(onChange: () => void) {
  document.addEventListener("lazurio-buddy", onChange);
  return () => document.removeEventListener("lazurio-buddy", onChange);
}

/** Whether Buddy's window is open, undefined with a shell that does not say. */
export const useBuddyWindowOpen = () => useSyncExternalStore(subscribe, () => findBuddy()?.open);
