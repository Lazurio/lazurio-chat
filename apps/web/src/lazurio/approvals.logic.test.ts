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

const approved: ApprovalOutcome = { kind: "approved", effect: "merge" };
const KEY = "review/acme/web/2";
const records = (change: Partial<ApprovalRecord> = {}) =>
  new Map([
    [
      KEY,
      {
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
    const [row] = approvalRows(result([], [newer]), late, records({ left: true }));
    expect(row).toMatchObject({ key: KEY, outcome: null });
  });

  it("shows what was taken back before the search finds it again", () => {
    const back = records({ outcome: null, left: true });
    expect(approvalRows(result([], []), 2_000, back)).toHaveLength(1);
    expect(approvalRows(result([], []), 1_000 + SEARCH_LAG_MS, back)).toEqual([]);
  });
});

it("counts what came back only in part as waiting", () => {
  const move = { assign: "me", unassign: "jan", message: null, added: false, failed: null };
  expect(isWaiting(null)).toBe(true);
  expect(isWaiting({ kind: "taken-back", from: newer.author!, move })).toBe(true);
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
