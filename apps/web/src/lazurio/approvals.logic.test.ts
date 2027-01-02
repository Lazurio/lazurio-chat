import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ApprovalItem, ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { describe, expect, it } from "vite-plus/test";

import {
  approvalRows,
  approvalsAt,
  approvalsPlace,
  approvalsSearch,
  askedThrough,
  chatKey,
  isSameWork,
  matchesApproval,
  newestFirst,
  ownKey,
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

const approved: ApprovalOutcome = { kind: "approved", version: "sha-1 main", effect: "merge" };
const passed: ApprovalOutcome = {
  kind: "passed",
  to: { login: "jan", name: "Jan", avatarUrl: null },
  from: "me",
  message: null,
  added: true,
  teamAsked: false,
};
const KEY = "review/acme/web/2";
const records = (...changes: ReadonlyArray<Partial<ApprovalRecord>>) =>
  new Map(
    (changes.length === 0 ? [{}] : changes).map((change) => {
      const record: ApprovalRecord = {
        account: "1",
        kind: "review",
        item: newer,
        outcome: approved,
        at: 1_000,
        left: false,
        ...change,
      };
      return [ownKey(record.account, KEY), record];
    }),
  );

describe("approvalsSearch", () => {
  it.each([
    [{ filter: "requests", item: "request/acme/web/12" }, true],
    [{ filter: "questions", item: "chat/env-1/mcp%3A48" }, true],
    [{ filter: "nonsense", item: "issue/acme/web/12" }, false],
    [{ item: "chat/env-1/a/b" }, false],
    [{ filter: 3, item: "request/acme/web/0" }, false],
    [{ item: "request/acme/../../12" }, false],
  ])("reads %j", (raw, valid) => {
    expect(approvalsSearch(raw)).toEqual(valid ? raw : { filter: undefined, item: undefined });
  });
});

describe("approvalsPlace", () => {
  it.each([
    {},
    { filter: "reviews" },
    { filter: "requests", item: "request/acme/web/12" },
  ] as const)("is read back as %j", (search) => {
    expect(approvalsAt(approvalsPlace(search))).toEqual(search);
  });

  it("is the whole list without a place and with one that is not valid", () => {
    expect(approvalsPlace({})).toBe("");
    expect(approvalsAt(undefined)).toEqual({});
    expect(approvalsAt("item=secret/1&filter=x")).toEqual({});
  });
});

describe("askedThrough", () => {
  it.each([
    [["eva", "acme/checks", "Me"], "me"],
    [["eva", "acme/checks"], "acme/checks"],
    [["eva"], undefined],
  ])("%j", (logins, through) => {
    const reviewers = logins.map((login) => ({ login, name: null, avatarUrl: null }));
    expect(askedThrough(reviewers, "me")).toBe(through);
  });
});

describe("approvalRows", () => {
  const SOON = 2_000;
  const LATE = 1_000 + SEARCH_LAG_MS;
  const outcomesOf = (reviews: ReadonlyArray<ApprovalItem>, readAt: number, all = records()) =>
    approvalRows(result([], reviews), readAt, all).map(({ outcome }) => outcome);

  it("puts requests, reviews and Chats in one list, newest first", () => {
    const thread = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("mcp:1") };
    const chat = {
      key: chatKey(thread),
      kind: "chat",
      thread,
      title: "Export",
      createdAt: "2026-10-01T18:00:00Z",
    } as const;
    expect(approvalsSearch({ item: chat.key }).item).toBe(chat.key);
    const rows = newestFirst([chat, ...approvalRows(result([older], [newer]), 0, new Map())]);
    expect(rows).toEqual([
      { key: KEY, kind: "review", item: newer, outcome: null, decidedAt: null },
      chat,
      { key: "request/acme/web/1", kind: "request", item: older, outcome: null, decidedAt: null },
    ]);
  });

  it("keeps a decided row, listed or not, until the person leaves", () => {
    for (const reviews of [[newer], []]) {
      const [row] = approvalRows(result([], reviews), SOON, records());
      expect(row).toMatchObject({ key: KEY, outcome: approved, decidedAt: 1_000 });
      expect(outcomesOf(reviews, SOON, records({ left: true }))).toEqual([]);
    }
    // Later it is still there for the person who still looks at it.
    expect(outcomesOf([], LATE)).toEqual([approved]);
    expect(outcomesOf([], LATE, records({ left: true }))).toEqual([]);
  });

  it("believes GitHub again once its search had time to catch up", () => {
    // Asked again after it was decided: it waits like any other.
    for (const outcome of [approved, passed])
      for (const left of [true, false])
        expect(outcomesOf([newer], LATE, records({ outcome, left }))).toEqual([null]);
    // The team's request is why this one is still listed. The person has been told.
    const outcome = { ...passed, teamAsked: true };
    expect(outcomesOf([newer], LATE, records({ outcome }))).toEqual([outcome]);
    expect(outcomesOf([newer], LATE, records({ outcome, left: true }))).toEqual([null]);
  });

  it("shows what was taken back before the search finds it again", () => {
    for (const left of [true, false]) {
      const back = records({ outcome: null, left });
      expect(outcomesOf([], SOON, back)).toEqual([null]);
      expect(outcomesOf([newer], LATE, back)).toEqual([null]);
      expect(outcomesOf([], LATE, back)).toEqual([]);
    }
  });

  it("keeps apart what two accounts decided about the same item", () => {
    const both = records({}, { account: "2", outcome: passed });
    const seenBy = (id: string, reviews: ReadonlyArray<ApprovalItem>) =>
      approvalRows({ ...result([], reviews), account: { id, login: id } }, SOON, both).map(
        ({ outcome }) => outcome,
      );
    expect(seenBy("1", [newer])).toEqual([approved]);
    expect(seenBy("2", [newer])).toEqual([passed]);
    expect(seenBy("3", [newer])).toEqual([null]);
    expect(seenBy("3", [])).toEqual([]);
  });
});

