import * as Schema from "effect/Schema";

import { FIGURE, PAIR } from "./figurePlace";

/** The least distance from the window's edges, the snap back to the corner and one arrow's step. */
const EDGE = 8;
const SNAP = 40;
export const STEP = 16;
/** The small window, its distance from the figure, and what it keeps where there is no room. */
const WINDOW = { width: 400, height: 600, gap: 12, minWidth: 320, minHeight: 380 };

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
interface View {
  readonly width: number;
  readonly height: number;
}

/** Where the person put the figure, by the edges it is nearest to. Null is its usual place. */
export const MovedPlace = Schema.NullOr(
  Schema.Struct({
    h: Schema.Literals(["left", "right"]),
    x: Schema.Finite,
    v: Schema.Literals(["top", "bottom"]),
    y: Schema.Finite,
  }),
);
export type MovedPlace = typeof MovedPlace.Type;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/** The figure's box with its corner at the point, inside the window. */
export const figureBox = (left: number, top: number, view: View): Box => ({
  left: clamp(left, EDGE, view.width - FIGURE - EDGE),
  top: clamp(top, EDGE, view.height - FIGURE - EDGE),
  width: FIGURE,
  height: FIGURE,
});

export const boxOf = (place: MovedPlace, home: Box, view: View): Box =>
  place === null
    ? home
    : figureBox(
        place.h === "left" ? place.x : view.width - place.x - FIGURE,
        place.v === "top" ? place.y : view.height - place.y - FIGURE,
        view,
      );

/** The place of a figure left at the box. Dropped near its usual place, it is back in it. */
export function placeOf(box: Box, home: Box, view: View, snap = SNAP): MovedPlace {
  if (Math.hypot(box.left - home.left, box.top - home.top) <= snap) return null;
  const left = box.left + FIGURE / 2 < view.width / 2;
  const top = box.top + FIGURE / 2 < view.height / 2;
  return {
    h: left ? "left" : "right",
    x: Math.round(left ? box.left : view.width - box.left - FIGURE),
    v: top ? "top" : "bottom",
    y: Math.round(top ? box.top : view.height - box.top - FIGURE),
  };
}

/** Over both figures, where the shell opens Buddy's window. */
export const windowAtHome = (home: Box, view: View) =>
  windowOver({ ...home, width: PAIR }, view, false);

/**
 * Beside a moved figure: above or below, where there is more room, along its outer side. Where
 * neither has the window's height, to its left or right.
 */
export function windowBeside(figure: Box, view: View): Box {
  const above = figure.top - WINDOW.gap - EDGE;
  const below = view.height - figure.top - figure.height - WINDOW.gap - EDGE;
  if (Math.max(above, below) < WINDOW.height) {
    const west = figure.left - WINDOW.gap - EDGE;
    const east = view.width - figure.left - figure.width - WINDOW.gap - EDGE;
    const width = Math.min(WINDOW.width, Math.max(west, east));
    if (width >= WINDOW.minWidth) {
      const height = Math.min(WINDOW.height, view.height - 2 * EDGE);
      return {
        left:
          east >= west ? figure.left + figure.width + WINDOW.gap : figure.left - WINDOW.gap - width,
        top: clamp(figure.top + figure.height - height, EDGE, view.height - height - EDGE),
        width,
        height,
      };
    }
  }
  return windowOver(figure, view, below > above);
}

/** The message field always fits, so with no room left the window covers the figure. */
function windowOver(figure: Box, view: View, down: boolean): Box {
  const width = Math.min(WINDOW.width, view.width - 2 * EDGE);
  const room = down
    ? view.height - figure.top - figure.height - WINDOW.gap - EDGE
    : figure.top - WINDOW.gap - EDGE;
  const height = clamp(room, Math.min(WINDOW.minHeight, view.height - 2 * EDGE), WINDOW.height);
  const right = figure.left + figure.width;
  return {
    left: clamp(
      figure.left + figure.width / 2 >= view.width / 2 ? right - width : figure.left,
      EDGE,
      view.width - width - EDGE,
    ),
    top: clamp(
      down ? figure.top + figure.height + WINDOW.gap : figure.top - WINDOW.gap - height,
      EDGE,
      view.height - height - EDGE,
    ),
    width,
    height,
  };
}
