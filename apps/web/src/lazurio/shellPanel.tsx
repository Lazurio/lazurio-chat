import { useLocation, useRouter } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  HouseIcon,
  LayoutGridIcon,
  PanelBottomIcon,
  PanelRightIcon,
  SquareMenuIcon,
  SquarePenIcon,
  UserRoundIcon,
} from "lucide-react";
import {
  createElement,
  use,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";

import type { PanelLayoutControlsProps } from "~/components/chat/PanelLayoutControls";
import {
  isAppModalPage,
  isSidebarUtilityPage,
  useNavigateToMainApp,
} from "~/components/sidebar/mainAppLocation";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import { PHONE_MEDIA_QUERY, useMediaQuery } from "~/hooks/useMediaQuery";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn } from "~/lib/utils";
import { ApprovalsRow } from "./ApprovalsSidebarItem";
import { isHomeDraftOpen } from "~/homeDraft";
import { closeBuddyWindow } from "./buddyWindow";
import styles from "./phone.module.css";
import { PhoneOption, PhoneOptions } from "./PhoneOptions";
import { hostedScreens, screenAt, shellDrawsScreens } from "./screens";
import { ENVIRONMENT_SETTINGS } from "./settings";
import { closeShellMore, forgetMoreTile } from "./shellMore";
import { ShellPanel } from "./shellPanelState";
import { UsageRing } from "./UsageRing";

export interface ShellProfileElement extends HTMLElement {
  show?: () => void;
  showEnvironments?: () => boolean;
}

// The shell draws in Chat's colors through the roles its version 1 already offers.
export const SHELL_COLORS = {
  "--lazurio-surface": "transparent",
  "--lazurio-ink": "var(--foreground)",
  "--lazurio-ink-muted": "var(--muted-foreground)",
  "--lazurio-line": "var(--border)",
  "--lazurio-hover": "var(--sidebar-row-hover)",
  "--lazurio-selected": "var(--sidebar-row-active)",
  "--lazurio-raised": "var(--popover)",
  "--lazurio-focus": "var(--ring)",
} as CSSProperties;
// A screen fills the main area, so it paints that area's background.
const SCREEN_COLORS = {
  ...SHELL_COLORS,
  "--lazurio-surface": "var(--background)",
} as CSSProperties;

// The picture behind the header is dark in every theme. The menu over it keeps Chat's colors.
const BACKDROP_COLORS = {
  ...SHELL_COLORS,
  "--lazurio-ink": "white",
  "--lazurio-ink-muted": "white",
  "--lazurio-overlay-ink": "var(--popover-foreground)",
} as CSSProperties;

/** A link of the shell to an address of the page's own origin, before the browser follows it. */
type ShellNavigateEvent = CustomEvent<{ readonly href: string }>;
/** What a screen of the Platform asks of the page around it. */
export type ShellScreenEvent = CustomEvent<
  | { readonly kind: "navigate"; readonly at: string }
  | { readonly kind: "compose"; readonly text: string }
  | { readonly kind: "close" }
>;

// The shell decides what each element offers and where it leads. Chat only places it.
export function ShellElement(props: {
  readonly name:
    | "lazurio-tools"
    | "lazurio-profile"
    | "lazurio-product"
    | "lazurio-environment"
    | "lazurio-screen";
  readonly layout?: "rows" | "tiles" | "row" | "icon" | "none" | "place" | "switch" | undefined;
  readonly screens?: string | undefined;
  readonly current?: string | undefined;
  /** Chat has the switch to Lazurio Bots, so the tools need no row for them. */
  readonly product?: boolean;
  /** The product that the switch stands in. */
  readonly active?: "chat";
  readonly screen?: string;
  readonly at?: string | undefined;
  /** Chat takes a message that the screen prepares. */
  readonly compose?: boolean;
  /** Chat shows itself as on a phone. The screen cannot tell it from the width of its frame. */
  readonly phone?: boolean;
  /** The screen is one part of a page: without margins, and as tall as what it shows. */
  readonly fit?: boolean;
  readonly "onlazurio-navigate"?: (event: ShellNavigateEvent) => void;
  readonly "onlazurio-screen"?: (event: ShellScreenEvent) => void;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly children?: ReactNode;
  readonly ref?: Ref<ShellProfileElement> | undefined;
}) {
  const { name, ...attributes } = props;
  const lang = useLocale();
  // A new connection gets new elements, so nothing pending outlives lost access.
  return createElement(name, {
    ...attributes,
    key: use(ShellPanel),
    lang,
    style: props.style ?? (name === "lazurio-screen" ? SCREEN_COLORS : SHELL_COLORS),
  });
}

