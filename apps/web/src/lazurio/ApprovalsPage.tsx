import {
  ApprovalsError,
  type ApprovalItem,
  type ApprovalList,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, ListChecksIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { IssueGlyph } from "~/components/issue/issuePresentation";
import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import {
  PULL_REQUEST_PAGE_ROW_CLASS,
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowLines,
} from "~/components/pullRequest/PullRequestListRow";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Separator } from "~/components/ui/separator";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useClientSettings } from "~/hooks/useSettings";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { type EnvironmentQueryView, useEnvironmentQuery } from "~/state/query";
import { formatShortTimestamp } from "~/timestampFormat";
import { approvalsQuery } from "./approvalsState";

const isApprovalsError = Schema.is(ApprovalsError);

type ApprovalsQuery = Pick<
  EnvironmentQueryView<ApprovalsResult>,
  "data" | "error" | "failure" | "isPending" | "refresh"
>;

/** The server names the reason; other failures, such as a lost connection, name themselves. */
function useApprovalsErrorText({ error, failure }: ApprovalsQuery) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  if (!isApprovalsError(failure)) return error;
  switch (failure.reason) {
    case "signed-out":
      return gt`This environment has no GitHub account to read with. Sign in to the GitHub CLI or save a token, then try again.`;
    case "rate-limited":
      return failure.retryAt === undefined
        ? gt`GitHub is limiting requests. Try again later.`
        : gt`GitHub is limiting requests until ${{ time: formatShortTimestamp(new Date(failure.retryAt).toISOString(), timestampFormat) }}. Try again then.`;
    case "failed":
      return gt`GitHub could not be read. Try again.`;
  }
}

function ApprovalRow({ item, glyph }: { item: ApprovalItem; glyph: ReactNode }) {
  return (
    <div className="flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px] hover:bg-accent/60">
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`${PULL_REQUEST_ROW_CLASS} ${PULL_REQUEST_PAGE_ROW_CLASS}`}
      >
        {glyph}
        <PullRequestRowLines
          number={<span className={PULL_REQUEST_ROW_NUMBER_CLASS}>#{item.number}</span>}
          title={item.title}
          status={<ExternalLinkIcon aria-hidden className="size-3 text-muted-foreground" />}
          meta={
            <>
              <PullRequestRowAuthor actor={item.author} />
              <span className="truncate">{item.repository}</span>
            </>
          }
          updatedAt={item.createdAt}
          layout="page"
        />
      </a>
    </div>
  );
}

function ApprovalSection({
  heading,
  glyph,
  list,
  emptyText,
}: {
  heading: string;
  glyph: ReactNode;
  list: ApprovalList;
  emptyText: string;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-3 text-xs font-medium text-muted-foreground">{heading}</h2>
      {list.items.length === 0 && !list.hasMore ? (
        <p className="px-3 text-sm text-muted-foreground">{emptyText}</p>
      ) : null}
      {list.items.map((item, index) => (
        <Fragment key={item.url}>
          {index > 0 ? <Separator /> : null}
          <ApprovalRow item={item} glyph={glyph} />
        </Fragment>
      ))}
      {list.hasMore ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>
            <T>GitHub has more than this list shows.</T>
          </span>
          <Button
            size="xs"
            variant="outline"
            render={<a href={list.url} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Show all on GitHub</T>
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ApprovalsScrollArea({ children }: { children: ReactNode }) {
  return (
    <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        {children}
      </WorkspacePageContainer>
    </div>
  );
}

function ApprovalsContent({
  query,
  environmentId,
}: {
  query: ApprovalsQuery;
  environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const { data, failure, isPending, refresh } = query;
  const error = useApprovalsErrorText(query);
  if (data === null) {
    if (error === null) {
      return (
        <ApprovalsScrollArea>
          <PullRequestListGhost caption={gt`Asking GitHub what is waiting for you`} />
        </ApprovalsScrollArea>
      );
    }
    const signedOut = isApprovalsError(failure) && failure.reason === "signed-out";
    return (
      <ApprovalsScrollArea>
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
      </ApprovalsScrollArea>
    );
  }
  const nothingWaits = [data.pullRequests, data.issues].every(
    (list) => list.items.length === 0 && !list.hasMore,
  );
  return (
    <>
      {error === null ? null : (
        // Outside the scrolling list, so it shows wherever the person has scrolled to.
        <div className="scrollbar-gutter-both shrink-0 overflow-hidden">
          <WorkspacePageContainer width="expanded" className="py-2">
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
        </div>
      )}
      <ApprovalsScrollArea>
        <div className="flex min-h-0 flex-1 flex-col gap-6">
          {nothingWaits ? (
            <Empty>
              <EmptyMedia variant="icon">
                <ListChecksIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>Nothing is waiting for you</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>
                    Pull requests on GitHub that need your review and issues assigned to you appear
                    here.
                  </T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <ApprovalSection
                heading={gt`Pull requests to review`}
                glyph={<PullRequestGlyph.pullRequest className="size-4 shrink-0 text-success" />}
                list={data.pullRequests}
                emptyText={gt`No pull requests are waiting for your review.`}
              />
              <ApprovalSection
                heading={gt`Issues assigned to you`}
                glyph={<IssueGlyph.issue className="size-4 shrink-0 text-success" />}
                list={data.issues}
                emptyText={gt`No open issues are assigned to you.`}
              />
            </>
          )}
        </div>
      </ApprovalsScrollArea>
    </>
  );
}

/** What waits on GitHub for the signed-in person. GitHub is the only record of it. */
export function ApprovalsPage() {
  const environmentId = usePrimaryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null ? null : approvalsQuery({ environmentId, input: {} }),
  );
  return <ApprovalsView query={query} environmentId={environmentId} />;
}

export function ApprovalsView({
  query,
  environmentId,
}: {
  query: ApprovalsQuery;
  environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const { isPending, refresh } = query;
  // Coming back from GitHub reads the list again, so what was just approved is gone. A read
  // still running then may predate the approval, so it is replaced.
  useLiveRefresh(refresh, {
    enabled: environmentId !== null,
    key: `approvals:${environmentId}`,
    // Approving takes seconds. One second still merges the two events a single return fires.
    minIntervalMs: 1_000,
  });
  return (
    <SidebarInset
      {...workspaceAreaProps("approvals", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/issue-list flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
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
        <ApprovalsContent query={query} environmentId={environmentId} />
      </div>
    </SidebarInset>
  );
}
