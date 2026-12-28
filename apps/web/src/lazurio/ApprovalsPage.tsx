import { Toggle as Filter } from "@base-ui/react/toggle";
import { ToggleGroup as Filters } from "@base-ui/react/toggle-group";
import type { ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { GhostBar } from "~/components/pullRequest/PullRequestGhosts";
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
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { textDirection } from "~/textDirection";
import styles from "./approvals.module.css";
import { ApprovalAvatar } from "./ApprovalAvatar";
import { ApprovalDetail } from "./ApprovalDetail";
import {
  approvalRows,
  EMPTY_DRAFT,
  inFilter,
  matchesApproval,
  ownKey,
  personName,
  type ApprovalFilter,
  type ApprovalOutcome,
  type ApprovalRow,
} from "./approvals.logic";
import {
  changeApprovalDraft,
  leaveApprovals,
  useApprovalDrafts,
  useApprovalRecords,
  useApprovals,
} from "./approvalsState";
import { PhoneOption } from "./PhoneOptions";
import { ShellPageHeader, useShellPhoneHeader } from "./shellPanel";
import { useApprovalTime } from "./approvalTime";
import { isApprovalsError, useApprovalsFailureText } from "./useApprovalDecisions";

const card = cn(styles.card, "flex items-start gap-3 bg-card px-4 py-3.5 ring-1 ring-border");
const notice = cn(
  styles.card,
  "flex flex-wrap items-center justify-between gap-3 border border-warning/30 bg-warning-surface px-4 py-3.5 text-sm wrap-anywhere",
);

function ListHeading({ children }: { children?: ReactNode }) {
  const gt = useGT();
  return (
    <div className="mb-[13px] flex flex-wrap items-center gap-x-2 gap-y-4 @max-[641px]/list:mb-1.5 @max-[641px]/list:flex-col @max-[641px]/list:items-stretch">
      <h2 className={cn(styles.heading, "wrap-anywhere")}>{gt`Approvals`}</h2>
      {children}
    </div>
  );
}

function LoadingCards({ caption }: { caption: string }) {
  return (
    <div role="status" aria-label={caption} className="space-y-2.5">
      <p className={cn(styles.groupTitle, "font-semibold text-muted-foreground")}>{caption}</p>
      <div className="space-y-2.5 motion-safe:animate-skeleton">
        {Array.from({ length: 7 }, (_, index) => (
          <div className={card} key={index}>
            <GhostBar className="size-8 rounded-full" />
            <div className="flex-1 space-y-2">
              <GhostBar className="w-2/5" />
              <GhostBar className="h-4 w-3/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function OutcomeTag({ outcome }: { outcome: ApprovalOutcome }) {
  const gt = useGT();
  const label = (() => {
    switch (outcome.kind) {
      case "approved":
        return gt({ context: "the person approved finished work" })`Approved`;
      case "returned":
        return gt`Sent back for changes`;
      case "passed":
        return gt`Handed over to ${{ name: personName(outcome.to) }}`;
    }
  })();
  return (
    <Badge variant="secondary" className="max-w-full">
      <CheckIcon aria-hidden />
      <span className="truncate">{label}</span>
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
        card,
        "w-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent",
        selected ? "bg-info/10 ring-info/40" : "hover:bg-accent",
      )}
    >
      <ApprovalAvatar actor={item.author} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span
          dir={textDirection(item.title)}
          className={cn(styles.cardTitle, "order-last line-clamp-2 text-sm wrap-anywhere")}
        >
          {item.title}
        </span>
        <span
          className={cn(
            styles.meta,
            "flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground",
          )}
        >
          <span className="min-w-0 truncate">
            <span className="font-semibold text-info-foreground">
              {kind === "request"
                ? gt({ context: "one item in a list" })`Request`
                : gt({ context: "finished work that waits for a check" })`To check`}
            </span>
            {" · "}
            <bdi>{personName(item.author)}</bdi>
            {" · "}
            {time(item.createdAt)}
          </span>
          {outcome === null ? null : (
            <span className="ml-auto min-w-0 max-w-full">
              <OutcomeTag outcome={outcome} />
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}

function MoreOnGitHub({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div className={notice}>
      <span>{children}</span>
      <Button
        size="sm-touch"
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
    <Empty size="compact">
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
  const waiting = found.filter((row) => row.outcome === null).length;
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
    <div ref={area} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col gap-3.5">
      <ListHeading>
        <label
          className={cn(
            styles.search,
            "ml-auto flex h-[38px] w-[282px] items-center gap-2 bg-muted px-3 text-sm text-muted-foreground has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:text-base @max-[641px]/list:w-full",
          )}
        >
          <SearchIcon aria-hidden className="size-[17px] shrink-0" />
          <Input
            type="search"
            unstyled
            className="min-w-0 flex-1 self-stretch"
            aria-label={gt`Search requests and colleagues`}
            placeholder={gt`Search requests and colleagues`}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
      </ListHeading>
      <Filters
        className={cn(
          styles.filters,
          "flex w-full gap-0.75 bg-foreground/4 p-0.75 text-xs text-muted-foreground",
        )}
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
        {(
          [
            ["all", gt({ context: "filter that shows every approval" })`All`],
            ["requests", gt({ context: "filter of approvals" })`Requests`],
            ["reviews", gt({ context: "finished work that waits for a check" })`To check`],
          ] as const
        ).map(([value, label]) => (
          <Filter
            key={value}
            value={value}
            className="min-h-7.5 min-w-0 flex-1 cursor-pointer px-1 wrap-anywhere hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent data-pressed:bg-foreground/8 data-pressed:text-foreground pointer-coarse:min-h-11 forced-colors:data-pressed:outline"
          >
            {label}
          </Filter>
        ))}
      </Filters>
      {found.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          <h3
            className={cn(styles.groupTitle, "leading-normal font-semibold text-muted-foreground")}
          >
            {gt`Waiting on you · ${{ tasks: waiting }}`}
          </h3>
          <ul className="flex flex-col gap-2.5">
            {found.map((row) => (
              <li key={row.key}>
                <Row row={row} filter={filter} selected={row.key === selectedKey} />
              </li>
            ))}
          </ul>
        </div>
      ) : filtered.length > 0 ? (
        <p role="status" className="py-4 text-center text-sm text-muted-foreground">
          <T>No match. Try another title or name.</T>
        </p>
      ) : !upToDate || moreRequests || moreReviews ? null : rows.length > 0 ||
        data.issues.hasMore ||
        data.pullRequests.hasMore ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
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

function ListContainer({ children }: { children: ReactNode }) {
  return (
    <div className={cn(styles.list, "min-h-full")}>
      <div className="mx-auto flex max-w-[980px] flex-col gap-3.5">{children}</div>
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
  const drafts = useApprovalDrafts();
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
      listed.decidedAt !== remembered.decidedAt ||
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
  const draftKey = ownKey(accountId, selectedKey ?? "");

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
      <ScrollArea className="@container/list">
        <ListContainer>
          <ListHeading />
          {error === null ? (
            <LoadingCards caption={gt`Asking GitHub what is waiting for you`} />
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
        </ListContainer>
      </ScrollArea>
    );
  }
  return (
    <>
      {error === null ? null : (
        // Outside the scrolling list, so it shows wherever the person has scrolled to.
        <div className="mx-auto w-full max-w-[1014px] shrink-0 px-4.25 py-2">
          <div role="alert" className={notice}>
            <span>
              <T>
                <Var>{error}</Var> Showing what loaded last.
              </T>
            </span>
            <Button size="sm-touch" variant="outline" onClick={refresh} disabled={isPending}>
              <T>Retry</T>
            </Button>
          </div>
        </div>
      )}
      <div ref={panes} className="flex min-h-0 flex-1">
        <ScrollArea
          className={cn("@container/list", selected !== null && "@max-3xl/approvals:hidden")}
        >
          <ListContainer>
            <ApprovalList
              data={data}
              upToDate={error === null}
              rows={rows}
              filter={search.filter}
              selectedKey={selectedKey}
            />
          </ListContainer>
        </ScrollArea>
        {selected === null ? null : (
          <Separator orientation="vertical" className="@max-3xl/approvals:hidden" />
        )}
        {selected === null ? null : (
          <ScrollArea
            key={draftKey}
            className="@3xl/approvals:w-[clamp(360px,40%,452px)] @3xl/approvals:flex-none"
          >
            <section
              tabIndex={-1}
              data-approval-detail
              aria-label={selected.item.title}
              className="mx-auto min-h-full max-w-3xl bg-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <ApprovalDetail
                row={selected}
                account={data.account}
                environmentId={environmentId}
                draft={drafts.get(draftKey) ?? EMPTY_DRAFT}
                onDraft={(change) => changeApprovalDraft(draftKey, change)}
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
  const phone = useShellPhoneHeader();
  return (
    <SidebarInset
      {...workspaceAreaProps("approvals", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/approvals flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          {phone ? (
            <ShellPageHeader>
              <PhoneOption Icon={RefreshCwIcon} disabled={isPending} onSelect={refresh}>
                {gt`Refresh approvals`}
              </PhoneOption>
            </ShellPageHeader>
          ) : (
            <>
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
            </>
          )}
        </WorkspacePageHeader>
        <Content {...approvals} />
      </div>
    </SidebarInset>
  );
}
