import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { type ComponentType, type KeyboardEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { PANEL_GROUND, type OpenPanelScreen } from "./panelScreens";
import { ScreenView } from "./ScreenView";
import { useSharedBrowserProfiles } from "./sharedBrowser";

/** One thing that the panel can open, as T3's panel lists it. */
interface NewTabAction {
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly shortcut: string;
  readonly available: boolean;
  readonly disabledReason: string;
  readonly onPreload?: () => void;
  readonly onClick: () => void;
}

// By their letters, which stay when a surface gets another name.
const BROWSER = "B";
const APPS = "O";
const QUICK = [BROWSER, "T", "F", "D"];

/** The option an arrow leads to: two by two through the quick choices, then More, the last one. */
function arrowTarget(key: string, index: number, count: number) {
  // A Lazurio Environment may hide the terminal, and the quick choices are then one fewer.
  const more = count - 1;
  const quick = index >= 0 && index < more;
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowDown":
      return (quick ? Math.min(index + 2, more) : index + 1) % count;
    case "ArrowLeft":
      return (Math.max(index, 0) - 1 + count) % count;
    case "ArrowUp":
      return (Math.max(index, 0) - (quick ? 2 : 1) + count) % count;
    default:
      return null;
  }
}

/** Moves the focus between the options. Keys of a menu opened from here bubble through too. */
function moveWithArrows(event: KeyboardEvent<HTMLElement>) {
  const { currentTarget, target, key } = event;
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (!currentTarget.contains(target as Node)) return;
  const options = [...currentTarget.querySelectorAll<HTMLElement>("[data-new-tab-option]")];
  const next = arrowTarget(key, options.indexOf(target as HTMLElement), options.length);
  if (next === null) return;
  event.preventDefault();
  options[next]?.focus();
}

/**
 * The empty panel and its New tab: four quick choices, the Platform's Apps and everything else
 * under More.
 */
