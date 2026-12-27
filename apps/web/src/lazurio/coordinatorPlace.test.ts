import { expect, it } from "vite-plus/test";

import { boxOf, figureBox, placeOf, windowAtHome, windowBeside } from "./coordinatorPlace";

const view = { width: 1280, height: 800 };
/** Left of Buddy in the corner: 22 px to the edges and 10 px between the two. */
const home = figureBox(1280 - 22 - 58 - 10 - 58, 800 - 22 - 58, view);

it("opens at home over both figures, with Buddy's right edge", () => {
  expect(home).toMatchObject({ left: 1132, top: 720 });
  expect(windowAtHome(home, view)).toEqual({ left: 858, top: 108, width: 400, height: 600 });
});

it("shrinks with a low page and covers the figures rather than lose its message field", () => {
  const low = { width: 1280, height: 560 };
  const lowHome = figureBox(1132, 480, low);
  expect(windowAtHome(lowHome, low)).toMatchObject({ top: 8, height: 460 });
  const lowest = { width: 1280, height: 320 };
  expect(windowAtHome(figureBox(1132, 240, lowest), lowest)).toMatchObject({ top: 8, height: 304 });
});

it("opens beside a moved figure where there is more room", () => {
  const tall = { width: 1280, height: 1000 };
  expect(windowBeside(figureBox(100, 60, tall), tall)).toMatchObject({ left: 100, top: 130 });
  expect(windowBeside(figureBox(1100, 900, tall), tall)).toMatchObject({ left: 758, top: 288 });
  // Neither above nor below: to the side with more room, inside the page.
  expect(windowBeside(figureBox(300, 370, view), view)).toEqual({
    left: 370,
    top: 8,
    width: 400,
    height: 600,
  });
  expect(windowBeside(figureBox(900, 370, view), view)).toMatchObject({ left: 488, width: 400 });
});

it("keeps a moved figure at the edges it was nearest to", () => {
  const moved = placeOf(figureBox(1000, 40, view), home, view);
  expect(moved).toEqual({ h: "right", x: 222, v: "top", y: 40 });
  const wider = { width: 1600, height: 900 };
  expect(boxOf(moved, home, wider)).toMatchObject({ left: 1320, top: 40 });
  // A page too small for the place keeps the figure inside.
  expect(boxOf(moved, home, { width: 200, height: 800 }).left).toBe(8);
});

it("snaps back home when dropped near it, but not after one arrow", () => {
  const near = figureBox(home.left - 30, home.top - 20, view);
  expect(placeOf(near, home, view)).toBeNull();
  expect(placeOf(figureBox(home.left - 41, home.top, view), home, view)).not.toBeNull();
  expect(placeOf(figureBox(home.left - 16, home.top, view), home, view, 0)).not.toBeNull();
  expect(boxOf(null, home, view)).toBe(home);
});
