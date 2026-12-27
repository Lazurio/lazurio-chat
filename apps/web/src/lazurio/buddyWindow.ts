/**
 * Closes Buddy's window and says whether it was open. What is written in it stays.
 *
 * The one place that looks inside the shell's element: its interface version 1 has no method or
 * event for the window, only the figure's button that says whether it is open and toggles it. Drop
 * this for the shell's own once it has one. A shell that draws the button otherwise closes nothing.
 */
export function closeBuddyWindow(): boolean {
  const figure = document
    .querySelector("lazurio-buddy")
    ?.shadowRoot?.querySelector<HTMLElement>('button[aria-controls][aria-expanded="true"]');
  figure?.click();
  return figure != null;
}
