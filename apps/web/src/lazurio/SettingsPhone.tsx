import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon, SearchIcon, XIcon } from "lucide-react";
import type { ComponentPropsWithoutRef, ComponentType, ReactNode, Ref } from "react";

import type { SettingsPath, SettingsSearchItem } from "~/components/settings/settingsSearch";
import { cn } from "~/lib/utils";
import type { SettingsSectionList } from "./settings";
import {
  ADVANCED,
  useAdvancedSections,
  useSectionPlace,
  type SettingsSectionsProps,
} from "./SettingsSections";
import { useSettingsBack } from "./settingsTrail";

/** The top of Settings on a phone: a round arrow and the name of the page. */
export function SettingsPhoneHeader({
  title,
  action,
  onBack,
}: {
  readonly title: string;
  /** Something else than going back, for a list that only lies over a section. */
  readonly onBack?: (() => void) | undefined;
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const back = useSettingsBack();
  return (
    <header className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-4.25 pt-4.25 pb-0.5">
      <button
        type="button"
        aria-label={gt`Back`}
        className="grid size-11 cursor-pointer place-items-center rounded-full bg-secondary text-secondary-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={onBack ?? back}
      >
        <ArrowLeftIcon className="size-4.25" />
      </button>
      <h1 className="truncate text-center text-lg font-semibold">{title}</h1>
      <div className="grid size-11 place-items-center">{action}</div>
    </header>
  );
}

const CARD =
  "overflow-hidden rounded-tile border bg-sidebar dark:bg-card *:not-first:border-t *:not-first:border-border";
const ROW =
  "flex min-h-13 w-full cursor-pointer items-center gap-3.5 py-2 ps-4.5 pe-3.5 text-start text-base outline-none active:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function RowChevron({ className }: { readonly className?: string }) {
  return (
    <ChevronRightIcon
      aria-hidden
      className={cn("size-3.75 shrink-0 text-muted-foreground", className)}
    />
  );
}

/** A touch screen has no use for the shortcuts. The account stands first, not in its group. */
const isLeftOut = (to: SettingsPath, account: SettingsPath | undefined) =>
  to === "/settings/keybindings" || to === account;

/** The list of sections that a phone shows before any of them, with the search below. */
export function SettingsPhoneList({
  account,
  notices,
  results,
  query,
  activeResultIndex,
  inputRef,
  inputProps,
  onPick,
  onClear,
  onClose,
  ...props
}: SettingsSectionsProps & {
  /** The person's own section, first in the list. */
  readonly account: SettingsPath | undefined;
  /** What needs attention, above the sections. */
  readonly notices: ReactNode;
  readonly results: ReadonlyArray<SettingsSearchItem>;
  readonly query: string;
  readonly activeResultIndex: number;
  readonly inputRef: Ref<HTMLInputElement>;
  readonly inputProps: ComponentPropsWithoutRef<"input">;
  readonly onPick: (item: SettingsSearchItem) => void;
  readonly onClear: () => void;
  /** Puts the list away when it lies over a section. */
  readonly onClose: (() => void) | undefined;
}) {
  const gt = useGT();
  const isSearching = query.trim().length > 0;
  return (
    <>
      <SettingsPhoneHeader title={gt`Settings`} onBack={onClose} />
      <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto px-4.25 pt-3.5 pb-8.5">
        {isSearching ? (
          <Results
            {...props}
            results={results}
            activeResultIndex={activeResultIndex}
            onPick={onPick}
          />
        ) : (
          <>
            {notices}
            <Sections {...props} account={account} />
          </>
        )}
      </div>
      <div className="relative shrink-0 px-4.25 pb-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-7 before:bg-linear-to-t before:from-background before:to-transparent">
        <div className="flex h-13.5 items-center gap-3 rounded-full border border-input bg-sidebar dark:bg-card ps-4.5 pe-1.5 focus-within:border-ring">
          <SearchIcon aria-hidden className="size-5.5 shrink-0" />
          <input
            {...inputProps}
            ref={inputRef}
            placeholder={gt`Search settings`}
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground placeholder-shown:not-focus:text-center"
          />
          {/* As wide as the magnifier when idle, so the placeholder stays in the middle. */}
          {query ? (
            <button
              type="button"
              aria-label={gt`Clear settings search`}
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={onClear}
            >
              <XIcon className="size-4" />
            </button>
          ) : (
            <span aria-hidden className="w-8.5 shrink-0" />
          )}
        </div>
      </div>
    </>
  );
}