it.each([
  ["zofie", true],
  ["item 2", true],
  ["web octo", true],
  ["#2", true],
  ["zofie api", false],
])("searches for %s", (query, found) => {
  const row = { key: KEY, kind: "review", item: newer, outcome: null, decidedAt: null } as const;
  expect(matchesApproval(row, query)).toBe(found);
});

it.each<[string, Partial<PullRequestDetail>, { approve: boolean; changes: boolean }]>([
  ["nothing changed", {}, { approve: true, changes: true }],
  // Whether GitHub still asks the person is another matter.
  ["nobody is asked", { reviewers: [] }, { approve: true, changes: true }],
  ["another version came", { headSha: "sha-2" }, { approve: false, changes: false }],
  ["it goes elsewhere", { baseBranch: "release" }, { approve: false, changes: false }],
  ["it has another title", { title: "Something else" }, { approve: false, changes: false }],
  ["it says something else", { body: "Something else" }, { approve: false, changes: false }],
  // An approval would lead to something else than the person was told.
  ["it merges by itself now", { autoMergeEnabled: true }, { approve: false, changes: true }],
  ["the author took it back", { isDraft: true }, { approve: false, changes: false }],
  ["it was merged", { state: "merged" }, { approve: false, changes: false }],
  ["it was closed", { state: "closed" }, { approve: false, changes: false }],
])("compares finished work with what was on screen: %s", (_what, change, expected) => {
  const seen = {
    state: "open",
    isDraft: false,
    headSha: "sha-1",
    baseBranch: "main",
    title: "Item 2",
    body: "Please check.",
    autoMergeEnabled: false,
    reviewers: [{ login: "me", name: null, avatarUrl: null }],
  } as unknown as PullRequestDetail;
  const now = { ...seen, ...change };
  expect({
    approve: isSameWork("approve", seen, now),
    changes: isSameWork("changes", seen, now),
  }).toEqual(expected);
});
