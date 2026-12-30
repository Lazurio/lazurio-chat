import { expect, it } from "vite-plus/test";

import { addToTrail, trailBack, type TrailEntry } from "./settingsTrail";

const trailOf = (...entries: ReadonlyArray<readonly [number, string, ("wide" | undefined)?]>) =>
  entries.reduce<ReadonlyArray<TrailEntry>>(
    (trail, [index, pathname, wide]) =>
      addToTrail(trail, { index, pathname, wide: wide !== undefined }),
    [],
  );

it("leads from a section to the list, and from the list out of Settings", () => {
  expect(trailBack(trailOf([4, "/settings"], [5, "/settings/chat"]))).toBe(-1);
  expect(trailBack(trailOf([4, "/settings"]))).toBe(-1);
});

it("leads from a section opened by a link to the page with the link", () => {
  expect(trailBack(trailOf([4, "/settings/connections"]))).toBe(-1);
  // Another Environment of the section is an entry of its own.
  const scoped = trailOf(
    [4, "/settings/connections"],
    [5, "/settings/connections"],
    [6, "/settings/connections"],
  );
  expect(trailBack(scoped)).toBe(-3);
});

it("skips the entries of the same section on the way to the list", () => {
  expect(trailBack(trailOf([4, "/settings"], [5, "/settings/tools"], [6, "/settings/tools"]))).toBe(
    -2,
  );
});

it("forgets the entries that were left by going back or replaced", () => {
  const left = trailOf([4, "/settings"], [5, "/settings/chat"], [4, "/settings"]);
  expect(left).toEqual([{ index: 4, pathname: "/settings", wide: false }]);
  const replaced = trailOf([4, "/settings/chat"], [4, "/settings/tools"]);
  expect(replaced.map(({ pathname }) => pathname)).toEqual(["/settings/tools"]);
});

it("shows the list in place of a section that a wide window opened", () => {
  // The window became narrow, and the entry was recorded once more.
  const narrowed = trailOf([4, "/settings/chat", "wide"], [4, "/settings/chat"]);
  expect(trailBack(narrowed)).toBe("list");
  expect(trailBack(trailOf([4, "/settings/chat", "wide"], [4, "/settings"]))).toBe(-1);
});

it("closes Settings where the tab began with them", () => {
  expect(trailBack(trailOf([0, "/settings/chat"]))).toBe("close");
  expect(trailBack(trailOf([0, "/settings/chat"], [1, "/settings/chat"]))).toBe("close");
  expect(trailBack([])).toBe("close");
});
