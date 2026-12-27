/**
 * Closes Buddy's window and says whether it was open. What is written in it and the focus stay.
 *
 * The one place that asks about the window, through the shell's own `open`. A shell without it
 * closes nothing.
 */
export function closeBuddyWindow(): boolean {
  const buddy = document.querySelector<HTMLElement & { open?: boolean }>("lazurio-buddy");
  if (buddy?.open !== true) return false;
  buddy.open = false;
  return true;
}
