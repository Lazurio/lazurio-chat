import type { ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, ExternalLinkIcon, ListChecksIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import {
  PULL_REQUEST_PAGE_ROW_CLASS,
  PULL_REQUEST_ROW_CLASS,
  PullRequestRowLines,
} from "~/components/pullRequest/PullRequestListRow";
import { PullRequestActorAvatar } from "~/components/pullRequest/pullRequestPresentation";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Separator } from "~/components/ui/separator";
import { SidebarInset } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { ApprovalDetail } from "./ApprovalDetail";
import { EMPTY_DRAFT, type ApprovalDraft } from "./ApprovalForm";
import {
  approvalRows,
  inFilter,
  isUnsent,
  isWaiting,
  matchesApproval,
  personName,
  type ApprovalFilter,
  type ApprovalOutcome,
  type ApprovalRow,
} from "./approvals.logic";
import { leaveApprovals, useApprovalRecords, useApprovals } from "./approvalsState";
import { useApprovalTime } from "./approvalTime";
import { isApprovalsError, useApprovalsFailureText } from "./useApprovalDecisions";

function OutcomeTag({ outcome }: { outcome: ApprovalOutcome }) {
  const gt = useGT();
  if (isUnsent(outcome))
    return (
      <Badge variant="warning" size="sm">
        <T>Message not added</T>
      </Badge>
    );
  const label = (() => {
    switch (outcome.kind) {
      case "approved":
        return gt({ context: "the person approved finished work" })`Approved`;
      case "returned":
        return gt`Sent back for changes`;
      case "passed":
        return gt`${{ name: personName(outcome.to) }} has it now`;
      case "taken-back":
        return null;
    }
  })();
  if (label === null) return null;
  return (
    <Badge variant="secondary" size="sm">
      <CheckIcon aria-hidden />
      {label}
    </Badge>
  );
}

function Row({
  row,
  filter,
  selected,
}: {
  row: ApprovalRow;
  filter: ApprovalFilter | undefined;
  selected: boolean;
}) {
  const gt = useGT();
  const time = useApprovalTime();
  const { item, kind, outcome } = row;
  return (
    <Link
      to="/approvals"
      search={{ filter, item: row.key }}
      aria-current={selected ? "true" : undefined}
      data-approval-row={row.key}
      className={cn(
        PULL_REQUEST_ROW_CLASS,
        PULL_REQUEST_PAGE_ROW_CLASS,
        "gap-3 hover:bg-accent/60",
        selected && "bg-accent",
      )}
    >
      <PullRequestActorAvatar actor={item.author} className="size-8 text-xs" />
      <PullRequestRowLines
        number={null}
        title={item.title}
        meta={
          <span className="truncate">
            {kind === "request"
              ? gt({ context: "one item in a list" })`Request`
              : gt({ context: "finished work that waits for a check" })`To check`}
            {" · "}
            {personName(item.author)}
            {" · "}
            {time(item.createdAt)}
          </span>
        }
        metaStatus={
          outcome === null || isWaiting(outcome) ? null : <OutcomeTag outcome={outcome} />
        }
        layout="page"
      />
    </Link>
  );
}

function MoreOnGitHub({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
      <span>{children}</span>
      <Button
        size="xs"
        variant="outline"
        render={<a href={url} target="_blank" rel="noopener noreferrer" />}
      >
        <ExternalLinkIcon aria-hidden />
        <T>Show all on GitHub</T>
      </Button>
    </div>
  );
}

