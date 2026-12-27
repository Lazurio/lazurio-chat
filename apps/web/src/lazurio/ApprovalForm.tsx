import {
  hostReviewerQuery,
  reviewerCandidateView,
} from "@t3tools/client-runtime/pull-request-reviewers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ApprovalAccount } from "@t3tools/contracts/lazurioApprovals";
import type {
  PullRequestActor,
  PullRequestRef,
  PullRequestReviewerCandidate,
  PullRequestReviewerCandidateList,
} from "@t3tools/contracts/pullRequest";
import { T, useGT, Var } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import {
  ApprovalNote,
  PullRequestActorAvatar,
} from "~/components/pullRequest/pullRequestPresentation";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useDebouncedValue } from "~/state/queries";
import { type EnvironmentQueryView, useEnvironmentQuery } from "~/state/query";
import { personName, type ApprovalEffect, type ApprovalRow } from "./approvals.logic";
import { approvalColleaguesQuery } from "./approvalsState";
import { isApprovalsError, useApprovalsFailureText } from "./useApprovalDecisions";

export type ApprovalFormKind = "approve" | "changes" | "hand" | "author";

/** The colleague chosen in the form, with what taking it back will have to know. */
export interface ApprovalRecipient {
  readonly person: PullRequestActor;
  readonly own: boolean;
  readonly alreadyAsked: boolean;
  readonly teamAsked: boolean;
}

/** What the person has started on one item. The page keeps it while they look at another. */
export interface ApprovalDraft {
  readonly form: ApprovalFormKind | null;
  /** The version on screen when the form was opened, which the decision is about. */
  readonly headSha: string | null;
  readonly note: string;
  readonly to: ApprovalRecipient | null;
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

const sameLogin = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

type People = Pick<
  EnvironmentQueryView<PullRequestReviewerCandidateList>,
  "data" | "error" | "failure" | "isPending"
>;

function useColleagues(
  environmentId: EnvironmentId,
  row: ApprovalRow,
  reference: PullRequestRef | null,
  query: string | null,
): People {
  const search = query === null ? {} : { query };
  const reviewers = useEnvironmentQuery(
    reference === null
      ? null
      : query === null
        ? pullRequestEnvironment.reviewerCandidates({ environmentId, input: reference })
        : pullRequestEnvironment.reviewerSearch({ environmentId, input: { ...reference, query } }),
  );
  const assignees = useEnvironmentQuery(
    reference === null
      ? approvalColleaguesQuery({
          environmentId,
          input: { repository: row.item.repository, ...search },
        })
      : null,
  );
  if (reference !== null) return reviewers;
  const { data } = assignees;
  return {
    ...assignees,
    data: data && {
      truncated: data.truncated,
      candidates: data.people.map((person): PullRequestReviewerCandidate => ({
        ...person,
        id: person.login,
        kind: "user",
        isRequested: false,
      })),
    },
  };
}

function PeoplePicker({
  row,
  account,
  environmentId,
  reference,
  value,
  onChange,
  disabled,
}: {
  row: ApprovalRow;
  account: ApprovalAccount;
  environmentId: EnvironmentId;
  reference: PullRequestRef | null;
  value: ApprovalRecipient | null;
  onChange: (to: ApprovalRecipient) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  const loaded = useColleagues(environmentId, row, reference, null);
  const input = { loaded: loaded.data, searchable: true, query, debouncedQuery };
  const hostQuery = hostReviewerQuery(input);
  const found = useColleagues(environmentId, row, reference, hostQuery);
  const view = reviewerCandidateView({
    ...input,
    search: hostQuery === null ? { data: null, isPending: false, error: null } : found,
  });
  const people = view.candidates.filter(
    ({ kind, login }) =>
      kind === "user" &&
      !sameLogin(login, account.login) &&
      !sameLogin(login, row.item.author?.login ?? ""),
  );
  const isChosen = ({ login }: PullRequestActor) =>
    value !== null && sameLogin(login, value.person.login);
  // Whoever gets the item stays in sight, also when the search has moved on to somebody else.
  const shown: ReadonlyArray<PullRequestReviewerCandidate> =
    value === null || people.some(isChosen)
      ? people
      : [
          {
            ...value.person,
            id: value.person.login,
            kind: "user",
            isRequested: value.alreadyAsked,
          },
          ...people,
        ];
  const asked = loaded.data?.candidates.filter((candidate) => candidate.isRequested) ?? [];
  const pending = (loaded.isPending && loaded.data === null) || view.searchPending;
  const failed = loaded.data === null ? loaded : view.searchError === null ? null : found;
  const error =
    failed === null || failed.error === null
      ? null
      : isApprovalsError(failed.failure)
        ? failureText(failed.failure)
        : failed.error;
  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        data-approval-field
        aria-label={gt`Search colleagues`}
        placeholder={gt`Search colleagues`}
        value={query}
        disabled={disabled}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Enter belongs to the search here. It would send the form.
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      <div
        role="group"
        aria-label={gt`Colleagues`}
        aria-busy={pending}
        className="flex max-h-56 flex-col gap-0.5 overflow-y-auto overscroll-contain"
      >
        {shown.map((person) => {
          const selected = isChosen(person);
          const { login, name, avatarUrl } = person;
          return (
            <Button
              key={person.id}
              variant="ghost"
              aria-pressed={selected}
              disabled={disabled}
              className="h-auto min-h-10 w-full shrink-0 justify-start pointer-coarse:min-h-11"
              onClick={() =>
                onChange({
                  person: { login, name, avatarUrl },
                  own:
                    reference === null ||
                    asked.some(
                      (candidate) =>
                        candidate.kind === "user" && sameLogin(candidate.login, account.login),
                    ),
                  alreadyAsked: person.isRequested,
                  teamAsked: asked.some((candidate) => candidate.kind === "team"),
                })
              }
            >
              <PullRequestActorAvatar actor={person} className="size-6" />
              <span className="min-w-0 flex-1 truncate text-left">
                {personName(person)}
                {personName(person) === login ? null : (
                  <span className="font-normal text-muted-foreground"> {login}</span>
                )}
              </span>
              {selected ? <CheckIcon aria-hidden className="size-4 shrink-0" /> : null}
            </Button>
          );
        })}
        {people.length > 0 ? null : (
          <p role={error === null ? undefined : "alert"} className="px-2 py-1.5 text-sm">
            {error ?? (pending ? gt`Looking for colleagues` : gt`There is nobody like that here.`)}
          </p>
        )}
      </div>
      {view.truncation === null || people.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          <T>There are more people. Search by name.</T>
        </p>
      )}
    </div>
  );
}