export function NewTab({
  actions,
  shortcutKeys,
  actionForKey,
  environmentId,
  browserProfiles,
  onAddBrowserInProfile,
  onOpenScreen,
}: {
  readonly actions: ReadonlyArray<NewTabAction>;
  /** The letters that work now, for the composer to leave alone. */
  readonly shortcutKeys: string | undefined;
  readonly actionForKey: (event: globalThis.KeyboardEvent) => { onClick: () => void } | null;
  readonly environmentId: EnvironmentId | null;
  readonly browserProfiles: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly onAddBrowserInProfile: (profileId: string) => void;
  readonly onOpenScreen: OpenPanelScreen | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const sharedProfiles = useSharedBrowserProfiles(environmentId);
  const profiles = sharedProfiles ?? browserProfiles;
  const [moreOpen, setMoreOpen] = useState(false);
  const quick = QUICK.flatMap((letter) => actions.filter(({ shortcut }) => shortcut === letter));
  const more = actions.filter((action) => !quick.includes(action));
  // Apps are among the actions only while the Platform can draw its screens.
  const showsApps = actions.some(({ shortcut }) => shortcut === APPS);
  const hasProfiles = (action: NewTabAction) =>
    action.shortcut === BROWSER && action.available && profiles.length > 1;

  return (
    <div
      data-workspace-focus-default
      data-surface-launcher-keys={shortcutKeys}
      tabIndex={0}
      onKeyDown={moveWithArrows}
      role="group"
      aria-label={gt`New tab`}
      className={cn(
        PANEL_GROUND,
        "scrollbar-gutter-both @container flex min-h-0 flex-1 flex-col overflow-y-auto outline-none",
      )}
    >
      <div className="mx-auto w-full max-w-257 shrink-0 px-4 pt-5.5 @2xl:px-6">
        <div className="grid grid-cols-2 gap-2">
          {quick.map((action) => (
            <div key={action.shortcut} className="relative">
              <QuickChoice
                action={action}
                label={messages(action.label)}
                hasProfiles={hasProfiles(action)}
              />
              {hasProfiles(action) ? (
                <BrowserProfiles
                  label={
                    sharedProfiles
                      ? gt`Open browser or incognito window`
                      : gt`Open browser in a profile`
                  }
                  profiles={profiles}
                  onChoose={onAddBrowserInProfile}
                />
              ) : null}
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-end">
          <Menu open={moreOpen} onOpenChange={setMoreOpen}>
            <MenuTrigger
              data-new-tab-option
              render={<Button variant="ghost-muted" size="xs" className="-me-2" />}
            >
              <T context="more actions menu">More</T>
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup
              align="end"
              onKeyDownCapture={(event) => {
                const action = actionForKey(event.nativeEvent);
                if (!action) return;
                event.preventDefault();
                event.stopPropagation();
                setMoreOpen(false);
                action.onClick();
              }}
            >
              {more.map((action) => (
                <MoreItem key={action.shortcut} action={action} label={messages(action.label)} />
              ))}
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {showsApps && onOpenScreen ? (
        // The list brings its own heading and scrolls inside its own frame. In a window too low for it, the tab scrolls.
        <div className="flex min-h-60 flex-1 flex-col">
          <ScreenView screen="apps" at={undefined} onNavigate={(at) => onOpenScreen("apps", at)} />
        </div>
      ) : null}
    </div>
  );
}

function QuickChoice({
  action,
  label,
  hasProfiles,
}: {
  readonly action: NewTabAction;
  readonly label: string;
  /** Leaves room for the button with the profiles, on both sides to keep the label centered. */
  readonly hasProfiles: boolean;
}) {
  const Icon = action.icon;
  const choice = (
    <button
      type="button"
      data-new-tab-option
      aria-disabled={!action.available || undefined}
      aria-keyshortcuts={action.shortcut}
      onPointerEnter={action.available ? action.onPreload : undefined}
      onFocus={action.available ? action.onPreload : undefined}
      onClick={action.available ? action.onClick : undefined}
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- the measures of Lazurio's own look
        "flex h-11 w-full items-center justify-center gap-2 rounded-xl @max-sm:gap-1.5 border border-border bg-card text-[12.5px] font-[450] text-foreground",
        hasProfiles ? "px-7 @max-sm:ps-2" : "px-1.5 @max-sm:px-0.5",
        action.available ? "cursor-pointer hover:bg-accent" : "cursor-default opacity-50",
      )}
    >
      <Icon className="size-[17px] shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
  if (action.available) return choice;
  return <SharedTooltipTrigger render={choice} label={action.disabledReason} disabled={false} />;
}

function BrowserProfiles({
  label,
  profiles,
  onChoose,
}: {
  readonly label: string;
  readonly profiles: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly onChoose: (profileId: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={label}
            className="absolute end-1 top-1/2 -translate-y-1/2"
            size="icon-xs"
            variant="ghost-muted"
          />
        }
      >
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end" sideOffset={6} className="max-w-56">
        {profiles.map((profile) => (
          <MenuItem key={profile.id} onClick={() => onChoose(profile.id)}>
            <span className="min-w-0 truncate" dir={textDirection(profile.name)}>
              {profile.name}
            </span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function MoreItem({ action, label }: { readonly action: NewTabAction; readonly label: string }) {
  const Icon = action.icon;
  const item = (
    <MenuItem
      className={action.available ? undefined : "data-disabled:pointer-events-auto"}
      disabled={!action.available}
      aria-keyshortcuts={action.shortcut}
      onPointerEnter={action.available ? action.onPreload : undefined}
      onFocus={action.available ? action.onPreload : undefined}
      onClick={action.onClick}
    >
      <Icon />
      {label}
      <MenuShortcut>{action.shortcut}</MenuShortcut>
    </MenuItem>
  );
  if (action.available) return item;
  return <SharedTooltipTrigger render={item} label={action.disabledReason} disabled={false} />;
}
