import { useGT } from "gt-react";
import { SearchIcon, SquarePenIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useStore } from "zustand";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SidebarInput, SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";
import {
  activeSearchResultIndex,
  searchResultElementId,
  type SearchHighlight,
} from "./SidebarSearchResults";

export interface SidebarThreadHeaderProps {
  projectScope: ReactNode;
  showSearch: boolean;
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
  searchResultKeys: ReadonlyArray<string>;
  searchHighlight: SearchHighlight;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  projectScope,
  showSearch,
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
  searchResultKeys,
  searchHighlight,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const { isMobile } = useSidebarMobile();
  const label = gt`New Chat`;
  const newThreadLabel = newThreadShortcutLabel
    ? gt`New Chat (${{ shortcut: newThreadShortcutLabel }})`
    : label;

  const newThreadButton = (
    <SidebarHeaderButton
      label={label}
      variant="primary"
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
      <SquarePenIcon className={isMobile ? undefined : "size-[1.0625rem]"} />
    </SidebarHeaderButton>
  );

  return (
    <div
      className={cn(
        "isolate flex",
        isMobile
          ? "items-center justify-end gap-1"
          : "flex-col [--control-radius:0.4375rem] [--sidebar-control-gap:0.625rem]",
      )}
    >
      {!isMobile && newThreadButton}
      <div
        className={cn(
          "flex min-w-0 items-center rounded-md font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70",
          isMobile
            ? "h-12 flex-1 gap-2 bg-sidebar-control-surface px-2 text-sm"
            : "h-[1.625rem] gap-2.5 ps-(--sidebar-row-content-inset) pe-1 text-row not-pointer-fine:h-11",
          !showSearch && "hidden",
        )}
      >
        <SearchIcon
          className={cn(
            "shrink-0 text-(--sidebar-icon-color)",
            isMobile ? "size-4" : "size-[1.0625rem]",
          )}
        />
        <SidebarSearchInput
          inputRef={searchInputRef}
          query={searchQuery}
          onQueryChange={onSearchQueryChange}
          onFocus={onSearchFocus}
          onKeyDown={onSearchKeyDown}
          isSearching={isSearching}
          resultKeys={searchResultKeys}
          highlight={searchHighlight}
        />
        {isSearching ? (
          <Button
            type="button"
            size={isMobile ? "icon-xl" : "icon-micro"}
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
      {projectScope}
    </div>
  );
}

/** The part of the header that follows the highlighted result. */
function SidebarSearchInput({
  inputRef,
  ...props
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (value: string) => void;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  resultKeys: ReadonlyArray<string>;
  highlight: SearchHighlight;
}) {
  const gt = useGT();
  const activeIndex = useStore(props.highlight, ({ key }) =>
    activeSearchResultIndex(props.resultKeys, key, !props.isSearching),
  );
  const resultsVisible = props.resultKeys.length > 0;
  return (
    <SidebarInput
      ref={inputRef}
      nativeInput
      type="search"
      dir={textDirection(props.query) ?? "auto"}
      value={props.query}
      onChange={(event) => props.onQueryChange(event.currentTarget.value)}
      onFocus={props.onFocus}
      onKeyDown={props.onKeyDown}
      placeholder={gt({ context: "search field placeholder" })`Search`}
      aria-label={gt`Search threads`}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={resultsVisible}
      aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
      aria-activedescendant={
        resultsVisible && activeIndex >= 0 ? searchResultElementId(activeIndex) : undefined
      }
      className="min-w-0 flex-1"
    />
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
            isMobile ? "size-11" : "h-[2.0625rem] not-pointer-fine:h-11",
            className,
          )}
        />
      }
      label={tooltip}
    >
      {children}
      {!isMobile && (
        <span className={cn("text-row", rest.variant === "primary" && "font-lead")}>{label}</span>
      )}
    </SharedTooltipTrigger>
  );
}
