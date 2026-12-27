import * as Atom from "effect/reactivity/Atom";

import { observeResize } from "~/lib/observeResize";
import { appAtomRegistry } from "~/rpc/atomRegistry";

/** The size of a figure and its usual distance from the edges, as the shell draws Buddy. */
export const FIGURE = 58;
export const EDGE = 22;
/** Room for two figures side by side, so a second one can stand left of the first. */
export const PAIR = 2 * FIGURE + 10;
const GAP = 8;

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
/** The figure's distance from the right and bottom edges of the window. */
interface FigurePlace {
  readonly right: number;
  readonly bottom: number;
}

/**
 * The bottom right of the open chat: left of the right panel, over the terminal and, where the two
 * figures do not fit beside the composer, over that too. Null when the panel covers the chat.
 */
export function figurePlaceIn(
  chat: Box,
  composer: Box,
  view: { readonly width: number; readonly height: number },
): FigurePlace | null {
  if (chat.right - chat.left < FIGURE + 2 * EDGE) return null;
  const right = view.width - chat.right + EDGE;
  const corner = chat.bottom - EDGE - FIGURE;
  const beside = composer.right + GAP <= chat.right - EDGE - PAIR;
  const under = composer.bottom + GAP <= corner;
  const top = beside || under ? corner : Math.min(corner, composer.top - GAP - FIGURE);
  // A chat too low for both keeps the figure off the header.
  return { right, bottom: view.height - Math.max(top, chat.top) - FIGURE };
}

/** Where the first figure stands in the open chat, null when there is no room, undefined without an open chat. */
export const figurePlaceAtom = Atom.make<FigurePlace | null | undefined>(undefined).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio-figure-place"),
);

/** The offset from the page's top without transforms, so a composer on its way counts as arrived. */
function layoutTop(element: HTMLElement) {
  let top = 0;
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent)
    top += node.offsetTop;
  return top;
}

let latest: Element | undefined;

/** Follows the chat that holds `mark` for as long as the mark is in the page. */
export function followChat(mark: HTMLElement | null) {
  const chat = mark?.parentElement;
  const overlay = chat?.querySelector<HTMLElement>(":scope > [data-chat-composer-overlay]");
  const composer = overlay?.querySelector<HTMLElement>("[data-chat-composer-stack]");
  if (!mark || !chat || !overlay || !composer) return;
  latest = mark;
  const measure = () => {
    if (latest !== mark) return;
    const area = chat.getBoundingClientRect();
    const { left, right } = composer.getBoundingClientRect();
    const top = area.top + layoutTop(composer) - layoutTop(chat);
    const place = figurePlaceIn(
      area,
      { left, right, top, bottom: top + composer.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    const last = appAtomRegistry.get(figurePlaceAtom);
    if (last && place && last.right === place.right && last.bottom === place.bottom) return;
    appAtomRegistry.set(figurePlaceAtom, place);
  };
  measure();
  // The overlay fills a new chat and shrinks to the composer after the first message.
  const stop = observeResize([chat, overlay, composer], measure);
  window.addEventListener("resize", measure);
  return () => {
    stop();
    window.removeEventListener("resize", measure);
    if (latest !== mark) return;
    latest = undefined;
    appAtomRegistry.set(figurePlaceAtom, undefined);
  };
}

/**
 * Sets `data-under-sheet` on the figures' layer while a sheet covers the page. The sheet's own state
 * stays inside the layout, and a `:has()` on the body would restyle the page with every change.
 */
export function followSheets(layer: HTMLElement | null) {
  if (!layer) return;
  const observer = new MutationObserver(() => follow());
  const follow = () => {
    const sheet = document.querySelector('[data-slot="sheet-viewport"]:not([hidden])');
    // A sheet that stays in the page hides at the end of its way out.
    if (sheet) observer.observe(sheet, { attributeFilter: ["hidden"] });
    layer.toggleAttribute("data-under-sheet", sheet !== null);
  };
  // An opening sheet marks the app as inert. One that does not stay leaves the body at its end.
  const app = layer.closest("body > *");
  if (app) observer.observe(app, { attributeFilter: ["data-base-ui-inert"] });
  observer.observe(document.body, { childList: true });
  follow();
  return () => observer.disconnect();
}
