/**
 * Stands in for `/.lazurio/shell.js` with the elements and the readiness signal that Chat needs.
 * Synthetic names and destinations only.
 */

interface ShellState {
  readonly ready: boolean;
  /** The gateway's sign-out address, undefined where the shell has none. */
  readonly signOut: string | undefined;
  /** Whether its tiles take Chat's into the same grid. An older shell has no such place. */
  readonly tileSlot: boolean;
  /** Whether the signed-in account names the person's Buddy. */
  readonly buddy: boolean;
  /** The sections of Settings that its screen names. An older shell names none. */
  readonly settingsSections: ReadonlyArray<string> | undefined;
  readonly tools: ReadonlyArray<readonly [label: string, href: string]>;
  /** The address of the Bots, null in an Environment without them. */
  readonly bots: string | null;
  /** Whether it says where the person is, with the name of Chat apart. An older shell does not. */
  readonly place: boolean;
  /** The newer version that a card above the account announces, null while there is none. */
  readonly newer: string | null;
}

const initial: ShellState = {
  ready: true,
  signOut: "/fake-gateway/sign-out",
  tileSlot: false,
  buddy: true,
  settingsSections: undefined,
  tools: [
    ["Apps", "/fake-shell/apps"],
    ["Files", "/fake-shell/files"],
    ["Integrations", "/fake-shell/integrations"],
  ],
  bots: null,
  place: false,
  newer: null,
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

/** Adds the screen to the page's shell for good. Without it the shell stands for an older one. */
export function defineScreen() {
  if (!customElements.get("lazurio-screen"))
    customElements.define("lazurio-screen", ScreenOfPlaces);
}

/** Adds the switch of products to the page's shell for good. Without it the shell stands for an older one. */
export function defineProduct() {
  if (!customElements.get("lazurio-product")) customElements.define("lazurio-product", Product);
}

/** Adds Buddy to the page's shell for good. Without him the shell stands for a missing one. */
export function defineBuddy() {
  if (!customElements.get("lazurio-buddy")) customElements.define("lazurio-buddy", Buddy);
}

const css = `
  :host { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--lazurio-ink); }
  a, button { box-sizing: border-box; font: inherit; color: inherit; text-decoration: none;
    background: none; border: 0; border-radius: 8px; cursor: pointer; }
  a:hover, button:hover { background: var(--lazurio-hover); }
  :focus-visible { outline: 2px solid var(--lazurio-focus); outline-offset: -2px; }
  .rows a, .row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px;
    padding: 6px 10px; text-align: start; }
  button.row { min-height: 55px; }
  .card { min-height: 48px; margin: 5px calc(-1 * var(--lazurio-profile-aside, 0px)) 8px 0; }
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
  static get supportsTileSlot() {
    return state.tileSlot;
  }
  static readonly observedAttributes = ["screens", "current", "product", "layout"];
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  content() {
    const className = this.getAttribute("layout") ?? "rows";
    const screens = JSON.parse(this.getAttribute("screens") ?? "{}") as Record<string, string>;
    const product = this.hasAttribute("product");
    const bots =
      state.bots === null || (product && className === "rows")
        ? []
        : [[product ? "Lazurio Bots" : "Automate", state.bots] as const];
    const links = [...state.tools, ...bots].map(([textContent, shellHref]) => {
      const name = textContent.toLowerCase();
      const href = screens[name] ?? shellHref;
      const link = make("a", { textContent, href });
      if (name === this.getAttribute("current")) link.ariaCurrent = "page";
      link.addEventListener("click", (event) => {
        if (!announce(this, "lazurio-navigate", { href })) event.preventDefault();
      });
      return link;
    });
    const slot = className === "tiles" && state.tileSlot ? [make("slot")] : [];
    return [make("nav", { className, ariaLabel: "Tools" }, ...links, ...slot)];
  }
}

const announce = (element: HTMLElement, name: string, detail: unknown) =>
  element.dispatchEvent(
    new CustomEvent(name, { detail, bubbles: true, composed: true, cancelable: true }),
  );

/** Chat's name, and with Bots a menu of both. A newer one says apart from it where the person is. */
class Product extends ShellElement {
  static get layouts() {
    return state.place ? ["menu", "place", "switch"] : undefined;
  }
  content() {
    const layout = this.getAttribute("layout");
    if (layout === "place") {
      const place = make("button", { ariaLabel: "Sample Works · Ada, switch Environment" });
      place.style.cssText = "display: grid; min-height: 40px";
      place.append(...["Sample Works", "Ada"].map((textContent) => make("span", { textContent })));
      return [place];
    }
    const home = make("a", { textContent: "Lazurio Chat", href: "/" });
    home.addEventListener("click", (event) => {
      if (!announce(this, "lazurio-navigate", { href: "/" })) event.preventDefault();
    });
    if (state.bots === null) return layout === "switch" ? [] : [home];
    const menu = make("div", { popover: "auto" }, home);
    menu.append(make("a", { textContent: "Lazurio Bots", href: state.bots }));
    const button = make("button", { textContent: "Lazurio Chat, switch" });
    button.popoverTargetElement = menu;
    return [button, menu];
  }
}

/** What a screen hands over for a new thread. */
export const PREPARED = "A new app:\n\ttrips & places";

/** A screen of nested places. `at` is the path, and only the page around it changes that. */
class ScreenOfPlaces extends ShellElement {
  static get settingsSections() {
    return state.settingsSections;
  }
  static readonly observedAttributes = ["screen", "at", "compose"];
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  content() {
    const at = this.getAttribute("at") ?? "";
    const kind = this.getAttribute("screen") === "apps" ? "App" : "Folder";
    const open = (name: string) => {
      const button = make("button", { textContent: `Open ${name}` });
      button.addEventListener("click", () =>
        announce(this, "lazurio-screen", { kind: "navigate", at: at ? `${at}/${name}` : name }),
      );
      return button;
    };
    const close = make("button", { textContent: "Close" });
    close.addEventListener("click", () => announce(this, "lazurio-screen", { kind: "close" }));
    const compose = make("button", { textContent: "Compose" });
    compose.addEventListener("click", () =>
      announce(this, "lazurio-screen", { kind: "compose", text: PREPARED }),
    );
    return [
      make("h1", { textContent: `${kind}: ${at || "root"}` }),
      open("Žluté 100 % #1"),
      open("2026"),
      ...(this.hasAttribute("compose") ? [compose] : []),
      close,
    ];
  }
}

class Profile extends ShellElement {
  static readonly observedAttributes = ["screens"];
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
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
    const screens = JSON.parse(this.getAttribute("screens") ?? "{}") as Record<string, string>;
    const href = screens["settings"] ?? "/fake-shell/settings";
    const settings = make("a", { textContent: "Environment settings", href });
    settings.addEventListener("click", (event) => {
      if (!announce(this, "lazurio-navigate", { href })) event.preventDefault();
      this.#dialog?.close();
    });
    this.#dialog.append(
      make("p", { textContent: "Sample Person" }),
      settings,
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
    const card =
      layout === "row" && state.newer !== null
        ? [make("div", { className: "card", textContent: `Newer: ${state.newer}` })]
        : [];
    return [...card, trigger, this.#dialog, this.#picker];
  }
  show() {
    this.#dialog?.showModal();
  }
  showEnvironments() {
    this.#picker.showModal();
    return true;
  }
}

/** The figure and the window over it, where the shell's interface version 1 lets a host move them. */
class Buddy extends ShellElement {
  #figure: HTMLButtonElement | null = null;
  #window: HTMLDialogElement | null = null;
  /** Whether the window shows. Closing it from outside leaves the focus where it is. */
  get open() {
    return this.#window?.open === true;
  }
  set open(open: boolean) {
    if (!this.#window || !this.#figure || open === this.open) return;
    if (open) this.#window.show();
    else this.#window.close();
    this.#figure.ariaExpanded = String(open);
    this.dispatchEvent(
      new CustomEvent("lazurio-buddy", { detail: { open }, bubbles: true, composed: true }),
    );
  }
  content() {
    this.#figure = this.#window = null;
    if (!state.buddy) return [];
    const style = make("style", {
      textContent: `
        :host { display: contents; }
        :host([hidden]) { display: none; }
        .figure, .window { position: fixed; z-index: 45; right: var(--lazurio-buddy-right, 22px); }
        .figure { bottom: var(--lazurio-buddy-bottom, 22px); width: 58px; height: 58px; }
        .window { bottom: calc(var(--lazurio-buddy-bottom, 22px) + 70px); inset-inline-start: auto;
          box-sizing: border-box; width: min(400px, 100vw - 44px); margin: 0; padding: 0;
          height: min(600px, 100dvh - var(--lazurio-buddy-bottom, 22px) - 86px); }
        iframe { width: 100%; height: 100%; border: 0; }`,
    });
    const frame = make("iframe", {
      title: "Buddy's conversation",
      srcdoc: "<input aria-label='Message for Buddy'>",
    });
    const window = make("dialog", { className: "window", ariaLabel: "Buddy", id: "window" }, frame);
    const figure = make("button", { className: "figure", ariaLabel: "Buddy" });
    figure.setAttribute("aria-controls", window.id);
    figure.ariaExpanded = "false";
    this.#figure = figure;
    this.#window = window;
    const close = () => {
      this.open = false;
      figure.focus({ preventScroll: true });
    };
    figure.addEventListener("click", () => {
      if (this.open) return close();
      this.open = true;
      frame.focus({ preventScroll: true });
    });
    // His own page hears Escape and asks the shell to close the window.
    frame.addEventListener("load", () =>
      frame.contentDocument?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") close();
      }),
    );
    return [style, window, figure];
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
