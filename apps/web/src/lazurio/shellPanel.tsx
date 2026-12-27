import { useLocation, useRouter } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import {
  ChevronDownIcon,
  EllipsisIcon,
  HouseIcon,
  LayoutGridIcon,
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

import {
  isAppModalPage,
  isSidebarUtilityPage,
  useNavigateToMainApp,
} from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SidebarMenuButton, useSidebarMobile } from "~/components/ui/sidebar";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn } from "~/lib/utils";
import { closeBuddyWindow } from "./buddyWindow";
import {
  closeCoordinator,
  openCoordinator,
  useCoordinator,
  useCoordinatorSign,
} from "./coordinator";
import { CoordinatorIcon } from "./CoordinatorFigure";
import { hostedScreens, screenAt, shellDrawsScreens } from "./screens";
import { ENVIRONMENT_SETTINGS } from "./settings";
import { closeShellMore } from "./shellMore";
import { ShellPanel } from "./shellPanelState";

interface ShellProfileElement extends HTMLElement {
  show?: () => void;
  showEnvironments?: () => boolean;
}

// The shell draws in Chat's colors through the roles its version 1 already offers.
export const SHELL_COLORS = {
  "--lazurio-surface": "transparent",
  "--lazurio-ink": "var(--foreground)",
  "--lazurio-ink-muted": "var(--muted-foreground)",
  "--lazurio-line": "var(--border)",
  "--lazurio-hover": "var(--accent)",
  "--lazurio-raised": "var(--popover)",
  "--lazurio-focus": "var(--ring)",
} as CSSProperties;
// A screen fills the main area, so it paints that area's background.
const SCREEN_COLORS = {
  ...SHELL_COLORS,
  "--lazurio-surface": "var(--background)",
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
  readonly name: "lazurio-tools" | "lazurio-profile" | "lazurio-environment" | "lazurio-screen";
  readonly layout?: "rows" | "tiles" | "row" | "icon" | "none";
  readonly screens?: string | undefined;
  readonly current?: string | undefined;
  readonly screen?: string;
  readonly at?: string | undefined;
  /** Chat takes a message that the screen prepares. */
  readonly compose?: boolean;
  readonly "onlazurio-navigate"?: (event: ShellNavigateEvent) => void;
  readonly "onlazurio-screen"?: (event: ShellScreenEvent) => void;
  readonly className?: string;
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
    style: name === "lazurio-screen" ? SCREEN_COLORS : SHELL_COLORS,
  });
}

/** The shell's tools. Those that Chat can show itself lead to Chat's own addresses. */
export function ShellTools({
  layout,
  className,
}: {
  readonly layout: "rows" | "tiles";
  readonly className?: string;
}) {
  const router = useRouter();
  const current = useLocation({ select: ({ pathname }) => screenAt(pathname) });
  const screens = hostedScreens();
  return (
    <ShellElement
      name="lazurio-tools"
      layout={layout}
      className={cn("block", className)}
      screens={screens}
      current={screens && current}
      onlazurio-navigate={(event) => {
        const screen = screenAt(event.detail.href);
        if (screen === undefined) return;
        event.preventDefault();
        void router.navigate({ to: "/lazurio/$screen", params: { screen } });
      }}
    />
  );
}

