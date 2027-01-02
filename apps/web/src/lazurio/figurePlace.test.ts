import { expect, it } from "vite-plus/test";

import { figurePlaceIn } from "./figurePlace";

const view = { width: 1600, height: 900 };
const chat = { left: 300, top: 50, right: 1600, bottom: 900 };
const composer = (left: number, right: number, top = 760, bottom = 900) => ({
  composer: { left, top, right, bottom },
});

it("keeps the corner where the figure fits beside the composer", () => {
  expect(figurePlaceIn(chat, composer(550, 1512), view)).toEqual({ right: 22, bottom: 22 });
  expect(figurePlaceIn(chat, composer(550, 1513), view)).toEqual({ right: 22, bottom: 148 });
});

it("keeps the corner under the composer of a new chat", () => {
  expect(figurePlaceIn(chat, composer(320, 1580, 400, 560), view)).toEqual({
    right: 22,
    bottom: 22,
  });
});

it("stands in the chat, not on the panel beside it or the terminal under it", () => {
  const inner = { ...chat, right: 1000, bottom: 620 };
  expect(figurePlaceIn(inner, composer(320, 980, 480, 620), view)).toEqual({
    right: 622,
    bottom: 428,
  });
});

it("leaves a chat too low for the figure and one that the panel covers", () => {
  const low = { ...chat, bottom: 240 };
  expect(figurePlaceIn(low, composer(320, 1580, 116, 240), view)).toEqual({
    right: 22,
    bottom: 900 - 50 - 58,
  });
  expect(figurePlaceIn(low, composer(320, 1580, 115, 240), view)).toBe("low");
  expect(figurePlaceIn({ ...chat, right: 300 }, composer(300, 300), view)).toBeNull();
});

it("keeps its distance from the notch and the home indicator, not from the panel or the terminal", () => {
  const safe = { right: 47, bottom: 21 };
  const beside = composer(550, 1465);
  expect(figurePlaceIn(chat, beside, view, safe)).toEqual({ right: 69, bottom: 43 });
  // The notch takes the room beside a composer one pixel wider.
  expect(figurePlaceIn(chat, composer(550, 1466), view, safe)).toEqual({ right: 69, bottom: 148 });
  const inner = { ...chat, right: 1000, bottom: 620 };
  expect(figurePlaceIn(inner, composer(320, 980, 480, 620), view, safe)).toEqual({
    right: 622,
    bottom: 428,
  });
});

it("goes over a floating preview in the corner, or beside one that is too tall", () => {
  const beside = composer(550, 1194);
  const preview = (left: number, top: number, right = 1588, bottom = 888) => ({
    left,
    top,
    right,
    bottom,
  });
  const place = (box: ReturnType<typeof preview>, taken = beside) =>
    figurePlaceIn(chat, { ...taken, preview: box }, view);
  expect(place(preview(1268, 655))).toEqual({ right: 22, bottom: 900 - 655 + 8 });
  expect(place(preview(1268, 100))).toEqual({ right: 1600 - 1268 + 8, bottom: 22 });
  // Beside it he would stand on the composer.
  expect(place(preview(1268, 100), composer(550, 1195))).toEqual({
    right: 1600 - 1268 + 8,
    bottom: 148,
  });
  // Elsewhere it is not in his way.
  expect(place(preview(1268, 100, 1588, 400))).toEqual({ right: 22, bottom: 22 });
  expect(place(preview(320, 655, 640))).toEqual({ right: 22, bottom: 22 });
  expect(place(preview(320, 60))).toBe("low");
});
