import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentPropsWithoutRef,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  CircleAlertIcon,
  ArchiveIcon,
  FlaskConicalIcon,
  BotIcon,
  PlugIcon,
  createLucideIcon,
  CalendarClockIcon,
  FileDiffIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  KeyRoundIcon,
  MicIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, part, plural } from "gt-react";

import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { PHONE_MEDIA_QUERY, useMediaQuery } from "../../hooks/useMediaQuery";
import {
  LAZURIO_SETTINGS_ICONS,
  LAZURIO_SETTINGS_PARENTS,
  settingsAccountPath,
  useSettingsLabels,
  useSettingsSections,
} from "../../lazurio/settings";
import { SettingsPhoneList } from "../../lazurio/SettingsPhone";
import { SettingsSections, useSectionPlace } from "../../lazurio/SettingsSections";
import { isSettingsList } from "../../lazurio/settingsTrail";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
} from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import { useRenderedSettingsPathname } from "./useRenderedSettingsPathname";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import {
  searchSettings,
  revealSettingsSearchTarget,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import {
  useAvailableSettingsSearchItems,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { requestWorkspaceFocus, workspaceAreaProps } from "../../lib/workspaceFocus";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);

const T3ConnectSidebarSignIn = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarSignIn,
  })),
);
const T3ConnectSidebarAvatar = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarAvatar,
  })),
);

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/general": Settings2Icon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/voice": MicIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/providers": BotIcon,
  "/settings/tools": PlugIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": ArchiveIcon,
  ...LAZURIO_SETTINGS_ICONS,
};

// Detail pages without a nav entry highlight the page that links to them.
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
  ...LAZURIO_SETTINGS_PARENTS,
};

