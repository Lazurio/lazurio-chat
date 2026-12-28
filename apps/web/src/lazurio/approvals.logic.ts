import type {
  ApprovalItem,
  ApprovalReassignResult,
  ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import type { PullRequestActor, PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { normalizeSearchText } from "@t3tools/shared/searchRanking";

/** A `request` is an issue assigned to the person, a `review` a pull request that asks for theirs. */
export type ApprovalKind = "request" | "review";
export type ApprovalFilter = "requests" | "reviews";

export interface ApprovalsSearch {
  readonly filter?: ApprovalFilter | undefined;
  /** `ApprovalRow.key` of the open item. */
  readonly item?: string | undefined;
}

const ITEM = /^(?:request|review)\/[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+\/[1-9]\d*$/;

/** Names both keys, so an invalid value does not survive the router's search merge. */
export const approvalsSearch = (raw: Record<string, unknown>): ApprovalsSearch => ({
  filter: raw["filter"] === "requests" || raw["filter"] === "reviews" ? raw["filter"] : undefined,
  item: typeof raw["item"] === "string" && ITEM.test(raw["item"]) ? raw["item"] : undefined,
});

export const approvalKey = (kind: ApprovalKind, item: ApprovalItem) =>
  `${kind}/${item.repository}/${item.number}`;

/** What this document keeps of an item belongs to one account. The server may change its own. */
export const ownKey = (accountId: string, key: string) => `${accountId}/${key}`;

export const inFilter = (kind: ApprovalKind, filter: ApprovalFilter | undefined) =>
  filter === undefined || filter === (kind === "request" ? "requests" : "reviews");

export const sameLogin = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

export const includesLogin = (people: ReadonlyArray<PullRequestActor>, login: string) =>
  people.some((person) => sameLogin(person.login, login));

/** One item passing from one person to another, and how far it got. */
export interface ApprovalMove {
  /** The login that gets the item, or null when only `unassign` has to go. */
  readonly assign: string | null;
  readonly unassign: string | null;
  /** `unassign` had the item before `assign` came to it, so both have it afterwards. */
  readonly keep: boolean;
  readonly message: string | null;
  /** Who had a request on the person's screen. Anybody else who has it by now stops the move. */
  readonly seen?: ReadonlyArray<string>;
  /** This move gave the item to `assign`, who did not have it before. */
  readonly added: boolean;
  /** Set when a step after the first one failed. The steps from it on are still missing. */
  readonly failed: {
    /** `answer` when none came, so any of the steps may be missing. */
    readonly step: NonNullable<ApprovalReassignResult["failed"]>["step"] | "answer";
    readonly text: string;
  } | null;
}

/** What an approval leads to: a merge by somebody, one by GitHub itself, or nothing at all. */
export type ApprovalEffect = "merge" | "auto-merge" | "advisory";

export type ApprovalOutcome =
  /** `headSha` is the version the person decided about. */
  | { readonly kind: "approved"; readonly headSha: string; readonly effect: ApprovalEffect }
  | { readonly kind: "returned"; readonly headSha: string; readonly note: string }
  | {
      readonly kind: "passed";
      readonly to: PullRequestActor;
      readonly move: ApprovalMove;
      /** A request for the person's team stays on GitHub, so the item may stay listed. */
      readonly teamAsked: boolean;
    }
  /** Back with the person, but a colleague could not be removed. */
  | { readonly kind: "taken-back"; readonly from: PullRequestActor; readonly move: ApprovalMove };

export type ApprovalFormKind = "approve" | "changes" | "hand" | "author";

/** What the person has started on one item. Only they give it up, by sending or discarding it. */
export interface ApprovalDraft {
  readonly form: ApprovalFormKind | null;
  /** The version on screen when the form was opened, which the decision is about. */
  readonly headSha: string | null;
  readonly note: string;
  readonly to: PullRequestActor | null;
  readonly sending: boolean;
  /** Why the last attempt changed nothing. */
  readonly problem: string | null;
}
export const EMPTY_DRAFT: ApprovalDraft = {
  form: null,
  headSha: null,
  note: "",
  to: null,
  sending: false,
  problem: null,
};

/** What the person did here, kept only in this document. GitHub holds the decision itself. */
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
}

/** GitHub's search answers from an index that trails writes by a while. */
export const SEARCH_LAG_MS = 2 * 60_000;

/** The person has yet to decide. */
export const isUndecided = (outcome: ApprovalOutcome | null) =>
  outcome === null || outcome.kind === "taken-back";

/** An item that may not be taken off the person yet is still theirs, whoever else has it too. */
export const isWaiting = (outcome: ApprovalOutcome | null) =>
  isUndecided(outcome) ||
  (outcome?.kind === "passed" &&
    outcome.move.failed !== null &&
    outcome.move.failed.step !== "message");

/** What the person wrote to a colleague and GitHub may not have, so it exists only here. */
export const unsentText = (outcome: ApprovalOutcome | null) =>
  outcome?.kind === "passed" && outcome.move.failed !== null ? outcome.move.message : null;

/** Once GitHub took the item off the person, only their message to the colleague can be missing. */
function offThePerson(record: ApprovalRecord): ApprovalRecord {
  const { outcome } = record;
  if (outcome?.kind !== "passed" || outcome.move.failed === null || unsentText(outcome) === null)
    return record;
  const failed = { ...outcome.move.failed, step: "message" } as const;
  return { ...record, outcome: { ...outcome, move: { ...outcome.move, failed } } };
}

/**
 * The list with what the person just did laid over it, newest first. A decided item keeps its row
 * until they leave the page, or until a list read long enough after says it waits for them again.
 * Otherwise the record only corrects a list too old to know about it. Text that was not sent keeps
 * its row until the person deals with it, and comes back in the form when the item does.
 */
export function approvalRows(
  result: ApprovalsResult,
  readAt: number,
  records: ApprovalRecords,
): ReadonlyArray<ApprovalRow> {
  const rows: ApprovalRow[] = [];
  const listed = new Set<string>();
  const isTooOld = ({ at }: ApprovalRecord) => readAt < at + SEARCH_LAG_MS;
  const applies = (record: ApprovalRecord, isListed: boolean) => {
    const { left, outcome } = record;
    return (
      isTooOld(record) ||
      (!left &&
        (isListed
          ? isWaiting(outcome) || (outcome?.kind === "passed" && outcome.teamAsked)
          : !isWaiting(outcome)))
    );
  };
  const mine = new Map(
    [...records.values()]
      .filter(({ account }) => account === result.account.id)
      .map((record) => [approvalKey(record.kind, record.item), record]),
  );
  for (const [kind, list] of [
    ["request", result.issues],
    ["review", result.pullRequests],
  ] as const) {
    for (const item of list.items) {
      const key = approvalKey(kind, item);
      listed.add(key);
      const record = mine.get(key);
      const outcome = record !== undefined && applies(record, true) ? record.outcome : null;
      if (record?.left === true && !isWaiting(outcome)) continue;
      rows.push({ key, kind, item, outcome });
    }
  }
  for (const [key, stored] of mine) {
    if (listed.has(key)) continue;
    const record = isTooOld(stored) ? stored : offThePerson(stored);
    if (!applies(record, false)) continue;
    const { kind, item, outcome, left } = record;
    if (left && !isWaiting(outcome)) continue;
    rows.push({ key, kind, item, outcome });
  }
  return rows.toSorted((a, b) => Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt));
}

export const approvalEffect = (work: PullRequestDetail): ApprovalEffect =>
  work.viewerPermissions?.approvalAdvisory === true
    ? "advisory"
    : work.autoMergeEnabled === true
      ? "auto-merge"
      : "merge";

/**
 * Why finished work is no longer what the person decided about, or null. GitHub itself refuses
 * only a verdict on an older version, so the rest is compared right before the write. Whoever is
 * asked through a team is not named, and a team the account may not read is missing altogether.
 */
export function workChange(
  form: ApprovalFormKind,
  login: string,
  seen: PullRequestDetail,
  now: PullRequestDetail,
): "not-asked" | "changed" | null {
  if (includesLogin(seen.reviewers, login) && !includesLogin(now.reviewers, login))
    return "not-asked";
  const same =
    now.state === "open" &&
    !now.isDraft &&
    (form === "hand"
      ? now.reviewers.every((reviewer) => includesLogin(seen.reviewers, reviewer.login))
      : now.headSha === seen.headSha) &&
    (form !== "approve" || approvalEffect(now) === approvalEffect(seen));
  return same ? null : "changed";
}

export const personName = (actor: PullRequestActor | null) =>
  actor?.name?.trim() || (actor?.login ?? "ghost");

export function matchesApproval({ item }: ApprovalRow, query: string): boolean {
  const text = normalizeSearchText(
    [item.title, item.author?.name, item.author?.login, item.repository, `#${item.number}`].join(
      " ",
    ),
  );
  return normalizeSearchText(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}
