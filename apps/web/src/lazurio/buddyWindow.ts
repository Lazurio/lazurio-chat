/**
 * Closes Buddy's window through the shell's own `open`. What is written in it and the focus stay. A
 * shell without that property leaves the window as it is.
 */
export function closeBuddyWindow() {
  const buddy = document.querySelector<HTMLElement & { open?: boolean }>("lazurio-buddy");
  if (buddy?.open) buddy.open = false;
}