function useShellPhone() {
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

/** Attributes for the app layout, whose classes make room for the navigation and hide the chat under More and the Coordinator. */
export function useShellPhoneLayout() {
  const { shown, more } = useShellPhone();
  const { phone, covers } = useCoordinator();
  const keyboardOpen = useSoftwareKeyboardOpen();
  return {
    "data-shell-navigation": shown && !keyboardOpen ? "" : undefined,
    "data-shell-more": more || (phone && covers) ? "" : undefined,
  };
}

/** Leads to the chat, whatever covers it. */
export function useGoHome() {
  const router = useRouter();
  const navigateToMainApp = useNavigateToMainApp();
  const utilityPage = useLocation({ select: ({ pathname }) => isSidebarUtilityPage(pathname) });
  return () => {
    closeCoordinator();
    if (utilityPage) void navigateToMainApp();
    else closeShellMore(router);
  };
}

function useDestinations() {
  const gt = useGT();
  const router = useRouter();
  const panel = use(ShellPanel);
  const { more } = useShellPhone();
  const goHome = useGoHome();
  const coordinator = useCoordinator();
  const coordinatorLabel = useCoordinatorSign().label;
  const utilityPage = useLocation({ select: ({ pathname }) => isSidebarUtilityPage(pathname) });
  // The tools under More lead to the screens.
  const screenPage = useLocation({ select: ({ pathname }) => screenAt(pathname) !== undefined });
  return [
    {
      id: "home",
      label: gt`Home`,
      Icon: HouseIcon,
      current: !more && !utilityPage && !coordinator.open,
      open: goHome,
    },
    ...(coordinator.ref
      ? [
          {
            id: "coordinator",
            label: coordinatorLabel,
            Icon: CoordinatorIcon,
            current: coordinator.open,
            open: () => openCoordinator({ focus: false }),
          },
        ]
      : []),
    {
      id: "more",
      label: gt`More`,
      Icon: LayoutGridIcon,
      current: (more || screenPage) && !coordinator.open,
      open: () => {
        closeCoordinator();
        if (more || panel === null) return;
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

/** Tools in the wide sidebar, Home and More in the phone's drawer. */
export function ShellNavigation() {
  const { isMobile } = useSidebarMobile();
  if (use(ShellPanel) === null) return null;
  return isMobile ? <DrawerDestinations /> : <ShellTools layout="rows" className="mb-2" />;
}

function DrawerDestinations() {
  const { setOpenMobile } = useSidebarMobile();
  return (
    <div className="mb-2 flex flex-col border-b border-sidebar-border pb-2">
      {useDestinations().map(({ id, label, Icon, current, open }) => (
        <SidebarMenuButton
          key={id}
          size="lg"
          type="button"
          aria-current={current ? "page" : undefined}
          onClick={() => {
            setOpenMobile(false);
            open();
          }}
        >
          <Icon />
          <span>{label}</span>
        </SidebarMenuButton>
      ))}
    </div>
  );
}

/** The person's menu. The Settings of the Environment in it are a section of Chat's own. */
function ShellAccount({
  onLeave,
  ...props
}: {
  readonly layout: "row" | "icon" | "none";
  readonly className?: string;
  readonly ref?: Ref<ShellProfileElement>;
  readonly onLeave?: () => void;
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
        onLeave?.();
        void router.navigate({ to: ENVIRONMENT_SETTINGS });
      }}
    />
  );
}

/** The account in the sidebar's footer. */
export function ShellProfile() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  if (use(ShellPanel) === null) return null;
  return (
    <ShellAccount
      layout={isMobile ? "icon" : "row"}
      className={isMobile ? "block shrink-0" : "block w-full"}
      onLeave={() => setOpenMobile(false)}
    />
  );
}

/** Names the page's Environment and opens the picker that the given profile offers too. */
function ShellEnvironment({
  profile,
  className,
}: {
  readonly profile: RefObject<ShellProfileElement | null>;
  readonly className?: string;
}) {
  const gt = useGT();
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-haspopup="dialog"
      className={cn("min-w-0 shrink", className)}
      onClick={(event) => {
        // Safari focuses no button on a tap, and the picker gives the focus back to what had it.
        event.currentTarget.focus({ preventScroll: true });
        profile.current?.showEnvironments?.();
      }}
    >
      {/* The shell draws the name. Until it knows one, the button says what it is for. */}
      <ShellElement name="lazurio-environment" className="text-sm">
        {gt`Environment`}
      </ShellElement>
      <ChevronDownIcon />
    </Button>
  );
}

/** The phone's bottom navigation and the tools it opens over the chat. */
export function ShellPhone() {
  const { isMobile } = useSidebarMobile();
  const { shown, more } = useShellPhone();
  return isMobile && shown ? <PhoneNavigation more={more} /> : null;
}

function PhoneNavigation({ more }: { readonly more: boolean }) {
  const gt = useGT();
  const keyboardOpen = useSoftwareKeyboardOpen();
  const destinations = useDestinations();
  const profile = useRef<ShellProfileElement>(null);
  return (
    <>
      {more ? (
        <section
          aria-label={gt`More`}
          className="fixed inset-x-0 top-0 bottom-(--shell-navigation-height,0px) z-20 flex flex-col bg-background pt-safe"
        >
          <div className="grid h-(--workspace-topbar-height) shrink-0 grid-cols-[2.75rem_1fr_2.75rem] items-center px-2">
            <ShellEnvironment
              profile={profile}
              className="col-start-2 max-w-full justify-self-center"
            />
            <ShellAccount layout="icon" className="block" ref={profile} />
          </div>
          <ShellTools layout="tiles" className="min-h-0 flex-1 overflow-y-auto p-4" />
        </section>
      ) : null}
      {keyboardOpen ? null : (
        <nav
          aria-label={gt`Bottom navigation`}
          className="fixed inset-x-0 bottom-0 z-20 flex h-(--shell-navigation-height) justify-center gap-4 bg-background pt-1 pb-safe"
        >
          {destinations.map(({ id, label, Icon, current, open }) => (
            <Button
              key={id}
              size="xl-pill"
              variant={current ? "secondary" : "ghost"}
              className="w-16"
              aria-label={label}
              aria-current={current ? "page" : undefined}
              onClick={() => {
                // Buddy's window would cover the page.
                closeBuddyWindow();
                open();
              }}
            >
              <Icon />
            </Button>
          ))}
        </nav>
      )}
    </>
  );
}

/** Whether the chat header is the phone's, which names the Environment in place of the thread. */
export function useShellPhoneHeader() {
  const isMobile = useMediaQuery("max-md");
  return use(ShellPanel) !== null && isMobile;
}

/**
 * The Environment in the phone's chat header and the menu beside it, with the chat's own items
 * first. With the drawer closed, both reach the shell through one profile that draws no button.
 */
export function ShellPhoneHeader({
  optionsRef,
  children,
}: {
  readonly optionsRef: RefObject<HTMLButtonElement | null>;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const profile = useRef<ShellProfileElement>(null);
  return (
    <>
      <div className="-ml-1.5 flex min-w-0 flex-1 justify-center">
        <ShellEnvironment profile={profile} />
      </div>
      <Menu>
        <MenuTrigger
          ref={optionsRef}
          render={<Button variant="ghost" size="icon-sm" aria-label={gt`Chat options`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup
          align="end"
          className="max-w-72"
          // The chosen item goes away with the menu, so what it opens gives the focus back here.
          onClickCapture={() => optionsRef.current?.focus({ preventScroll: true })}
        >
          {children}
          <MenuItem onClick={() => profile.current?.show?.()}>
            <UserRoundIcon />
            {gt`Profile`}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <ShellAccount layout="none" ref={profile} />
    </>
  );
}