/** One decision with everything the person should know before it is sent. */
export function ApprovalForm({
  kind,
  row,
  account,
  environmentId,
  reference,
  effect,
  draft,
  onDraft,
  onSubmit,
}: {
  kind: ApprovalFormKind;
  row: ApprovalRow;
  account: ApprovalAccount;
  environmentId: EnvironmentId;
  reference: PullRequestRef | null;
  effect: ApprovalEffect;
  draft: ApprovalDraft;
  onDraft: (change: Partial<ApprovalDraft>) => void;
  onSubmit: () => void;
}) {
  const gt = useGT();
  const headingId = useId();
  const hintId = useId();
  const form = useRef<HTMLFormElement>(null);
  const { note, sending, to } = draft;
  const say = {
    approve: {
      title: gt`Approve this version?`,
      field: null,
      send: gt({ context: "verb, approve finished work" })`Approve`,
    },
    changes: {
      title: gt`What needs to change?`,
      field: gt({ context: "a text field for what to change" })`Note`,
      send: gt`Send back for changes`,
    },
    author: {
      title: gt`Why are you returning the request?`,
      field: gt({ context: "a text field for why a request goes back" })`Reason`,
      send: gt`Return to author`,
    },
    hand: {
      title: gt`Who should take it over?`,
      field: gt`Message (optional)`,
      send: gt({ context: "verb, pass a task to a colleague" })`Hand over`,
    },
  }[kind];
  const ready = kind === "approve" ? true : kind === "hand" ? to !== null : note.trim().length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the DOM focus into the form that was just opened
  useEffect(() => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    // On a phone the first field would open the keyboard over the form.
    const field = touch ? null : form.current?.querySelector<HTMLElement>("[data-approval-field]");
    const start = field ?? form.current?.querySelector<HTMLElement>("h3");
    start?.focus();
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <form
      ref={form}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-border py-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !sending) onSubmit();
      }}
    >
      <h3
        id={headingId}
        tabIndex={-1}
        // Where the focus waits while the buttons are off for sending.
        data-workspace-focus-default
        className="text-base font-semibold outline-none"
      >
        {say.title}
      </h3>
      {kind === "approve" ? (
        <p className="text-sm text-muted-foreground">
          <T>Your approval is recorded on GitHub. It cannot be taken back from here.</T>{" "}
          {effect === "advisory" ? (
            <ApprovalNote />
          ) : effect === "auto-merge" ? (
            <T>Auto-merge is on, so the work may be merged right away.</T>
          ) : (
            <T>This does not merge the work yet.</T>
          )}
        </p>
      ) : null}
      {kind === "hand" ? (
        <PeoplePicker
          row={row}
          account={account}
          environmentId={environmentId}
          reference={reference}
          value={to}
          onChange={(next) => onDraft({ to: next })}
          disabled={sending}
        />
      ) : null}
      {say.field === null ? null : (
        <div className="flex flex-col gap-1.5">
          <Textarea
            {...(kind === "hand" ? {} : { "data-approval-field": true })}
            rows={kind === "hand" ? 2 : 3}
            maxLength={60_000}
            aria-label={say.field}
            aria-describedby={hintId}
            placeholder={say.field}
            value={note}
            disabled={sending}
            onChange={(event) => onDraft({ note: event.currentTarget.value })}
          />
          <p id={hintId} className="text-xs text-muted-foreground">
            <T>
              Everyone who can see <Var>{row.item.repository}</Var> will see the text.
            </T>
            {kind === "changes" ? (
              <>
                {" "}
                <T>It cannot be taken back from here.</T>
              </>
            ) : null}
          </p>
        </div>
      )}
      {draft.problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
          {draft.problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          size="lg"
          variant="outline"
          className="flex-1"
          disabled={sending}
          onClick={() => onDraft({ form: null, problem: null })}
        >
          {gt({ context: "close a form without sending it" })`Cancel`}
        </Button>
        <Button size="lg" type="submit" className="flex-1" disabled={!ready || sending}>
          {say.send}
        </Button>
      </div>
    </form>
  );
}
