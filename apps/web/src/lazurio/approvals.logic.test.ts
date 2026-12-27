import type { ApprovalItem, ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import { describe, expect, it } from "vite-plus/test";

import {
  approvalRows,
  approvalsSearch,
  isWaiting,
  matchesApproval,
  SEARCH_LAG_MS,
  type ApprovalOutcome,
  type ApprovalRecord,
} from "./approvals.logic";

const item = (number: number, createdAt: string): ApprovalItem => ({
  number,
  title: `Item ${number}`,
  url: `https://github.com/acme/web/${number}`,
  repository: "acme/web",
  author: { login: "octo", name: "Žofie Malá", avatarUrl: null },
  createdAt,
});
const older = item(1, "2026-10-01T10:00:00Z");
const newer = item(2, "2026-10-02T10:00:00Z");
const result = (issues: ReadonlyArray<ApprovalItem>, reviews: ReadonlyArray<ApprovalItem>) =>
  ({
    account: { id: "1", login: "me" },
    issues: { items: issues, hasMore: false, url: "https://github.com/issues" },
    pullRequests: { items: reviews, hasMore: false, url: "https://github.com/pulls" },
  }) satisfies ApprovalsResult;

const approved: ApprovalOutcome = { kind: "approved", headSha: "sha-1", effect: "merge" };
const passed = (
  step: "unassign" | "message" | null,
  teamAsked = false,
): ApprovalOutcome & { kind: "passed" } => ({
  kind: "passed",
  to: { login: "jan", name: "Jan", avatarUrl: null },
  teamAsked,
  move: {
    assign: "jan",
    unassign: "me",
    keep: false,
    message: null,
    added: true,
    failed: step === null ? null : { step, text: "Refused" },
  },
});
const KEY = "review/acme/web/2";
const records = (change: Partial<ApprovalRecord> = {}) =>
  new Map([
    [
      KEY,
      {
        account: "1",
        kind: "review",
        item: newer,
        outcome: approved,
        at: 1_000,
        left: false,
        ...change,
      } as const,
    ],
  ]);

describe("approvalsSearch", () => {
  it.each([
    [{ filter: "requests", item: "request/acme/web/12" }, true],
    [{ filter: "nonsense", item: "issue/acme/web/12" }, false],
    [{ filter: 3, item: "request/acme/web/0" }, false],
    [{ item: "request/acme/../../12" }, false],
  ])("reads %j", (raw, valid) => {
    expect(approvalsSearch(raw)).toEqual(valid ? raw : { filter: undefined, item: undefined });
  });
});

describe("approvalRows", () => {
  it("puts requests and reviews in one list, newest first", () => {
    const rows = approvalRows(result([older], [newer]), 0, new Map());
    expect(rows.map(({ key }) => key)).toEqual([KEY, "request/acme/web/1"]);
  });

  it("keeps a decided row, listed or not, until the person leaves", () => {
    for (const reviews of [[newer], []]) {
      const [row] = approvalRows(result([], reviews), 2_000, records());
      expect(row).toMatchObject({ key: KEY, outcome: approved });
      expect(approvalRows(result([], reviews), 2_000, records({ left: true }))).toEqual([]);
    }
  });

  it("believes GitHub again once its search had time to catch up", () => {
    const late = 1_000 + SEARCH_LAG_MS;
    // Asked again after it was approved: it waits like any other.
    for (const left of [true, false]) {
      const [row] = approvalRows(result([], [newer]), late, records({ left }));
      expect(row).toMatchObject({ key: KEY, outcome: null });
    }
    // No longer listed, it stays for the person who still looks at it.
    expect(approvalRows(result([], []), late, records())).toHaveLength(1);
    // The team's request is why this one is still listed.
    const team = passed(null, true);
    const [row] = approvalRows(result([], [newer]), late, records({ outcome: team }));
    expect(row?.outcome).toBe(team);
  });

  it("keeps in the list what could not be taken off the person", () => {
    const unfinished = records({ outcome: passed("unassign"), left: true });
    for (const reviews of [[newer], []]) {
      const [row] = approvalRows(result([], reviews), 2_000, unfinished);
      expect(row).toMatchObject({ key: KEY, outcome: { kind: "passed" } });
    }
    const late = 1_000 + SEARCH_LAG_MS;
    const here = records({ outcome: passed("unassign") });
    expect(approvalRows(result([], [newer]), late, here)[0]?.outcome).not.toBeNull();
    expect(approvalRows(result([], []), late, here)).toEqual([]);
  });

  it("shows nobody what another account decided", () => {
    const [row] = approvalRows(result([], [newer]), 2_000, records({ account: "2" }));
    expect(row).toMatchObject({ key: KEY, outcome: null });
    expect(approvalRows(result([], []), 2_000, records({ account: "2" }))).toEqual([]);
  });

  it("shows what was taken back before the search finds it again", () => {
    const back = records({ outcome: null, left: true });
    expect(approvalRows(result([], []), 2_000, back)).toHaveLength(1);
    expect(approvalRows(result([], []), 1_000 + SEARCH_LAG_MS, back)).toEqual([]);
  });
});

it("counts what is still with the person as waiting", () => {
  const { move, to } = passed("unassign");
  expect(isWaiting(null)).toBe(true);
  expect(isWaiting({ kind: "taken-back", from: to, move })).toBe(true);
  expect(isWaiting(passed("unassign"))).toBe(true);
  expect(isWaiting(passed("message"))).toBe(false);
  expect(isWaiting(approved)).toBe(false);
});

it.each([
  ["zofie", true],
  ["item 2", true],
  ["web octo", true],
  ["#2", true],
  ["zofie api", false],
])("searches for %s", (query, found) => {
  const row = { key: KEY, kind: "review", item: newer, outcome: null } as const;
  expect(matchesApproval(row, query)).toBe(found);
});