function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-4 shrink-0 text-(--sidebar-icon-color)" />;
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  // On phones the list is a page of its own; searching lays it over a section.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const isNarrow = useMediaQuery(PHONE_MEDIA_QUERY);
  const isListPage = isSettingsList(useRenderedSettingsPathname()) && isNarrow;
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const mcpIssues = useAtomValue(mcpFailuresByEnvironmentAtom);
  const searchableItems = useAvailableSettingsSearchItems();
  const sections = useSettingsSections(settingsNavGroups(useHasSecretProvidersEnvironment()));
  const labels = useSettingsLabels(SETTINGS_NAV_LABELS);
  const sectionPlace = useSectionPlace({
    sections,
    labels: useSettingsLabels(SETTINGS_SECTION_LABELS),
  });
  const results = searchSettings(query, searchableItems, m);
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setScrollActiveResult(true);
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-context-menu="true"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      setCompactSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node after the compact search opens
  useEffect(() => {
    if (compactSearchOpen) searchInputRef.current?.focus();
  }, [compactSearchOpen]);

  const handleSectionClick = (to: SettingsPath) => {
    setCompactSearchOpen(false);
    void navigate({
      to,
      hash: "",
      // From the phone's list, Back returns to it.
      replace: !isListPage,
      hashScrollIntoView: false,
    });
  };

  const clearSearch = () => {
    setQuery("");
    setScrollActiveResult(true);
    setActiveResultIndex(0);
  };
  // A phone puts the list away with its results.
  if (isNarrow && isSearching && !compactSearchOpen) clearSearch();
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: !isListPage,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && (query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeResultIndex + 1) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeResultIndex - 1 + results.length) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };

  const closeCompactSearch = () => {
    flushSync(() => setCompactSearchOpen(false));
    requestWorkspaceFocus({ area: "settings" });
  };

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (isSearching && event.target instanceof Node && event.currentTarget.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      searchInputRef.current?.focus();
      return;
    }
    if (!compactSearchOpen || isSearching || !isNarrow || isListPage) return;
    event.preventDefault();
    event.stopPropagation();
    closeCompactSearch();
  };

  const searchInputProps = {
    type: "text",
    value: query,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setQuery(event.currentTarget.value);
      setScrollActiveResult(true);
      setActiveResultIndex(0);
    },
    onKeyDown: handleSearchKeyDown,
    onFocus: () => setCompactSearchOpen(true),
    placeholder: gt`Search settings`,
    "aria-label": gt`Search settings`,
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": isSearching && hasResults,
    "aria-controls": isSearching && hasResults ? "settings-search-results" : undefined,
    "aria-activedescendant":
      isSearching && results[activeResultIndex]
        ? `settings-search-result-${results[activeResultIndex].id}`
        : undefined,
  } as const;
  const sectionsProps = {
    sections,
    labels,
    icons: SETTINGS_SECTION_ICONS,
    activePath,
    onOpen: handleSectionClick,
    onPreload: preloadSection,
  };
  const clearSearchAndFocus = () => {
    clearSearch();
    searchInputRef.current?.focus();
  };
  const notices = mcpIssues.map(({ environmentId, label, failures }) => {
    const count = new Set(
      failures.map(({ definedBy, projectId, name }) =>
        JSON.stringify([definedBy, projectId, name]),
      ),
    ).size;
    const message = gt`${plural(
      { count },
      {
        one: part`${{ count }} MCP server needs attention`,
        other: part`${{ count }} MCP servers need attention`,
      },
    )}`;
    return (
      <SidebarMenu key={environmentId}>
        <SidebarMenuItem>
          <SidebarMenuButton
            size="lg"
            aria-label={mcpIssues.length > 1 ? `${message} (${label})` : message}
            onClick={() => {
              setCompactSearchOpen(false);
              void navigate({
                to: "/settings/tools",
                search: { machine: environmentId },
                replace: !isListPage,
              });
            }}
          >
            <span className="shrink-0 text-warning">
              <CircleAlertIcon className="size-4" />
            </span>
            <span className="min-w-0 text-xs">
              <span className="block whitespace-normal leading-tight">{message}</span>
              {mcpIssues.length > 1 ? (
                <span className="block truncate text-muted-foreground">{label}</span>
              ) : null}
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  });

  const navProps: ComponentPropsWithoutRef<"nav"> = {
    ...navArea,
    role: "navigation",
    onKeyDown: handleNavKeyDown,
    onBlur: (event) => {
      if (!isSearching && !event.currentTarget.contains(event.relatedTarget)) {
        setCompactSearchOpen(false);
      }
    },
    // Safari and macOS Firefox do not focus clicked buttons, so a blur would collapse the
    // overlay before the click lands; keep focus on the search input instead.
    onMouseDown: (event) => {
      if (compactSearchOpen && event.target !== searchInputRef.current) event.preventDefault();
    },
    onClick: (event) => {
      if (
        !isSearching &&
        event.target instanceof Element &&
        !event.target.closest("button, input")
      ) {
        setCompactSearchOpen(false);
      }
    },
  };

  if (isNarrow)
    return (
      <nav
        {...navProps}
        // Hidden rather than unmounted: the list keeps its place under an open section.
        hidden={!isListPage && !compactSearchOpen}
        className="absolute inset-0 z-10 flex flex-col bg-background"
      >
        <div onKeyDown={handleSettingsSectionKeyDown} className="flex min-h-0 flex-1 flex-col">
          <SettingsPhoneList
            {...sectionsProps}
            account={settingsAccountPath(sections)}
            notices={notices}
            results={results}
            query={query}
            activeResultIndex={activeResultIndex}
            inputRef={searchInputRef}
            inputProps={searchInputProps}
            onPick={handleSearchResultClick}
            onClear={clearSearchAndFocus}
            onClose={isListPage ? undefined : closeCompactSearch}
          />
        </div>
      </nav>
    );

  return (
    <nav
      {...navProps}
      className="flex w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground"
    >
      {/* Above the scroll area: a link to a section far down must not scroll the search away. */}
      <div className="px-2 pt-2">
        <div className="flex h-9 items-center gap-2 rounded-lg border border-input px-2 text-sidebar-muted-foreground focus-within:border-ring">
          <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground/80" />
          {/* Native search inputs clear on Escape even during IME composition. */}
          <SidebarInput
            ref={searchInputRef}
            nativeInput
            {...searchInputProps}
            className="min-w-0 flex-1"
          />
          {isSearching ? (
            <Button
              type="button"
              size="icon-micro"
              variant="ghost-muted"
              className="shrink-0"
              aria-label={gt`Clear settings search`}
              onClick={clearSearchAndFocus}
            >
              <XIcon className="size-3" />
            </Button>
          ) : (
            <Kbd>/</Kbd>
          )}
        </div>
      </div>
      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup>
          <div className="flex flex-col gap-2">
            {isSearching && results.length === 0 ? (
              <p
                role="status"
                className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
              >
                <T>No settings found</T>
              </p>
            ) : null}
            {isSearching ? (
              <SidebarMenu
                id={hasResults ? "settings-search-results" : undefined}
                role={hasResults ? "listbox" : undefined}
                aria-label={hasResults ? gt`Settings search results` : undefined}
              >
                {results.map((item, index) => (
                  <SidebarMenuItem
                    key={item.id}
                    role="presentation"
                    ref={
                      scrollActiveResult && index === activeResultIndex
                        ? scrollResultIntoView
                        : undefined
                    }
                  >
                    <SidebarMenuButton
                      id={`settings-search-result-${item.id}`}
                      role="option"
                      aria-selected={index === activeResultIndex}
                      tabIndex={-1}
                      size="sm"
                      isActive={index === activeResultIndex}
                      className="h-auto min-h-10"
                      onMouseMove={() => {
                        setScrollActiveResult(false);
                        setActiveResultIndex(index);
                      }}
                      onPointerEnter={() => preloadSection(item.to)}
                      onClick={() => handleSearchResultClick(item)}
                    >
                      <PickerRowContent
                        icon={<SettingsSectionIcon to={item.to} />}
                        title={
                          <span className="truncate text-sm font-medium text-sidebar-foreground">
                            {m(item.title)}
                          </span>
                        }
                        description={
                          <span className="truncate text-2xs text-sidebar-muted-foreground/75">
                            {sectionPlace(item.to)}
                          </span>
                        }
                      />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            ) : (
              <div className="flex flex-col gap-4">
                <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-4">
                  {notices}
                  <SettingsSections {...sectionsProps} />
                </div>
              </div>
            )}
          </div>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <Suspense fallback={null}>
          <T3ConnectSidebarSignIn />
        </Suspense>
        <Suspense fallback={null}>
          <T3ConnectSidebarAvatar />
        </Suspense>
      </SidebarFooter>
    </nav>
  );
}
