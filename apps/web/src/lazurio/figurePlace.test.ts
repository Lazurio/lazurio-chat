import { expect, it } from "vite-plus/test";

import { figurePlaceIn } from "./figurePlace";

const view = { width: 1600, height: 900 };
const chat = { left: 300, top: 50, right: 1600, bottom: 900 };
const composer = (left: number, right: number, top = 760, bottom = 900) => ({
  left,
  top,
  right,
  bottom,
});

it("keeps the corner where two figures fit beside the composer", () => {
  expect(figurePlaceIn(chat, composer(550, 1444), view)).toEqual({ right: 22, bottom: 22 });
  expect(figurePlaceIn(chat, composer(550, 1445), view)).toEqual({ right: 22, bottom: 148 });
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

it("stays off the header of a low chat and leaves when the panel covers the chat", () => {
  const low = { ...chat, bottom: 240 };
  expect(figurePlaceIn(low, composer(320, 1580, 70, 240), view)?.bottom).toBe(900 - 50 - 58);
  expect(figurePlaceIn({ ...chat, right: 300 }, composer(300, 300), view)).toBeNull();
});