function Results({
  results,
  activeResultIndex,
  onPick,
  sections,
  labels,
  icons,
}: Pick<SettingsSectionsProps, "sections" | "labels" | "icons"> & {
  readonly results: ReadonlyArray<SettingsSearchItem>;
  readonly activeResultIndex: number;
  readonly onPick: (item: SettingsSearchItem) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const place = useSectionPlace({ sections, labels });
  if (results.length === 0)
    return (
      <p role="status" className="px-4.5 py-6 text-center text-sm text-muted-foreground">
        <T>No settings found</T>
      </p>
    );
  return (
    <div
      id="settings-search-results"
      role="listbox"
      aria-label={gt`Settings search results`}
      className={CARD}
    >
      {results.map((item, index) => {
        const Icon = icons[item.to];
        const isActive = index === activeResultIndex;
        return (
          <button
            key={item.id}
            type="button"
            id={`settings-search-result-${item.id}`}
            role="option"
            aria-selected={isActive}
            tabIndex={-1}
            // Only a keyboard has a use for the mark.
            className={cn(ROW, "pointer-fine:aria-selected:bg-accent")}
            onClick={() => onPick(item)}
          >
            <Icon className="size-5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{m(item.title)}</span>
              <span className="block truncate text-row text-muted-foreground">
                {place(item.to)}
              </span>
            </span>
            <RowChevron />
          </button>
        );
      })}
    </div>
  );
}

function Sections({
  account,
  ...props
}: SettingsSectionsProps & { readonly account: SettingsPath | undefined }) {
  const m = useMessages();
  const { sections } = props;
  const advanced = useAdvancedSections(props);
  const groups: SettingsSectionList["groups"] = sections.groups
    .map((group) => ({ ...group, paths: group.paths.filter((to) => !isLeftOut(to, account)) }))
    .filter(({ paths }) => paths.length > 0);
  return (
    <div className="flex flex-col gap-5.5">
      {account ? (
        <div className={CARD}>
          <Row {...props} to={account} />
        </div>
      ) : null}
      {groups.map((group, index) => (
        <div key={group.heading}>
          <h2
            id={`settings-nav-group-${index}`}
            className={
              group.headingHidden
                ? "sr-only"
                : "px-4.5 pb-2 text-sm font-medium text-muted-foreground"
            }
          >
            {m(group.heading)}
          </h2>
          <div role="group" aria-labelledby={`settings-nav-group-${index}`} className={CARD}>
            {group.paths.map((to) => (
              <Row {...props} key={to} to={to} />
            ))}
          </div>
        </div>
      ))}
      <div className={CARD}>
        <button
          type="button"
          data-settings-section="advanced"
          aria-expanded={advanced.open}
          className={ROW}
          onClick={advanced.toggle}
        >
          <span className="min-w-0 flex-1 truncate">{m(ADVANCED)}</span>
          <RowChevron
            className={cn(
              "transition-transform duration-150 motion-reduce:transition-none",
              advanced.open && "rotate-90",
            )}
          />
        </button>
        {advanced.open ? sections.advanced.map((to) => <Row {...props} key={to} to={to} />) : null}
      </div>
    </div>
  );
}

function Row({
  to,
  labels,
  icons,
  activePath,
  onOpen,
  onPreload,
}: SettingsSectionsProps & { readonly to: SettingsPath }) {
  const m = useMessages();
  const Icon: ComponentType<{ className?: string }> = icons[to];
  return (
    <button
      type="button"
      data-settings-section={to}
      aria-current={activePath === to ? "page" : undefined}
      className={ROW}
      onPointerDown={() => onPreload(to)}
      onFocus={() => onPreload(to)}
      onClick={() => onOpen(to)}
    >
      <Icon className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{m(labels[to])}</span>
      <RowChevron />
    </button>
  );
}