// Tiles stand on a color of their own, which Chat's tiles beside them share.
const TILE_COLORS = {
  ...SHELL_COLORS,
  "--lazurio-raised": "var(--phone-tile)",
} as CSSProperties;

/** The shell's tools. Those that Chat can show itself lead to Chat's own addresses. */
export function ShellTools({
  layout,
  className,
  children,
}: {
  readonly layout: "rows" | "tiles";
  readonly className?: string;
  /** Chat's own tiles, for a shell that takes them. */
  readonly children?: ReactNode;
}) {
  const router = useRouter();
  const current = useLocation({ select: ({ pathname }) => screenAt(pathname) });
  const screens = hostedScreens();
  return (
    <ShellElement
      name="lazurio-tools"
      layout={layout}
      className={cn("block", className)}
      {...(layout === "tiles" ? { style: TILE_COLORS } : {})}
      screens={screens}
      current={screens && current}
      product={shellSwitchesProducts()}
      onlazurio-navigate={(event) => {
        const screen = screenAt(event.detail.href);
        if (screen === undefined) return;
        event.preventDefault();
        void router.navigate({ to: "/lazurio/$screen", params: { screen } });
      }}
    >
      {children}
    </ShellElement>
  );
}

/** Whether the loaded shell has the switch between Lazurio Chat and Lazurio Bots. */
const shellSwitchesProducts = () => customElements.get("lazurio-product") !== undefined;

/** Whether it also says where the person is, with the name of Chat apart. */
const shellSaysPlace = () =>
  (
    customElements.get("lazurio-product") as
      | { readonly layouts?: ReadonlyArray<string> }
      | undefined
  )?.layouts?.includes("place") === true;

/** Whether the sidebar's header says so, which takes two lines. */
export const useShellPlace = () => use(ShellPanel) !== null && shellSaysPlace();

/**
 * Where the person is, in the sidebar's header: the Organization and under it the Environment, whose
 * press opens the list of Environments. An older shell has the name of Chat there, with a switch to
 * Lazurio Bots. Without the panel the given name stays.
 */
