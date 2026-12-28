import { msg, useMessages, type Msg } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState, type ComponentType } from "react";

import type { SettingsPath } from "~/components/settings/settingsSearch";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import type { SettingsSectionList } from "./settings";

export const ADVANCED = msg("Advanced");
const ADVANCED_OPEN_KEY = "lazurio:settings-advanced-open";

export interface SettingsSectionsProps {
  readonly sections: SettingsSectionList;
  readonly labels: Readonly<Record<SettingsPath, string | Msg>>;
  readonly icons: Readonly<Record<SettingsPath, ComponentType<{ className?: string }>>>;
  /** The open section, or the one that its page belongs to. */
  readonly activePath: string;
  readonly onOpen: (to: SettingsPath) => void;
  readonly onPreload: (to: SettingsPath) => void;
}

const isAt = (activePath: string, to: SettingsPath) =>
  activePath === to || activePath.startsWith(`${to}/`);

/** Remembers whether the person keeps Advanced open. A section inside opens it by itself. */
export function useAdvancedSections({
  sections,
  activePath,
}: Pick<SettingsSectionsProps, "sections" | "activePath">) {
  const [kept, setKept] = useLocalStorage(ADVANCED_OPEN_KEY, false, Schema.Boolean);
  const [foldedAt, setFoldedAt] = useState<string | null>(null);
  const open =
    kept || (foldedAt !== activePath && sections.advanced.some((to) => isAt(activePath, to)));
  return {
    open,
    toggle: () => {
      setKept(!open);
      setFoldedAt(open ? activePath : null);
    },
  };
}

/** Names the place of a search result. Advanced may be folded, so it says so. */
export function useSectionPlace({
  sections,
  labels,
}: Pick<SettingsSectionsProps, "sections" | "labels">) {
  const m = useMessages();
  return (to: SettingsPath) =>
    sections.advanced.includes(to) ? `${m(ADVANCED)} › ${m(labels[to])}` : m(labels[to]);
}

const ROW =
  "flex h-8.5 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-2.25 text-start text-row font-brand text-sidebar-foreground/80 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-selected aria-[current=page]:text-sidebar-foreground forced-colors:aria-[current=page]:outline-2 forced-colors:aria-[current=page]:outline-solid forced-colors:aria-[current=page]:-outline-offset-2";

/** The list of sections beside the page. */
export function SettingsSections(props: SettingsSectionsProps) {
  const m = useMessages();
  const { sections } = props;
  const advanced = useAdvancedSections(props);
  const list = useRef<HTMLDivElement>(null);
  const { activePath } = props;
  const count = sections.groups.flatMap(({ paths }) => paths).length;
  // A link can open a section far down in Advanced, and the Platform's own come in above it later.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the open section's row into view when a link opens it or rows above it arrive
  useEffect(() => {
    if (count === 0) return;
    list.current
      ?.querySelector(`[data-settings-section="${CSS.escape(activePath)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activePath, count]);
  return (
    <div ref={list} className="flex flex-col gap-1">
      {sections.groups.map((group, index) => (
        <div key={group.heading}>
          <h3
            id={`settings-nav-group-${index}`}
            className={
              group.headingHidden
                ? "sr-only"
                : "px-2.25 pt-2 pb-1 text-xs font-medium text-sidebar-muted-foreground"
            }
          >
            {m(group.heading)}
          </h3>
          {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
          <div role="group" aria-labelledby={`settings-nav-group-${index}`}>
            <SectionRows {...props} paths={group.paths} />
          </div>
        </div>
      ))}
      <div className="pt-2.5">
        <button
          type="button"
          // Among the sections for the arrow keys.
          data-settings-section="advanced"
          aria-expanded={advanced.open}
          aria-controls={advanced.open ? "settings-nav-advanced" : undefined}
          className={ROW}
          onClick={advanced.toggle}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-(--sidebar-icon-color) transition-transform duration-150 motion-reduce:transition-none",
              advanced.open && "rotate-90",
            )}
          />
          <span className="truncate">{m(ADVANCED)}</span>
        </button>
        {advanced.open ? (
          <div id="settings-nav-advanced" role="group" aria-label={m(ADVANCED)} className="pt-0.75">
            <SectionRows {...props} paths={sections.advanced} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SectionRows({
  paths,
  labels,
  icons,
  activePath,
  onOpen,
  onPreload,
}: SettingsSectionsProps & { readonly paths: ReadonlyArray<SettingsPath> }) {
  const m = useMessages();
  return (
    <ul className="flex flex-col gap-0.75">
      {paths.map((to) => {
        const Icon = icons[to];
        return (
          <li key={to}>
            <button
              type="button"
              data-settings-section={to}
              aria-current={isAt(activePath, to) ? "page" : undefined}
              className={ROW}
              onPointerEnter={() => onPreload(to)}
              onFocus={() => onPreload(to)}
              onClick={() => onOpen(to)}
            >
              <Icon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
              <span className="truncate">{m(labels[to])}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
