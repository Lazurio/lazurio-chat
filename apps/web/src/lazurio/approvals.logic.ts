import type { ApprovalItem, ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PullRequestActor, PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { sameLogin } from "@t3tools/shared/lazurioApprovals";
import { normalizeSearchText } from "@t3tools/shared/searchRanking";

/** A `request` is an issue assigned to the person, a `review` a pull request that asks for theirs. */
export type ApprovalKind = "request" | "review";
export type ApprovalFilter = "requests" | "reviews" | "questions";

export interface ApprovalsSearch {
  readonly filter?: ApprovalFilter | undefined;
  /** `WaitingRow.key` of the open item. */
  readonly item?: string | undefined;
}

const ITEM =
  /^(?:(?:request|review)\/[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+\/[1-9]\d*|chat\/[^/\s]+\/[^/\s]+)$/;
const FILTERS: ReadonlyArray<unknown> = ["requests", "reviews", "questions"];

const isFilter = (value: unknown): value is ApprovalFilter => FILTERS.includes(value);

/** Names both keys, so an invalid value does not survive the router's search merge. */
export const approvalsSearch = (raw: Record<string, unknown>): ApprovalsSearch => ({
  filter: isFilter(raw["filter"]) ? raw["filter"] : undefined,
  item: typeof raw["item"] === "string" && ITEM.test(raw["item"]) ? raw["item"] : undefined,
});

/** The same place as one text, for a tab of the right panel. Empty for the whole list. */
export const approvalsPlace = ({ filter, item }: ApprovalsSearch) =>
  new URLSearchParams({
    ...(filter === undefined ? {} : { filter }),
    ...(item === undefined ? {} : { item }),
  }).toString();

export const approvalsAt = (place: string | undefined) =>
  approvalsSearch(Object.fromEntries(new URLSearchParams(place)));

export const approvalKey = (kind: ApprovalKind, item: ApprovalItem) =>
  `${kind}/${item.repository}/${item.number}`;

/** Names a Chat and not one of its questions, as it asks the next one in the same place. */
export const chatKey = ({ environmentId, threadId }: ScopedThreadRef) =>
  `chat/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

/** What this document keeps of an item belongs to one account. The server may change its own. */
export const ownKey = (accountId: string, key: string) => `${accountId}/${key}`;

const FILTER_OF = { request: "requests", review: "reviews", chat: "questions" } as const;

export const inFilter = (kind: WaitingRow["kind"], filter: ApprovalFilter | undefined) =>
  filter === undefined || filter === FILTER_OF[kind];

export const includesLogin = (people: ReadonlyArray<PullRequestActor>, login: string) =>
  people.some((person) => sameLogin(person.login, login));

/** GitHub names a team it asks for a check as `owner/team`. */
export const isTeam = (login: string) => login.includes("/");

/** Through whom GitHub asks the person for a check: themselves, or else a team. */
export const askedThrough = (reviewers: ReadonlyArray<PullRequestActor>, me: string) =>
  includesLogin(reviewers, me) ? me : reviewers.find(({ login }) => isTeam(login))?.login;

/** What an approval leads to: a merge by somebody, one by GitHub itself, or nothing at all. */
export type ApprovalEffect = "merge" | "auto-merge" | "advisory";

export type ApprovalOutcome =
  /** `version` is what the person decided about, see `versionOf`. */
  | { readonly kind: "approved"; readonly version: string; readonly effect: ApprovalEffect }
  | { readonly kind: "returned"; readonly version: string; readonly note: string }
  | {
      readonly kind: "passed";
      readonly to: PullRequestActor;
      /** The login of who had the item before: the person, or the team they were asked through. */
      readonly from: string;
      readonly message: string | null;
      /**
       * GitHub confirmed that `to` got the item from here, in the very attempt that finished the
       * hand-over. Only then do they lose it when it is taken back.
       */
      readonly added: boolean;
      /** A request for the person's team stays on GitHub, so the item may stay listed. */
      readonly teamAsked: boolean;
    }
  | { readonly kind: "finished"; readonly message: string | null };

export type ApprovalFormKind = "approve" | "changes" | "done" | "hand" | "author";

/** What an attempt that did not finish was sending. GitHub may have it or not. */
export interface ApprovalSending {
  /** Names this one sending in the text itself, see `sentBody`. */
  readonly id: string;
  /** Empty when the item was to go without a word. */
  readonly text: string;
  /** The login of who was to get the item. Null for a verdict and for a request that is done. */
  readonly to: string | null;
}

/** What the person has started on one item. Only they give it up, by sending or closing it. */
export interface ApprovalDraft {
  readonly form: ApprovalFormKind | null;
  /** What was on screen when the form was opened, which the decision is about. */
  readonly version: string | null;
  readonly note: string;
  readonly to: PullRequestActor | null;
  /** All that is kept of an attempt that did not finish. The rest is read from GitHub every time. */
  readonly sent: ApprovalSending | null;
  readonly sending: boolean;
  /** Why the last attempt did not finish. */
  readonly problem: string | null;
}
export const EMPTY_DRAFT: ApprovalDraft = {
  form: null,
  version: null,
  note: "",
  to: null,
  sent: null,
  sending: false,
  problem: null,
};

/** What GitHub confirmed of what the person did here, kept only in this document. */
export interface ApprovalRecord {
  /** `ApprovalAccount.id` of who did it. Nobody else sees it. */
  readonly account: string;
  readonly kind: ApprovalKind;
  readonly item: ApprovalItem;
  /** Null once the person took it back. */
  readonly outcome: ApprovalOutcome | null;
  readonly at: number;
  /** The person has left the page since, so its row no longer stays for them to see. */
  readonly left: boolean;
}
export type ApprovalRecords = ReadonlyMap<string, ApprovalRecord>;

export interface ApprovalRow {
  readonly key: string;
  readonly kind: ApprovalKind;
  readonly item: ApprovalItem;
  readonly outcome: ApprovalOutcome | null;
  /** When the person decided or took it back here. What was read before does not know about it. */
  readonly decidedAt: number | null;
}

/** A Chat that waits for an answer, with everything it asks. */
export interface ChatRow {
  readonly key: string;
  readonly kind: "chat";
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly createdAt: string;
}

export type WaitingRow = ApprovalRow | ChatRow;

const askedAt = (row: WaitingRow) =>
  Date.parse(row.kind === "chat" ? row.createdAt : row.item.createdAt);

export const newestFirst = (rows: ReadonlyArray<WaitingRow>) =>
  rows.toSorted((a, b) => askedAt(b) - askedAt(a));

/** Whether the person still has to do something about it. */
export const isWaiting = (row: WaitingRow) => row.kind === "chat" || row.outcome === null;

/** GitHub's search answers from an index that trails writes by a while. */
export const SEARCH_LAG_MS = 2 * 60_000;

/** What a decided item says in its row, null when it waits again and undefined without a row. */
function decidedRow({ at, left, outcome }: ApprovalRecord, isListed: boolean, readAt: number) {
  const isTooOld = readAt < at + SEARCH_LAG_MS;
  if (outcome === null) return isListed || isTooOld ? null : undefined;
  if (isTooOld || !isListed) return left ? undefined : outcome;
  // Listed for a team of theirs, which the person who still looks at the row has been told.
  return !left && outcome.kind === "passed" && outcome.teamAsked ? outcome : null;
}

/**
 * GitHub's list with what the person just did laid over it. A decided item keeps its row
 * until they leave the page, or until a list read long enough after says it waits for them again.
 * Otherwise the record only corrects a list too old to know about it.
 */
export function approvalRows(
  result: ApprovalsResult,
  readAt: number,
  records: ApprovalRecords,
): ReadonlyArray<ApprovalRow> {
  const rows: ApprovalRow[] = [];
  const listed = new Set<string>();
  for (const [kind, { items }] of [
    ["request", result.issues],
    ["review", result.pullRequests],
  ] as const) {
    for (const item of items) {
      const key = approvalKey(kind, item);
      listed.add(key);
      const record = records.get(ownKey(result.account.id, key));
      const outcome = record === undefined ? null : decidedRow(record, true, readAt);
      if (outcome === undefined) continue;
      rows.push({ key, kind, item, outcome, decidedAt: record?.at ?? null });
    }
  }
  for (const record of records.values()) {
    const { account, at, item, kind } = record;
    const key = approvalKey(kind, item);
    if (account !== result.account.id || listed.has(key)) continue;
    const outcome = decidedRow(record, false, readAt);
    if (outcome !== undefined) rows.push({ key, kind, item, outcome, decidedAt: at });
  }
  return rows;
}

export const approvalEffect = (work: PullRequestDetail): ApprovalEffect =>
  work.viewerPermissions?.approvalAdvisory === true
    ? "advisory"
    : work.autoMergeEnabled === true
      ? "auto-merge"
      : "merge";

/** Its author offers finished work for a decision. */
export const isReady = ({ isDraft, state }: PullRequestDetail) => state === "open" && !isDraft;

/** What a decision about finished work is about: its code, and the branch that code goes to. */
export const versionOf = ({ baseBranch, headSha }: PullRequestDetail) => `${headSha} ${baseBranch}`;

/**
 * Finished work is still what the person decides about. GitHub itself refuses only a verdict on
 * other code, so everything they read is compared right before the write.
 */
export const isSameWork = (
  form: "approve" | "changes",
  seen: PullRequestDetail,
  now: PullRequestDetail,
) =>
  isReady(now) &&
  versionOf(now) === versionOf(seen) &&
  now.title === seen.title &&
  now.body === seen.body &&
  (form !== "approve" || approvalEffect(now) === approvalEffect(seen));

export const personName = (actor: PullRequestActor | null) =>
  actor?.name?.trim() || (actor?.login ?? "ghost");

const wordsOf = (row: WaitingRow) => {
  if (row.kind === "chat") return [row.title];
  const { author, number, repository, title } = row.item;
  return [title, author?.name, author?.login, repository, `#${number}`];
};

export function matchesApproval(row: WaitingRow, query: string): boolean {
  const text = normalizeSearchText(wordsOf(row).join(" "));
  return normalizeSearchText(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}
