import { resolvePullRequestDetailChecks } from "@t3tools/client-runtime/pull-request-checks";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ApprovalAccount } from "@t3tools/contracts/lazurioApprovals";
import type {
  PullRequestActor,
  PullRequestDetail,
  PullRequestRef,
} from "@t3tools/contracts/pullRequest";
import { sameLogin } from "@t3tools/shared/lazurioApprovals";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { PullRequestCommentBody } from "~/components/pullRequest/PullRequestCommentBody";
import {
  PullRequestMarkdown,
  PullRequestMarkdownContext,
} from "~/components/pullRequest/PullRequestMarkdown";
import {
  ApprovalNote,
  pullRequestChecksState,
  pullRequestChecksStatePresentation,
} from "~/components/pullRequest/pullRequestPresentation";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useProjects } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { type EnvironmentQueryView, useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import styles from "./approvals.module.css";
import { ApprovalAvatar } from "./ApprovalAvatar";
import { ApprovalForm } from "./ApprovalForm";
import {
  approvalEffect,
  askedThrough,
  includesLogin,
  isReady,
  isTeam,
  personName,
  versionOf,
  type ApprovalDraft,
  type ApprovalFormKind,
  type ApprovalRow,
} from "./approvals.logic";
import { approvalRequestQuery, readApprovalsAgain, recordApproval } from "./approvalsState";
import { useApprovalTime } from "./approvalTime";
import {
  isApprovalsError,
  useApprovalDecisions,
  useApprovalsFailureText,
} from "./useApprovalDecisions";

interface DetailProps {
  readonly row: ApprovalRow;
  readonly account: ApprovalAccount;
  readonly environmentId: EnvironmentId;
  readonly draft: ApprovalDraft;
  readonly onDraft: (change: Partial<ApprovalDraft>) => void;
}

interface ShownComment {
  readonly id: string;
  readonly author: PullRequestActor | null;
  readonly body: string;
  readonly createdAt: string;
}

function Disclosure({
  label,
  onOpen,
  children,
}: {
  label: ReactNode;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <Collapsible {...(onOpen ? { onOpenChange: (open: boolean) => open && onOpen() } : {})}>
      <CollapsibleTrigger className="group/disclosure flex min-h-8 items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 transition-transform group-data-panel-open/disclosure:rotate-90 motion-reduce:transition-none"
        />
        {label}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-4 pt-2 pb-1">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function Comments({
  comments,
  truncated,
  url,
  cwd,
  environmentId,
}: {
  comments: ReadonlyArray<ShownComment>;
  truncated: boolean;
  url: string;
  cwd: string;
  environmentId: EnvironmentId;
}) {
  const time = useApprovalTime();
  return (
    <>
      {truncated ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center text-sm text-info-foreground underline underline-offset-2 pointer-coarse:min-h-11"
        >
          <T>Older comments are on GitHub</T>
        </a>
      ) : null}
      {comments.map((comment) => (
        <article key={comment.id} className="flex min-w-0 flex-col gap-1.5">
          <h4 className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <ApprovalAvatar actor={comment.author} small />
            <span className="truncate font-medium text-foreground">
              {personName(comment.author)}
            </span>
            <span className="shrink-0">{time(comment.createdAt)}</span>
          </h4>
          <PullRequestCommentBody
            expandedKey={`approvals:${comment.id}`}
            text={comment.body}
            cwd={cwd}
            environmentId={environmentId}
          />
        </article>
      ))}
    </>
  );
}

function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        styles.card,
        "flex flex-wrap items-center justify-between gap-3 border border-warning/30 bg-warning-surface px-4 py-3.5 text-sm",
      )}
    >
      <span className="min-w-0 wrap-anywhere">{children}</span>
      {action}
    </div>
  );
}

