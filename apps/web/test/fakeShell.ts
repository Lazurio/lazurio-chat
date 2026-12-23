/**
 * Stands in for `/.lazurio/shell.js` with the elements and the readiness signal that Chat needs.
 * Synthetic names and destinations only.
 */

interface ShellState {
  readonly ready: boolean;
  /** The gateway's sign-out address, undefined where the shell has none. */
  readonly signOut: string | undefined;
  readonly tools: ReadonlyArray<readonly [label: string, href: string]>;
}

const initial: ShellState = {
  ready: true,
  signOut: "/fake-gateway/sign-out",
  tools: [
    ["Apps", "/fake-shell/apps"],
    ["Files", "/fake-shell/files"],
    ["Integrations", "/fake-shell/integrations"],
  ],
};

let state = initial;
const listeners = new Set<(ready: boolean) => void>();
const elements = new Set<{ draw: () => void }>();

/** Changes what the shell offers, as a new document from the Platform would. */
export function setShell(next: Partial<ShellState>) {
  state = { ...state, ...next };
  for (const element of elements) element.draw();
  for (const listener of listeners) listener(state.ready);
}

export function resetShell() {
  state = initial;
}

export const shellListeners = () => listeners.size;

export function subscribePanel(listener: (ready: boolean) => void) {
  listeners.add(listener);
  listener(state.ready);
  return () => void listeners.delete(listener);
}

const css = `
  :host { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--lazurio-ink); }
  a, button { box-sizing: border-box; font: inherit; color: inherit; text-decoration: none;
    background: none; border: 0; border-radius: 8px; cursor: pointer; }
  a:hover, button:hover { background: var(--lazurio-hover); }
  :focus-visible { outline: 2px solid var(--lazurio-focus); outline-offset: -2px; }
  .rows a, .row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px;
    padding: 6px 10px; text-align: start; }
  .tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .tiles a { min-height: 128px; padding: 16px; border: 1px solid var(--lazurio-line);
    border-radius: 22px; font-size: 18px; }
  .icon { width: 44px; height: 44px; border-radius: 50%; }
  .face { display: inline-grid; place-items: center; width: 28px; height: 28px;
    border-radius: 50%; background: #24457d; color: #fff; font-size: 11px; }
  @media (pointer: coarse) { .rows a, .row, dialog a { min-height: 44px; } }
  dialog { box-sizing: border-box; width: 290px; margin: auto auto 64px 12px; padding: 8px;
    color: var(--lazurio-ink); background: var(--lazurio-raised);
    border: 1px solid var(--lazurio-line); border-radius: 16px; }
  dialog p { margin: 8px; } dialog a { display: flex; align-items: center; padding: 6px 8px; }
  dialog::backdrop { background: #0006; }
  @media (max-width: 767px) { dialog { width: 100%; max-width: none; margin: auto 0 0;
    border-radius: 24px 24px 0 0; padding-bottom: 24px; } }
`;

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: ReadonlyArray<Node>
) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

abstract class ShellElement extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  abstract content(): ReadonlyArray<Node>;
  draw() {
    this.#root.replaceChildren(make("style", { textContent: css }), ...this.content());
  }
  connectedCallback() {
    elements.add(this);
    this.draw();
  }
  disconnectedCallback() {
    elements.delete(this);
  }
}

class Tools extends ShellElement {
  content() {
    const className = this.getAttribute("layout") ?? "rows";
    const links = state.tools.map(([textContent, href]) => make("a", { textContent, href }));
    return [make("nav", { className, ariaLabel: "Tools" }, ...links)];
  }
}

class Profile extends ShellElement {
  #dialog: HTMLDialogElement | null = null;
  readonly #picker = make(
    "dialog",
    { ariaLabel: "Environments" },
    make("p", { textContent: "Sample · Development" }),
  );
  content() {
    const layout = this.getAttribute("layout") ?? "row";
    // The top layer keeps the menu clear of the drawer's transform and clipping.
    this.#dialog = make("dialog", { ariaLabel: "Profile" });
    this.#dialog.append(
      make("p", { textContent: "Sample Person" }),
      make("a", { textContent: "Organization and Environment", href: "/fake-shell/environments" }),
      ...(state.signOut ? [make("a", { textContent: "Sign out", href: state.signOut })] : []),
    );
    // Escape and presses inside the menu stay here, so an open drawer does not close with it.
    this.#dialog.addEventListener("keydown", (event) => event.stopPropagation());
    this.#dialog.addEventListener("click", (event) => {
      if (event.target === this.#dialog) this.#dialog?.close();
    });
    if (layout === "none") return [this.#dialog, this.#picker];
    const face = make("span", { className: "face", textContent: "SP" });
    const trigger = make("button", { className: layout, ariaLabel: "Profile" }, face);
    trigger.ariaHasPopup = "dialog";
    if (layout === "row") trigger.append("Sample Person");
    trigger.addEventListener("click", () => this.show());
    return [trigger, this.#dialog, this.#picker];
  }
  show() {
    this.#dialog?.showModal();
  }
  showEnvironments() {
    this.#picker.showModal();
    return true;
  }
}

class Environment extends ShellElement {
  content() {
    return [document.createTextNode("Sample · Development")];
  }
}

for (const [name, element] of [
  ["lazurio-tools", Tools],
  ["lazurio-profile", Profile],
  ["lazurio-environment", Environment],
] as const) {
  if (!customElements.get(name)) customElements.define(name, element);
}