export function ShellProduct({
  onBackdrop,
  className,
  children,
}: {
  readonly onBackdrop: boolean;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  if (use(ShellPanel) === null || !shellSwitchesProducts()) return children;
  return (
    <ShellElement
      name="lazurio-product"
      active="chat"
      layout={shellSaysPlace() ? "place" : undefined}
      className={className}
      {...(onBackdrop ? { style: BACKDROP_COLORS } : {})}
      onlazurio-navigate={(event) => openHomeDraft(event, router)}
    />
  );
}

/** The name of Chat with the switch to Lazurio Bots, under where the person is. Without Bots it takes no room. */
export function ShellProductSwitch() {
  const router = useRouter();
  const { isMobile } = useSidebarMobile();
  const place = useShellPlace();
  // A phone has the Bots under More.
  if (!place || isMobile) return null;
  return (
    <ShellElement
      name="lazurio-product"
      active="chat"
      layout="switch"
      className="mx-4.5 block shrink-0"
      onlazurio-navigate={(event) => openHomeDraft(event, router)}
    />
  );
}

function openHomeDraft(event: ShellNavigateEvent, router: ReturnType<typeof useRouter>) {
  event.preventDefault();
  // Home would replace itself with this same draft, leaving a duplicate Back stop.
  if (!isHomeDraftOpen(router)) void router.navigate({ to: "/" });
}

/** Whether the phone has its bottom navigation here, and More open over the page. */
export function useShellPhone() {
  const panel = use(ShellPanel);
  const { shown, more } = useLocation({
    select: ({ pathname, state }) => ({
      shown: panel !== null && !isAppModalPage(pathname),
      more: panel !== null && state.shellMore === panel,
    }),
    structuralSharing: true,
  });
  return { shown, more: shown && more };
}

/** Attributes for the app layout, whose classes make room for the navigation and hide the chat under More. */
export function useShellPhoneLayout() {
  const { shown, more } = useShellPhone();
  const keyboardOpen = useSoftwareKeyboardOpen();
  return {
    "data-shell-phone": use(ShellPanel) !== null ? "" : undefined,
    "data-shell-navigation": shown && !keyboardOpen ? "" : undefined,
    "data-shell-more": more ? "" : undefined,
  };
}

/**
 * Leads to the chat, from More that lies over it as well as from another page. Buddy's window would
 * cover it, so it closes first.
 */
function useOpenHome() {
  const router = useRouter();
  const navigateToMainApp = useNavigateToMainApp();
  const utilityPage = useLocation({ select: ({ pathname }) => isSidebarUtilityPage(pathname) });
  return () => {
    closeBuddyWindow();
    if (utilityPage) void navigateToMainApp();
    else closeShellMore(router);
  };
}

/** Where the phone's navigation leads. */
export function useDestinations() {
  const gt = useGT();
  const router = useRouter();
  const panel = use(ShellPanel);
  const { more } = useShellPhone();
  const openHome = useOpenHome();
  const utilityPage = useLocation({ select: ({ pathname }) => isSidebarUtilityPage(pathname) });
  // The tiles under More lead to the screens and to Approvals.
  const underMore = useLocation({
    select: ({ pathname }) => screenAt(pathname) !== undefined || pathname === "/approvals",
  });
  return [
    {
      key: "home",
      label: gt`Home`,
      Icon: HouseIcon,
      current: !more && !utilityPage,
      open: openHome,
    },
    {
      key: "more",
      label: gt`More`,
      Icon: LayoutGridIcon,
      current: more || underMore,
      open: () => {
        closeBuddyWindow();
        if (more || panel === null) return;
        forgetMoreTile();
        // An entry of its own, so Back closes it and returning from an app finds it again.
        void router.navigate({
          to: ".",
          search: true,
          hash: true,
          state: (state) => ({ ...state, shellMore: panel }),
          resetScroll: false,
        });
      },
    },
  ];
}

/** Tools in the wide sidebar. The phone's has its own top (PhoneDrawer.tsx). */
export function ShellNavigation() {
  const { isMobile } = useSidebarMobile();
  if (use(ShellPanel) === null || isMobile) return null;
  return (
    <div className="mb-3 flex flex-col">
      <ShellTools layout="rows" />
      <ApprovalsRow />
    </div>
  );
}

/** The person's menu. The Settings of the Environment in it are a section of Chat's own. */
export function ShellAccount(props: {
  readonly layout: "row" | "none";
  readonly className?: string;
  readonly ref?: Ref<ShellProfileElement>;
}) {
  const router = useRouter();
  return (
    <ShellElement
      {...props}
      name="lazurio-profile"
      screens={shellDrawsScreens() ? JSON.stringify({ settings: ENVIRONMENT_SETTINGS }) : undefined}
      onlazurio-navigate={(event) => {
        if (event.detail.href !== ENVIRONMENT_SETTINGS) return;
        event.preventDefault();
        void router.navigate({ to: ENVIRONMENT_SETTINGS });
      }}
    />
  );
}

/**
 * Whether the wide sidebar's footer is the panel's: the account, whose menu leads to Chat's Settings,
 * and Usage. An older shell keeps its Settings elsewhere, so Chat's own row of icons stays with it.
 */
export function useShellFooter() {
  const { isMobile } = useSidebarMobile();
  return use(ShellPanel) !== null && !isMobile && shellDrawsScreens();
}

/**
 * The account in the sidebar's footer, and Usage at the end of its row. The shell may put a card
 * above that row: it takes the whole width, because the shell reads how much Usage leaves aside.
 */
export function ShellProfile() {
  const shellFooter = useShellFooter();
  const [hiddenEntries] = useHiddenNavigationEntries();
  if (use(ShellPanel) === null) return null;
  const usage = shellFooter && !hiddenEntries.includes("usage");
  return (
    <div
      className={cn(
        "flex items-end border-t border-sidebar-border pt-1",
        usage &&
          "[--lazurio-profile-aside:1.875rem] pointer-coarse:[--lazurio-profile-aside:2.875rem]",
      )}
    >
      <ShellAccount layout="row" className="block min-w-0 flex-1" />
      {usage ? (
        // As tall as the shell draws the account's row.
        <div className="flex h-[55px] w-(--lazurio-profile-aside) shrink-0 items-center justify-end">
          <UsageRing />
        </div>
      ) : null}
    </div>
  );
}

/** Names the page's Environment and opens the picker that the given profile offers too. */
function ShellEnvironment({
  profile,
}: {
  readonly profile: RefObject<ShellProfileElement | null>;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className={styles.environment}
      onClick={(event) => {
        // Safari focuses no button on a tap, and the picker gives the focus back to what had it.
        event.currentTarget.focus({ preventScroll: true });
        profile.current?.showEnvironments?.();
      }}
    >
      {/* The shell draws the name. Until it knows one, the button says what it is for. */}
      <ShellElement name="lazurio-environment">{gt`Environment`}</ShellElement>
      <ChevronDownIcon />
    </button>
  );
}

/** Whether the chat header is the phone's, which names the Environment in place of the thread. */
export function useShellPhoneHeader() {
  const isMobile = useMediaQuery(PHONE_MEDIA_QUERY);
  return use(ShellPanel) !== null && isMobile;
}

/** Opens the phone's sidebar. It is fixed over the header, so every page has the same one. */
export function ShellSidebarButton({ onOpen }: { readonly onOpen?: () => void }) {
  const gt = useGT();
  const { setOpenMobile } = useSidebarMobile();
  const open = onOpen ?? (() => setOpenMobile(true));
  return (
    <button
      type="button"
      data-sidebar="trigger"
      aria-label={gt`Toggle main sidebar`}
      aria-haspopup="dialog"
      className={cn(styles.round, styles.sidebarButton)}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        open();
      }}
    >
      <TwoLinesIcon />
    </button>
  );
}

function TwoLinesIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
    >
      <path d="M4 9h16M4 15h10" />
    </svg>
  );
}

/**
 * The phone's header: the Environment and the options beside it, the page's own first. It covers
 * the header it is placed in. Both reach the shell through one profile that draws no button.
 */
export function ShellPhoneHeader({
  title,
  optionsRef,
  children,
}: {
  readonly title: string;
  readonly optionsRef: RefObject<HTMLButtonElement | null>;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const profile = useRef<ShellProfileElement>(null);
  return (
    <div className={styles.header}>
      <span />
      <ShellEnvironment profile={profile} />
      <PhoneOptions title={title} buttonRef={optionsRef}>
        {children}
        <PhoneOption Icon={UserRoundIcon} onSelect={() => profile.current?.show?.()}>
          {gt`Profile`}
        </PhoneOption>
      </PhoneOptions>
      <ShellAccount layout="none" ref={profile} />
    </div>
  );
}

/** What the header of a wide window has buttons for: a new chat and the panels around it. */
export function ShellChatOptions({
  onNewThread,
  panels,
}: {
  readonly onNewThread: (() => void) | undefined;
  readonly panels: PanelLayoutControlsProps;
}) {
  const gt = useGT();
  return (
    <>
      {onNewThread ? (
        <PhoneOption Icon={SquarePenIcon} onSelect={onNewThread}>
          {gt`New Chat`}
        </PhoneOption>
      ) : null}
      <PhoneOption Icon={SquareMenuIcon} onSelect={panels.onToggleThreadPanel}>
        {gt`Thread details`}
      </PhoneOption>
      {panels.terminalAvailable ? (
        <PhoneOption
          Icon={PanelBottomIcon}
          pressed={panels.terminalOpen}
          onSelect={panels.onToggleTerminal}
        >
          {gt`Terminal`}
        </PhoneOption>
      ) : null}
      {panels.rightPanelAvailable ? (
        <PhoneOption Icon={PanelRightIcon} onSelect={panels.onToggleRightPanel}>
          {gt`Right panel`}
        </PhoneOption>
      ) : null}
    </>
  );
}

/** The phone's header of a page outside Chat. */
export function ShellPageHeader({ children }: { readonly children?: ReactNode }) {
  const gt = useGT();
  const optionsRef = useRef<HTMLButtonElement>(null);
  const openHome = useOpenHome();
  return (
    <ShellPhoneHeader title={gt`Page options`} optionsRef={optionsRef}>
      <PhoneOption Icon={ArrowLeftIcon} onSelect={openHome}>
        <T>Back to Chat</T>
      </PhoneOption>
      {children}
    </ShellPhoneHeader>
  );
}

/**
 * The same header for a page that opens over the others and covers the sidebar button: it brings
 * its own, which closes the page first. Draws nothing in a wide window.
 */
export function ShellModalHeader({ onClose }: { readonly onClose: () => void }) {
  const { setOpenMobile } = useSidebarMobile();
  const toSidebar = useRef(false);
  // The page gives the focus back while it closes, so the sidebar takes it only after that.
  const openSidebarAfter = () => () => {
    if (toSidebar.current) setOpenMobile(true);
  };
  if (!useShellPhoneHeader()) return null;
  return (
    <div ref={openSidebarAfter} className={styles.modalHeader}>
      <ShellSidebarButton
        onOpen={() => {
          toSidebar.current = true;
          onClose();
        }}
      />
      <ShellPageHeader />
    </div>
  );
}