function ReadFailure({
  query,
  url,
}: {
  query: Pick<EnvironmentQueryView<unknown>, "error" | "failure" | "isPending" | "refresh">;
  url: string;
}) {
  const failureText = useApprovalsFailureText();
  return (
    <Notice
      action={
        <span className="flex flex-wrap gap-2">
          <Button
            size="sm-touch"
            variant="outline"
            onClick={query.refresh}
            disabled={query.isPending}
          >
            <T>Retry</T>
          </Button>
          <Button
            size="sm-touch"
            variant="outline"
            render={<a href={url} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Open on GitHub</T>
          </Button>
        </span>
      }
    >
      {isApprovalsError(query.failure) ? failureText(query.failure) : query.error}
    </Notice>
  );
}

/** What the person wrote, where it can only be read and copied. */
function Written({ text }: { text: string | null }) {
  return text === null || text.trim() === "" ? null : (
    <blockquote
      dir={textDirection(text)}
      className="border-l-2 border-border pl-3 text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere"
    >
      {text}
    </blockquote>
  );
}

/** What was decided, and the way back where there is one. */
function Outcome({
  row,
  draft,
  canTakeBack,
  onTakeBack,
}: {
  row: ApprovalRow;
  draft: ApprovalDraft;
  canTakeBack: boolean;
  onTakeBack: () => void;
}) {
  const gt = useGT();
  const keptId = useId();
  const { outcome } = row;
  if (outcome === null) return null;
  // Whoever had it only through a team, and handed it to somebody who had it too, changed nothing.
  const passed =
    canTakeBack && outcome.kind === "passed" && (outcome.added || !isTeam(outcome.from))
      ? outcome
      : null;
  const [title, text, note] = ((): readonly [string, ReactNode, string | null] => {
    switch (outcome.kind) {
      case "approved":
        return [
          gt({ context: "the person approved finished work" })`Approved`,
          outcome.effect === "advisory" ? (
            <ApprovalNote key="note" />
          ) : outcome.effect === "auto-merge" ? (
            gt`Auto-merge is on, so the work may be merged right away.`
          ) : (
            gt`It is waiting to be merged.`
          ),
          null,
        ];
      case "returned":
        return [gt`Sent back for changes`, null, outcome.note];
      case "passed":
        return [
          gt`Handed over to ${{ name: personName(outcome.to) }}`,
          outcome.teamAsked ? gt`The request for a team stays, so it may stay in your list.` : null,
          outcome.message,
        ];
      case "finished":
        return [
          gt({ context: "the person closed a request as done" })`Done`,
          gt`The request is closed.`,
          outcome.message,
        ];
    }
  })();
  return (
    <div
      tabIndex={-1}
      data-approval-focus
      data-workspace-focus-default
      className={cn(
        styles.card,
        "flex flex-col gap-3 bg-muted px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-ring",
      )}
    >
      <div className="flex items-start gap-3">
        <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium wrap-anywhere">{title}</p>
          {text === null ? null : <p className="text-sm text-muted-foreground">{text}</p>}
        </div>
      </div>
      <Written text={note} />
      {draft.problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
          {draft.problem}
        </p>
      )}
      {passed === null && !(canTakeBack && outcome.kind === "finished") ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button
            size="sm-touch"
            variant="outline"
            aria-describedby={passed === null || passed.added ? undefined : keptId}
            onClick={onTakeBack}
            disabled={draft.sending}
          >
            <T>Take back</T>
          </Button>
          {passed === null || passed.added ? null : (
            <span id={keptId} className="text-xs text-muted-foreground wrap-anywhere">
              {gt`If you take it back, ${{ name: personName(passed.to) }} keeps it too.`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** The parts every item shows the same way: who asks, what about, the outcome and the decision. */
function DetailBody({
  row,
  account,
  environmentId,
  draft,
  onDraft,
  body,
  cwd,
  reference,
  work = null,
  holders,
  outdated,
  allowed,
  blocked,
  onWritten,
  children,
}: DetailProps & {
  /** Null while it is being read. */
  body: string | null;
  cwd: string;
  reference: PullRequestRef | null;
  /** The version of finished work on screen, or null for a request. */
  work?: PullRequestDetail | null;
  /** Everyone GitHub had the item with when it was last read. */
  holders: ReadonlyArray<PullRequestActor>;
  /** That was before the person decided or took it back. */
  outdated: boolean;
  allowed: ReadonlyArray<ApprovalFormKind>;
  /** Shown in place of the decision when none can be made. */
  blocked: ReactNode;
  onWritten: () => void;
  children?: ReactNode;
}) {
  const gt = useGT();
  const time = useApprovalTime();
  const decisions = useApprovalDecisions({
    row,
    draft,
    environmentId,
    account,
    reference,
    work,
    holders,
  });
  const { item, kind, outcome } = row;
  const region = useRef<HTMLDivElement>(null);
  const open = outcome === null;
  const form = open && draft.form !== null && allowed.includes(draft.form) ? draft.form : null;
  const to = outcome?.kind === "passed" ? outcome.to : null;
  const others =
    !outdated && (open ? allowed.length > 0 : to !== null)
      ? holders.filter(
          ({ login }) => ![account, to].some((one) => sameLogin(login, one?.login ?? "")),
        )
      : [];

  // Only the reason is left of a decision that cannot be made any more. A newer version of the work
  // says so itself below, and leaves `blocked` empty.
  const leftover = open && form === null && blocked !== null ? draft.problem : null;

  // What had the focus went away with the step before, such as the button that sent the decision.
  const step = `${outcome?.kind} ${form}`;
  const shownStep = useRef(step);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the DOM focus once the next step is on screen, before T3 Code looks for another place for it
  useLayoutEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (document.activeElement === null || document.activeElement === document.body) {
      region.current?.querySelector<HTMLElement>("[data-approval-focus]")?.focus();
    }
  }, [step]);

  const write = async (send: () => Promise<Partial<ApprovalDraft>>) => {
    onDraft({ sending: true, problem: null });
    onDraft({ sending: false, ...(await send()) });
    onWritten();
    readApprovalsAgain(environmentId);
  };
  const markdown = {
    extensions: {
      mediaPage: { provider: "github" as const, url: item.url },
    },
    lineBreaks: false,
    threadRef: null,
    repository: item.repository,
    projectId: reference?.projectId,
  };
  const submit = () => {
    const note = draft.note.trim();
    switch (form) {
      case "approve":
      case "changes":
        void write(() => decisions.decide(form, note));
        return;
      case "done":
        void write(() => decisions.finish(note === "" ? null : note));
        return;
      case "author":
      case "hand": {
        const to = form === "author" ? item.author : draft.to;
        if (to !== null) void write(() => decisions.passOn(to, note === "" ? null : note));
        return;
      }
      case null:
    }
  };
  const start = (next: ApprovalFormKind) => () =>
    onDraft({ form: next, version: work && versionOf(work), sent: null, problem: null });
  const primary = allowed[0];
  return (
    <PullRequestMarkdownContext value={markdown}>
      <div ref={region} className="flex flex-1 flex-col gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <ApprovalAvatar actor={item.author} />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{personName(item.author)}</span>
            <span className="truncate text-xs text-muted-foreground">
              {kind === "request" ? gt`A request for you` : gt`A check is asked of you`}
              {" · "}
              {time(item.createdAt)}
            </span>
            {others.length === 0 ? null : (
              <span className="text-xs text-muted-foreground wrap-anywhere">
                {gt`Also with ${{ names: others.map(personName).join(", ") }}`}
              </span>
            )}
          </div>
        </div>
        <h2 className="text-xl font-bold wrap-anywhere" dir={textDirection(item.title)}>
          {item.title}
        </h2>
        {/* Always here, so a screen reader hears what is put into it. */}
        <div role="status" className="empty:hidden">
          <Outcome
            row={row}
            draft={draft}
            canTakeBack={allowed.includes(outcome?.kind === "finished" ? "done" : "hand")}
            onTakeBack={() => {
              if (outcome?.kind === "passed") void write(() => decisions.takeBack(outcome));
              if (outcome?.kind === "finished") void write(decisions.reopen);
            }}
          />
        </div>
        {leftover === null ? null : <Notice>{leftover}</Notice>}
        {body === null ? null : body.trim() === "" ? (
          <p className="text-sm text-muted-foreground">
            <T>There is no description.</T>
          </p>
        ) : (
          <PullRequestMarkdown text={body} cwd={cwd} environmentId={environmentId} />
        )}
        {children}
        {!open || body === null ? null : form !== null ? (
          <ApprovalForm
            // A form opened for something else starts from its own first field.
            key={form}
            kind={form}
            row={row}
            account={account}
            environmentId={environmentId}
            reference={reference}
            effect={work === null ? "merge" : approvalEffect(work)}
            draft={draft}
            onDraft={onDraft}
            onSubmit={submit}
          />
        ) : allowed.length === 0 ? (
          blocked === null ? null : (
            <div className="flex flex-col gap-3 pt-4 text-sm text-muted-foreground">
              <p>{blocked}</p>
              <Written text={draft.note} />
            </div>
          )
        ) : (
          <>
            {/* Of a form that cannot be sent any more. */}
            {draft.form === null ? null : <Written text={draft.note} />}
            <div
              data-approval-decision
              className="sticky bottom-0 mt-auto flex flex-col gap-2 bg-background py-4"
            >
              {primary === "approve" || primary === "done" ? (
                <Button
                  data-approval-focus
                  size="touch"
                  className="w-full"
                  onClick={start(primary)}
                >
                  <CheckIcon aria-hidden />
                  {primary === "done"
                    ? gt({ context: "verb, close a request that is done" })`Done`
                    : gt({ context: "verb, approve finished work" })`Approve`}
                </Button>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["hand", gt({ context: "verb, pass a task to a colleague" })`Hand over`],
                    ["changes", gt`Send back for changes`],
                    ["author", gt`Return to author`],
                  ] as const
                ).map(([next, label]) =>
                  allowed.includes(next) ? (
                    <Button
                      key={next}
                      size="touch"
                      variant="outline"
                      className="flex-1"
                      data-approval-focus={next === primary ? "" : undefined}
                      onClick={start(next)}
                    >
                      {label}
                    </Button>
                  ) : null,
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </PullRequestMarkdownContext>
  );
}

function Facts({ facts }: { facts: ReadonlyArray<readonly [label: string, value: ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function GitHubLink({ url }: { url: string }) {
  return (
    <Button
      size="sm-touch"
      variant="outline"
      render={<a href={url} target="_blank" rel="noopener noreferrer" />}
    >
      <ExternalLinkIcon aria-hidden />
      <T>Open on GitHub</T>
    </Button>
  );
}

function DetailGhost({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2">
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}

/** What was read before the person decided or took it back does not know about it. */
const isOutdated = ({ decidedAt }: ApprovalRow, readAt: number) =>
  decidedAt !== null && readAt < decidedAt;

/** An attempt may have moved the item already. Where it was to go, the person can still finish it. */
const isSentTo = ({ form, sent }: ApprovalDraft, holders: ReadonlyArray<PullRequestActor>) =>
  form !== null && sent !== null && sent.to !== null && includesLogin(holders, sent.to);

/** Any project does: it only lends its folder and its connection to GitHub. */
const useAnyProject = (environmentId: EnvironmentId) =>
  useProjects().find((project) => project.environmentId === environmentId) ?? null;

function RequestDetail(props: DetailProps) {
  const { row, account, environmentId, draft } = props;
  const gt = useGT();
  const { item, outcome } = row;
  const cwd = useAnyProject(environmentId)?.workspaceRoot ?? "";
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const query = useEnvironmentQuery(
    approvalRequestQuery({
      environmentId,
      input: { repository: item.repository, number: item.number },
    }),
  );
  const { data } = query;
  const outdated = isOutdated(row, query.dataUpdatedAt);
  const holders = data?.assignees ?? [];
  const finished = outcome?.kind === "finished";
  const mine =
    data === null ||
    outdated ||
    finished ||
    (data.open
      ? outcome !== null || includesLogin(holders, account.login) || isSentTo(draft, holders)
      : // An attempt may have closed it already. The person can still finish that.
        draft.form === "done" && draft.sent !== null);
  const allowed: ApprovalFormKind[] = [];
  if (data !== null && mine && canWrite) {
    if (data.canFinish === true) allowed.push("done");
    if (data.canReassign && !finished) allowed.push("hand");
    if (data.canReturnToAuthor && !finished) allowed.push("author");
  }
  return (
    <DetailBody
      {...props}
      body={data?.body ?? null}
      cwd={cwd}
      reference={null}
      holders={holders}
      outdated={outdated}
      allowed={allowed}
      blocked={
        !mine ? (
          <T>This request is closed or somebody else has it now.</T>
        ) : canWrite ? (
          <T>Your GitHub account may not hand this request over. You can answer it on GitHub.</T>
        ) : (
          <T>This sign-in may read approvals but not decide them.</T>
        )
      }
      onWritten={query.refresh}
    >
      {query.error === null ? null : <ReadFailure query={query} url={item.url} />}
      {data === null ? (
        query.error === null ? (
          <DetailGhost label={gt`Reading the request`} />
        ) : null
      ) : (
        <div className="flex flex-col">
          {data.commentCount === 0 ? null : (
            <Disclosure label={gt`Comments · ${{ count: data.commentCount }}`}>
              <Comments
                comments={data.comments}
                truncated={data.comments.length < data.commentCount}
                url={item.url}
                cwd={cwd}
                environmentId={environmentId}
              />
            </Disclosure>
          )}
          <Disclosure label={gt`Details`}>
            <Facts
              facts={[
                [gt`Repository`, item.repository],
                [
                  gt({ context: "the number of an issue or pull request" })`Number`,
                  `#${item.number}`,
                ],
              ]}
            />
            <div className="flex flex-wrap gap-2">
              <GitHubLink url={item.url} />
            </div>
          </Disclosure>
        </div>
      )}
    </DetailBody>
  );
}

function ReviewDetail(props: DetailProps & { reference: PullRequestRef }) {
  const { row, account, environmentId, draft, reference, onDraft } = props;
  const gt = useGT();
  const { item, outcome } = row;
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const query = useEnvironmentQuery(
    pullRequestEnvironment.detail({ environmentId, input: { ...reference, allowStale: false } }),
  );
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, { reportFailure: false });
  /** Reads GitHub itself. The server otherwise answers from what it read up to a minute ago. */
  const readAgain = async () => {
    await invalidate({ environmentId, input: { reference } });
    query.refresh();
  };
  // The query itself repeats once a minute, but not when the person comes back to the item.
  useLiveRefresh(query.refresh, { key: `approval:${environmentId}:${row.key}` });
  // The decision is about the version on screen. Reads in the background may bring another one,
  // which waits here until the person asks for it. Whoever has handed the work over decides nothing.
  const latest = query.data;
  // T3 Code first offers the copy it stored on this device, which may be an old version.
  const [shown, setShown] = useState<PullRequestDetail | null>(query.isPending ? null : latest);
  /** When the new version was asked for. Only a later read may take its place on screen. */
  const [askedAt, setAskedAt] = useState<number | null>(null);
  if (askedAt !== null && latest !== null && !query.isPending && query.dataUpdatedAt >= askedAt) {
    setShown(latest);
    setAskedAt(null);
  } else if (
    latest !== null &&
    latest !== shown &&
    (shown === null
      ? !query.isPending
      : versionOf(latest) === versionOf(shown) || outcome?.kind === "passed")
  ) {
    setShown(latest);
  }
  // So may the time the person spent on another item, after a decision or with its form left open.
  const decided = outcome !== null && "version" in outcome ? outcome.version : null;
  const about = decided ?? (draft.form === null ? null : draft.version);
  const newer =
    latest !== null &&
    shown !== null &&
    (versionOf(latest) !== versionOf(shown) || (about ?? versionOf(shown)) !== versionOf(shown));
  const checksQuery = useEnvironmentQuery(
    shown === null ? null : pullRequestEnvironment.checks({ environmentId, input: reference }),
  );
  const [commentsOpened, setCommentsOpened] = useState(false);
  const activityQuery = useEnvironmentQuery(
    commentsOpened ? pullRequestEnvironment.activity({ environmentId, input: reference }) : null,
  );
  const checks = newer
    ? shown.checks
    : (resolvePullRequestDetailChecks(
        shown,
        checksQuery.data,
        checksQuery.dataUpdatedAt >= query.dataUpdatedAt,
      )?.checks ?? []);
  const checksState = pullRequestChecksState(checks);
  const checksLook = checksState === null ? null : pullRequestChecksStatePresentation(checksState);
  const otherAccount = shown?.viewer !== undefined && !sameLogin(shown.viewer, account.login);
  const outdated = isOutdated(row, query.dataUpdatedAt);
  const holders = shown?.reviewers ?? [];
  const mine =
    outcome !== null ||
    outdated ||
    askedThrough(holders, account.login) !== undefined ||
    isSentTo(draft, holders);
  const permissions = shown?.viewerPermissions;
  const allowed: ApprovalFormKind[] = [];
  if (permissions && isReady(shown) && !newer && canWrite && !otherAccount) {
    const hasVersion = shown.headSha !== undefined;
    if (hasVersion && permissions.verdicts.includes("approve")) allowed.push("approve");
    if (permissions.requestReviewers && mine) allowed.push("hand");
    if (hasVersion && permissions.verdicts.includes("request-changes")) allowed.push("changes");
  }
  const comments = activityQuery.data?.comments.filter(({ body }) => body.trim() !== "");
  return (
    <DetailBody
      {...props}
      body={shown?.body ?? null}
      cwd={shown?.workspaceRoot ?? ""}
      work={shown}
      holders={holders}
      outdated={outdated}
      allowed={allowed}
      blocked={
        newer ? null : otherAccount ? (
          <T>
            This environment is now signed in to GitHub with another account. Refresh the list and
            decide again.
          </T>
        ) : shown?.state !== "open" ? (
          <T>This work is already closed or merged.</T>
        ) : shown.isDraft ? (
          <T>The author has taken this work back to finish it.</T>
        ) : canWrite ? (
          <T>Your GitHub account may not decide about this work.</T>
        ) : (
          <T>This sign-in may read approvals but not decide them.</T>
        )
      }
      onWritten={() => void readAgain()}
    >
      {query.error === null ? null : <ReadFailure query={query} url={item.url} />}
      {shown === null ? (
        query.error === null ? (
          <DetailGhost label={gt`Reading the work`} />
        ) : null
      ) : (
        <>
          {checksLook === null || checksState === null ? null : (
            <p className="flex items-center gap-2 text-sm">
              <checksLook.Icon
                aria-hidden
                className={cn("size-4 shrink-0", checksLook.toneClassName)}
              />
              {checksState === "passing"
                ? gt`The automatic checks passed.`
                : checksState === "failing"
                  ? gt`Some automatic checks did not pass.`
                  : gt`The automatic checks are still running.`}
            </p>
          )}
          <div className="flex flex-col">
            <Disclosure
              label={
                comments === undefined ? gt`Comments` : gt`Comments · ${{ count: comments.length }}`
              }
              onOpen={() => setCommentsOpened(true)}
            >
              {activityQuery.error === null ? null : (
                <ReadFailure query={activityQuery} url={item.url} />
              )}
              {comments === undefined ? (
                activityQuery.error === null ? (
                  <DetailGhost label={gt`Reading the comments`} />
                ) : null
              ) : comments.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <T>There are no comments.</T>
                </p>
              ) : (
                <Comments
                  comments={comments}
                  truncated={activityQuery.data?.commentsTruncated === true}
                  url={item.url}
                  cwd={shown.workspaceRoot}
                  environmentId={environmentId}
                />
              )}
            </Disclosure>
            <Disclosure label={gt`Details`}>
              <Facts
                facts={[
                  [gt`Repository`, item.repository],
                  [
                    gt({ context: "the number of an issue or pull request" })`Number`,
                    `#${item.number}`,
                  ],
                  [
                    gt({ context: "a Git branch" })`Branch`,
                    `${shown.headBranch} → ${shown.baseBranch}`,
                  ],
                  [gt`Changed files`, shown.changedFiles],
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm-touch"
                  variant="outline"
                  render={
                    <Link
                      to="/pull-requests"
                      search={{
                        involvement: "all",
                        state: "all",
                        repository: item.repository,
                        number: item.number,
                        selectedHost: reference.host,
                        selectedProjectId: reference.projectId,
                        selectedEnvironmentId: environmentId,
                      }}
                    />
                  }
                >
                  <T>Open everything about it</T>
                </Button>
                <GitHubLink url={item.url} />
              </div>
            </Disclosure>
          </div>
          {newer ? (
            <Notice
              action={
                <Button
                  size="sm-touch"
                  disabled={askedAt !== null}
                  onClick={() => {
                    // A verdict belongs to its version, made or only opened. A written note stays.
                    onDraft({
                      problem: null,
                      version: versionOf(latest),
                      ...(draft.form === "hand" ? {} : { sent: null }),
                      ...(draft.form === "approve" ? { form: null } : {}),
                    });
                    if (decided !== null)
                      recordApproval({ account: account.id, kind: row.kind, item, outcome: null });
                    setAskedAt(Date.now());
                    void readAgain();
                  }}
                >
                  <T>Load the new version</T>
                </Button>
              }
            >
              <T>There is a new version meanwhile. Load it and decide again.</T>
            </Notice>
          ) : mine || allowed.length === 0 ? null : (
            <Notice>
              <T>GitHub no longer asks you for this check. You can still decide about it.</T>
            </Notice>
          )}
        </>
      )}
    </DetailBody>
  );
}

/** The open item with the way back to the list where it took its place. */
export function DetailFrame({
  onBack,
  children,
}: {
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(styles.detail, "flex min-h-full flex-col gap-4 pt-5.5 pb-3.5 wrap-anywhere")}
    >
      <Button
        size="sm-touch"
        variant="ghost-muted"
        className="-ml-2 self-start @3xl/approvals:hidden"
        onClick={onBack}
      >
        <ArrowLeftIcon aria-hidden />
        <T>Back to the list</T>
      </Button>
      {children}
    </div>
  );
}

export function ApprovalDetail(props: DetailProps) {
  const { row, account, environmentId } = props;
  const project = useAnyProject(environmentId);
  return (
    <>
      {row.kind === "request" ? (
        <RequestDetail {...props} />
      ) : project === null ? (
        <Notice action={<GitHubLink url={row.item.url} />}>
          <T>
            To show this work here, open <Var>{row.item.repository}</Var> or any other project
            first.
          </T>
        </Notice>
      ) : (
        <ReviewDetail
          {...props}
          reference={{
            projectId: project.id,
            host: "github.com",
            repository: row.item.repository,
            number: row.item.number,
            expectedAccountId: account.id,
          }}
        />
      )}
    </>
  );
}
