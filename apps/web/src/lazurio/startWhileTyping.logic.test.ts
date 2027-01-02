import { expect, it } from "vite-plus/test";

import { makeTypingReports, mayBeMetered } from "./startWhileTyping.logic";

/** Types a letter every five seconds and says when the server hears of it. */
const typeFor = (seconds: number, once: boolean) => {
  const reports = makeTypingReports();
  const told: Array<number> = [];
  for (let at = 0; at <= seconds; at += 5) if (reports.isDue("one", at * 1000, once)) told.push(at);
  return { reports, told };
};

it("tells the server at the first letter and while the typing goes on", () => {
  expect(typeFor(90, false).told).toEqual([0, 40, 80]);
});

it("tells it once where it may cost money, until a break", () => {
  const { reports, told } = typeFor(90, true);
  expect(told).toEqual([0]);
  expect(reports.isDue("one", 149_000, true)).toBe(false);
  expect(reports.isDue("one", 209_000, true)).toBe(true);
});

it("tells it at once of another thread or another agent", () => {
  const reports = makeTypingReports();
  expect(["one", "one", "two", "one"].map((key) => reports.isDue(key, 0, true))).toEqual([
    true,
    false,
    true,
    true,
  ]);
});

it("takes a phone for metered, and a computer that says so", () => {
  expect(mayBeMetered(undefined, true)).toBe(false);
  expect(mayBeMetered({ type: "wifi" }, true)).toBe(false);
  expect(mayBeMetered(undefined, false)).toBe(true);
  expect(mayBeMetered({ type: "cellular" }, true)).toBe(true);
  expect(mayBeMetered({ saveData: true }, true)).toBe(true);
});
