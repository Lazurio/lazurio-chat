import { useGT } from "gt-react";
import { SearchIcon, SquarePenIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SidebarInput, SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";

export interface SidebarThreadHeaderProps {
  projectScope: ReactNode;
  onNewThread: (event: ReactMouseEvent) => void;
  newThreadDisabled: boolean;
  newThreadShortcutLabel: string | null | undefined;
  newThreadInProjectShortcutLabel: string | null | undefined;
  showNewThreadInProjectHint: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchFocus: () => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  searchResultCount: number;
  activeSearchResultIndex: number;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  projectScope,
  onNewThread,
  newThreadDisabled,
  newThreadShortcutLabel,
  newThreadInProjectShortcutLabel,
  showNewThreadInProjectHint,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchFocus,
  onSearchKeyDown,
  isSearching,
  searchResultCount,
  activeSearchResultIndex,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const resultsVisible = searchResultCount > 0;
  // Shrinking results can remove the active option; never leave aria-activedescendant pointing at it.
  const activeResultExists =
    activeSearchResultIndex >= 0 && activeSearchResultIndex < searchResultCount;
  const { isMobile } = useSidebarMobile();
  const label = isMobile ? gt`New thread` : gt`New chat`;
  const newThreadLabel = !newThreadShortcutLabel
    ? label
    : isMobile
      ? gt`New thread (${{ shortcut: newThreadShortcutLabel }})`
      : gt`New chat (${{ shortcut: newThreadShortcutLabel }})`;

  const newThreadButton = (
    <SidebarHeaderButton
      label={label}
      variant={isMobile ? "default" : "primary"}
      tooltip={
        showNewThreadInProjectHint ? (
          <span className="flex flex-col gap-0.5">
            <span>{newThreadLabel}</span>
            <span className="text-muted-foreground">
              {newThreadInProjectShortcutLabel
                ? gt`New thread in current project: Shift+click (${{ shortcut: newThreadInProjectShortcutLabel }})`
                : gt`New thread in current project: Shift+click`}
            </span>
          </span>
        ) : (
          newThreadLabel
        )
      }
      disabled={newThreadDisabled}
      onClick={onNewThread}
    >
      <SquarePenIcon />
    </SidebarHeaderButton>
  );

  return (
    <div className={cn("isolate flex gap-1", isMobile ? "items-center" : "flex-col")}>
      {!isMobile && newThreadButton}
      <div
        className={cn(
          "flex h-8 min-w-0 items-center gap-2 rounded-md py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70",
          isMobile ? "flex-1 px-2" : "px-(--sidebar-row-content-inset) not-pointer-fine:h-11",
        )}
      >
        <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <SidebarInput
          ref={searchInputRef}
          nativeInput
          type="search"
          dir={textDirection(searchQuery) ?? "auto"}
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
          onFocus={onSearchFocus}
          onKeyDown={onSearchKeyDown}
          placeholder={gt({ context: "search field placeholder" })`Search`}
          aria-label={gt`Search threads`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={resultsVisible}
          aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
          aria-activedescendant={
            activeResultExists
              ? `sidebar-thread-search-result-${activeSearchResultIndex}`
              : undefined
          }
          className="min-w-0 flex-1"
        />
        {isSearching ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt`Clear thread search`}
            onClick={() => {
              onClearSearch();
              searchInputRef.current?.focus();
            }}
          >
            <XIcon className="size-3" />
          </Button>
        ) : null}
      </div>
      {isMobile && (
        <div className="flex shrink-0 items-center">
          {projectScope}
          {newThreadButton}
        </div>
      )}
    </div>
  );
}

export function SidebarHeaderButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<
  ComponentProps<typeof SidebarMenuButton>,
  "children" | "className" | "tooltip" | "isActive" | "aria-label"
>) {
  const { isMobile } = useSidebarMobile();
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size={isMobile ? "icon" : "default"}
          type="button"
          aria-label={label}
          {...rest}
          className={cn(
            "relative shrink-0",
            isMobile ? "size-7 not-pointer-fine:overflow-visible" : "not-pointer-fine:h-11",
            className,
          )}
        />
      }
      label={tooltip}
    >
      {children}
      {isMobile ? (
        <span
          aria-hidden
          className="absolute left-1/2 top-1/2 -z-10 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
        />
      ) : (
        <span>{label}</span>
      )}
    </SharedTooltipTrigger>
  );
}
