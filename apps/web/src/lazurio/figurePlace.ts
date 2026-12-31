import * as Atom from "effect/reactivity/Atom";

import { observeResize } from "~/lib/observeResize";
import { appAtomRegistry } from "~/rpc/atomRegistry";

/** The size of Buddy's figure and its usual distance from the edges, as the shell draws them. */
const FIGURE = 58;
const EDGE = 22;
const GAP = 8;

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
/** The figure's distance from the right and bottom edges of the window. */
interface FigurePlace {
  readonly right: number;
  readonly bottom: number;
}
/** What he keeps off. In Approvals the decision has the composer's part. */
interface Taken {
  readonly composer: Box;
  /** A page that an agent works in, floating over the chat. */
  readonly preview?: Box | undefined;
}

/**
 * The bottom right of the open chat: left of the right panel, over the terminal and a floating preview,
 * and over the composer where he does not fit beside it. "low" when he fits nowhere, null when the panel
 * covers the chat. `safe` is what the device's notch and home indicator take.
 */
export function figurePlaceIn(
  chat: Box,
  { composer, preview }: Taken,
  view: { readonly width: number; readonly height: number },
  safe: FigurePlace = { right: 0, bottom: 0 },
): FigurePlace | "low" | null {
  if (chat.right - chat.left < FIGURE + 2 * EDGE) return null;
  const edge = Math.min(chat.right, view.width - safe.right) - EDGE;
  const corner = Math.min(chat.bottom, view.height - safe.bottom) - EDGE - FIGURE;
  const above = composer.top - GAP - FIGURE;
  const beside = composer.right + GAP <= edge - FIGURE;
  const under = composer.bottom + GAP <= corner;
  let top = beside || under ? corner : Math.min(corner, above);
  if (
    preview !== undefined &&
    preview.left < edge + GAP &&
    preview.right > edge - FIGURE - GAP &&
    preview.top < top + FIGURE + GAP &&
    preview.bottom > top - GAP
  ) {
    // Its buttons are at the bottom, so over it. Beside it only when it is too tall.
    top = preview.top - GAP - FIGURE;
    const besidePreview = { ...chat, right: preview.left - GAP + EDGE };
    if (top < chat.top) return figurePlaceIn(besidePreview, { composer }, view, safe) ?? "low";
  }
  if (top < chat.top) return "low";
  return { right: view.width - edge, bottom: view.height - top - FIGURE };
}

/** Where the figure stands in the open chat, undefined without one. */
export const figurePlaceAtom = Atom.make<ReturnType<typeof figurePlaceIn> | undefined>(
  undefined,
).pipe(Atom.keepAlive, Atom.withLabel("lazurio-figure-place"));

/** The offset from the page's top without transforms, so a composer on its way counts as arrived. */
function layoutTop(element: HTMLElement) {
  let top = 0;
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent)
    top += node.offsetTop;
  return top;
}

/**
 * A ref that starts with the shell's Buddy. Chat outside Lazurio never gets him, so nothing is
 * measured or observed there.
 */
const onceBuddyExists =
  (follow: (element: HTMLElement) => (() => void) | undefined) => (element: HTMLElement | null) => {
    if (!element) return;
    let left = false;
    let stop: (() => void) | undefined;
    void customElements.whenDefined("lazurio-buddy").then(() => {
      if (!left) stop = follow(element);
    });
    return () => {
      left = true;
      stop?.();
    };
  };

let latest: Element | undefined;

/**
 * Keeps the figure in the bottom right of `area` and off what is `taken` there, for as long as `mark`
 * is in the page. Measures again when one of `around` changes its size, or when the caller asks.
 */