function AllDone() {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <ListChecksIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>You are all done</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>Nothing is waiting for you right now.</T>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function ApprovalList({
  data,
  upToDate,
  rows,
  filter,
  selectedKey,
}: {
  data: ApprovalsResult;
  /** False when the last read failed, so an empty list does not prove that nothing waits. */
  upToDate: boolean;
  rows: ReadonlyArray<ApprovalRow>;
  filter: ApprovalFilter | undefined;
  selectedKey: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const area = useRef<HTMLDivElement>(null);
  const filtered = rows.filter(({ kind }) => inFilter(kind, filter));
  const found =
    query.trim() === "" ? filtered : filtered.filter((row) => matchesApproval(row, query));
  const moreRequests = data.issues.hasMore && inFilter("request", filter);
  const moreReviews = data.pullRequests.hasMore && inFilter("review", filter);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = event.target;
    if (!(from instanceof HTMLElement)) return;
    const stops = [
      ...(area.current?.querySelectorAll<HTMLElement>("[type=search], [data-approval-row]") ?? []),
    ];
    const next = stops[stops.indexOf(from) + (event.key === "ArrowDown" ? 1 : -1)];
    if (!stops.includes(from) || next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div ref={area} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="min-w-48 flex-1"
          aria-label={gt`Search requests and colleagues`}
          placeholder={gt`Search requests and colleagues`}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <ToggleGroup
          aria-label={gt`Show`}
          value={[filter ?? "all"]}
          onValueChange={([next]) => {
            if (next === undefined) return;
            const wanted = next === "requests" || next === "reviews" ? next : undefined;
            const open = rows.find(({ key }) => key === selectedKey);
            void navigate({
              to: "/approvals",
              search: {
                filter: wanted,
                item: open !== undefined && inFilter(open.kind, wanted) ? open.key : undefined,
              },
            });
          }}
        >
          <Toggle value="all">{gt({ context: "filter that shows every approval" })`All`}</Toggle>
          <Toggle value="requests">{gt({ context: "filter of approvals" })`Requests`}</Toggle>
          <Toggle value="reviews">
            {gt({ context: "finished work that waits for a check" })`To check`}
          </Toggle>
        </ToggleGroup>
      </div>
      {found.length > 0 ? (
        <ul className="flex flex-col">
          {found.map((row, index) => (
            <Fragment key={row.key}>
              {index > 0 ? <Separator render={<li aria-hidden />} /> : null}
              <li className="flex">
                <Row row={row} filter={filter} selected={row.key === selectedKey} />
              </li>
            </Fragment>
          ))}
        </ul>
      ) : filtered.length > 0 ? (
        <p role="status" className="px-3 text-sm text-muted-foreground">
          <T>No match. Try another title or name.</T>
        </p>
      ) : !upToDate || moreRequests || moreReviews ? null : rows.length > 0 ||
        data.issues.hasMore ||
        data.pullRequests.hasMore ? (
        <p className="px-3 text-sm text-muted-foreground">
          <T>Nothing is waiting in this selection.</T>
        </p>
      ) : (
        <AllDone />
      )}
      {moreRequests ? (
        <MoreOnGitHub url={data.issues.url}>
          <T>More requests are waiting on GitHub than this list shows.</T>
        </MoreOnGitHub>
      ) : null}
      {moreReviews ? (
        <MoreOnGitHub url={data.pullRequests.url}>
          <T>More work to check is waiting on GitHub than this list shows.</T>
        </MoreOnGitHub>
      ) : null}
    </div>
  );
}

function ScrollArea({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("topbar-scroll-fade min-h-0 min-w-0 flex-1 overflow-y-auto", className)}>
      {children}
    </div>
  );
}

function Content({ environmentId, query }: ReturnType<typeof useApprovals>) {
  const gt = useGT();
  const failureText = useApprovalsFailureText();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/approvals" });
  const records = useApprovalRecords();
  const [drafts, setDrafts] = useState<Readonly<Record<string, ApprovalDraft>>>({});
  const [remembered, setRemembered] = useState<(ApprovalRow & { account: string }) | null>(null);
  const panes = useRef<HTMLDivElement>(null);
  const { data, failure, isPending, refresh } = query;
  const error = isApprovalsError(failure) ? failureText(failure) : query.error;
  const rows = data === null ? [] : approvalRows(data, query.dataUpdatedAt, records);
  // The server may sign in to GitHub as somebody else, who must not see what this person wrote.
  const accountId = data?.account.id ?? "";
  const listed = rows.find(({ key }) => key === search.item);
  if (
    listed !== undefined &&
    (listed.item !== remembered?.item ||
      listed.outcome !== remembered.outcome ||
      accountId !== remembered.account)
  )
    setRemembered({ ...listed, account: accountId });
  // What is open stays open when a later read no longer lists it. The detail says what became of it.
  const selected =
    listed ??
    (remembered !== null && remembered.key === search.item && remembered.account === accountId
      ? remembered
      : null);
  const selectedKey = selected?.key;
  const draftKey = `${accountId}/${selectedKey}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- decided rows go once the person leaves the page
  useEffect(() => leaveApprovals, []);

  const shownKey = useRef(selectedKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- in a narrow view the list and the detail replace each other, and the focus goes with them
  useEffect(() => {
    const before = shownKey.current;
    shownKey.current = selectedKey;
    const focused = document.activeElement;
    if (before === selectedKey) return;
    if (focused !== null && focused !== document.body && focused.checkVisibility()) return;
    const target =
      selectedKey === undefined
        ? `[data-approval-row="${CSS.escape(before ?? "")}"]`
        : "[data-approval-detail]";
    panes.current?.querySelector<HTMLElement>(target)?.focus();
  }, [selectedKey]);

  if (data === null || environmentId === null) {
    const signedOut = isApprovalsError(failure) && failure.reason === "signed-out";
    return (
      <ScrollArea>
        <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
          {error === null ? (
            <PullRequestListGhost caption={gt`Asking GitHub what is waiting for you`} />
          ) : (
            <div role="alert" className="flex min-h-0 flex-1 flex-col">
              <PullRequestsUnavailableState
                title={gt`Could not load approvals`}
                error={error}
                onRetry={refresh}
                refreshing={isPending}
                {...(signedOut && environmentId !== null
                  ? { settingsEnvironmentId: environmentId }
                  : {})}
              />
            </div>
          )}
        </WorkspacePageContainer>
      </ScrollArea>
    );
  }
  return (
    <>
      {error === null ? null : (
        // Outside the scrolling list, so it shows wherever the person has scrolled to.
        <WorkspacePageContainer width="expanded" className="shrink-0 py-2">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
          >
            <span>
              <T>
                <Var>{error}</Var> Showing what loaded last.
              </T>
            </span>
            <Button size="xs" variant="outline" onClick={refresh} disabled={isPending}>
              <T>Retry</T>
            </Button>
          </div>
        </WorkspacePageContainer>
      )}
      <div ref={panes} className="flex min-h-0 flex-1">
        <ScrollArea
          className={cn(
            "@container/issue-list",
            selected !== null &&
              "@max-3xl/approvals:hidden @3xl/approvals:w-96 @3xl/approvals:flex-none",
          )}
        >
          <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
            <ApprovalList
              data={data}
              upToDate={error === null}
              rows={rows}
              filter={search.filter}
              selectedKey={selectedKey}
            />
          </WorkspacePageContainer>
        </ScrollArea>
        {selected === null ? null : (
          <Separator orientation="vertical" className="@max-3xl/approvals:hidden" />
        )}
        {selected === null ? null : (
          <ScrollArea key={draftKey}>
            <section
              tabIndex={-1}
              data-approval-detail
              aria-label={selected.item.title}
              className="mx-auto min-h-full max-w-3xl outline-none"
            >
              <ApprovalDetail
                row={selected}
                account={data.account}
                environmentId={environmentId}
                draft={drafts[draftKey] ?? EMPTY_DRAFT}
                onDraft={(change) =>
                  setDrafts((current) => ({
                    ...current,
                    [draftKey]: { ...(current[draftKey] ?? EMPTY_DRAFT), ...change },
                  }))
                }
                onBack={() =>
                  void navigate({
                    to: "/approvals",
                    search: { filter: search.filter, item: undefined },
                    replace: true,
                  })
                }
              />
            </section>
          </ScrollArea>
        )}
      </div>
    </>
  );
}

/** Everything on GitHub that waits for the signed-in person. GitHub is the only record of it. */
export function ApprovalsPage() {
  const gt = useGT();
  const approvals = useApprovals();
  const { isPending, refresh } = approvals.query;
  return (
    <SidebarInset
      {...workspaceAreaProps("approvals", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/approvals flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Approvals breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{gt`Approvals`}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <Button
            size="icon-sm"
            variant="ghost-muted"
            className="[-webkit-app-region:no-drag]"
            aria-label={gt`Refresh approvals`}
            onClick={refresh}
            disabled={isPending}
          >
            <RefreshIcon size="md" refreshing={isPending} />
          </Button>
        </WorkspacePageHeader>
        <Content {...approvals} />
      </div>
    </SidebarInset>
  );
}
