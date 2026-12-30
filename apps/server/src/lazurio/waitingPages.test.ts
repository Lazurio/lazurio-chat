import { expect, it } from "vite-plus/test";

import { waitingPages } from "./waitingPages.ts";

const HOUR = 60 * 60 * 1000;
const NOW = 100 * HOUR;

/** A page that an agent last used this many hours ago. */
const page = (name: string, hours: number, ...actions: ReadonlyArray<string>) => ({
  name,
  usedAt: NOW - hours * HOUR,
  actionTimeline: actions.map((action) => ({ action })),
});
const waiting = (...pages: ReadonlyArray<ReturnType<typeof page>>) =>
  waitingPages(pages, NOW).map(({ name }) => name);

it("lets a page wait until the end of the next day and no longer", () => {
  expect(waiting(page("yesterday morning", 31, "type"), page("before", 48, "type"))).toEqual([
    "yesterday morning",
  ]);
});

it("prefers what an agent filled in to what it has only read, however long ago that was", () => {
  const night = ["1", "2", "3", "4", "5"].map((name) => page(name, 1, "navigate", "scroll"));
  expect(waiting(...night, page("the evening's form", 14, "navigate", "type"))).toEqual([
    "the evening's form",
    "1",
    "2",
    "3",
    "4",
  ]);
});

it("lets only five wait, those used last", () => {
  const forms = [7, 2, 5, 3, 6, 4].map((hours) => page(String(hours), hours, "click"));
  expect(waiting(...forms)).toEqual(["2", "3", "4", "5", "6"]);
});