function keepClear(
  mark: Element,
  around: ReadonlyArray<Element>,
  boxes: () => { readonly area: Box; readonly taken: Taken },
) {
  latest = mark;
  const measure = () => {
    if (latest !== mark) return;
    const { area, taken } = boxes();
    const safe = getComputedStyle(mark);
    const place = figurePlaceIn(
      area,
      taken,
      { width: window.innerWidth, height: window.innerHeight },
      { right: parseFloat(safe.paddingRight), bottom: parseFloat(safe.paddingBottom) },
    );
    const last = appAtomRegistry.get(figurePlaceAtom);
    if (
      typeof last === "object" &&
      typeof place === "object" &&
      last?.right === place?.right &&
      last?.bottom === place?.bottom
    )
      return;
    appAtomRegistry.set(figurePlaceAtom, place);
  };
  measure();
  const stop = observeResize(around, measure);
  window.addEventListener("resize", measure);
  return {
    measure,
    stop: () => {
      stop();
      window.removeEventListener("resize", measure);
      if (latest !== mark) return;
      latest = undefined;
      appAtomRegistry.set(figurePlaceAtom, undefined);
    },
  };
}

/** Follows the chat that holds `mark` for as long as the mark is in the page. */
export const followChat = onceBuddyExists((mark) => {
  const chat = mark.parentElement;
  const overlay = chat?.querySelector<HTMLElement>(":scope > [data-chat-composer-overlay]");
  const composer = overlay?.querySelector<HTMLElement>("[data-chat-composer-stack]");
  if (!chat || !overlay || !composer) return;
  // The overlay fills a new chat and shrinks to the composer after the first message.
  const { measure, stop } = keepClear(mark, [chat, overlay, composer], () => {
    const area = chat.getBoundingClientRect();
    const { left, right } = composer.getBoundingClientRect();
    const top = area.top + layoutTop(composer) - layoutTop(chat);
    return {
      area,
      taken: {
        composer: { left, right, top, bottom: top + composer.offsetHeight },
        preview: previewIn(area, mark.dataset.preview),
      },
    };
  });
  // The preview comes with a page that an agent opens, and the person drags it.
  const moves = new MutationObserver(measure);
  moves.observe(mark, { attributeFilter: ["data-preview"] });
  return () => {
    moves.disconnect();
    stop();
  };
});

/** Where the floating preview is, from its place in the chat that the mark carries. */
function previewIn(chat: Box, place: string | undefined): Box | undefined {
  if (place === undefined) return undefined;
  const [x = 0, y = 0, width = 0, height = 0] = place.split(" ").map(Number);
  const left = chat.left + x;
  const top = chat.top + y;
  return { left, top, right: left + width, bottom: top + height };
}

/**
 * Follows the open item of Approvals that holds `mark`. The figure stands in the corner of the list
 * beside it. In a narrow view, where the item takes the list's place, he stands over the buttons or
 * the form of the decision, and leaves when that takes the whole view.
 */
export const followApproval = onceBuddyExists((mark) => {
  const item = mark.parentElement;
  const list = item?.parentElement?.firstElementChild;
  if (!item || !list) return;
  const { measure, stop } = keepClear(mark, [list, item], () => {
    const beside = list.getBoundingClientRect();
    const area = beside.width > 0 ? beside : item.getBoundingClientRect();
    const decision = beside.width > 0 ? null : item.querySelector("[data-approval-decision]");
    const { left, bottom } = area;
    const composer = decision?.getBoundingClientRect() ?? {
      left,
      right: left,
      top: bottom,
      bottom,
    };
    return { area, taken: { composer } };
  });
  // The buttons give way to a form, which scrolls with the item.
  const changes = new MutationObserver(measure);
  changes.observe(item, { childList: true, subtree: true });
  item.addEventListener("scroll", measure, { capture: true, passive: true });
  return () => {
    changes.disconnect();
    item.removeEventListener("scroll", measure, { capture: true });
    stop();
  };
});

/**
 * Sets `data-under-sheet` on Buddy's layer while a sheet covers the page. The sheets' own state stays
 * inside the layout, and a `:has()` on the body would restyle the page with every change.
 */
export const followSheets = onceBuddyExists((layer) => {
  const follow = () =>
    layer.toggleAttribute(
      "data-under-sheet",
      document.querySelector('[data-slot="sheet-viewport"]:not([hidden])') !== null,
    );
  const observer = new MutationObserver(follow);
  // A sheet comes and goes with its portal, or stays in the page and only hides.
  observer.observe(document.body, { childList: true });
  observer.observe(document.documentElement, { subtree: true, attributeFilter: ["hidden"] });
  follow();
  return () => observer.disconnect();
});
