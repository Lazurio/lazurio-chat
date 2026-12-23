import { useLocation, useRouter } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import { EllipsisIcon, HouseIcon, LayoutGridIcon, UserRoundIcon } from "lucide-react";
import { createElement, use, useRef, type CSSProperties, type Ref } from "react";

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
import { closeShellMore } from "./shellMore";
import { ShellPanel } from "./shellPanelState";

interface ShellProfileElement extends HTMLElement {
  show?: () => void;
}

// The shell draws in Chat's colors through the roles its version 1 already offers.
const SHELL_COLORS = {
  "--lazurio-surface": "transparent",
  "--lazurio-ink": "var(--foreground)",
  "--lazurio-ink-muted": "var(--muted-foreground)",
  "--lazurio-line": "var(--border)",
  "--lazurio-hover": "var(--accent)",
  "--lazurio-raised": "var(--popover)",
  "--lazurio-focus": "var(--ring)",
} as CSSProperties;

// The shell decides what each element offers and where it leads. Chat only places it.
function ShellElement(props: {
  readonly name: "lazurio-tools" | "lazurio-profile" | "lazurio-environment";
  readonly layout?: "rows" | "tiles" | "row" | "icon" | "none";
  readonly className?: string;
  readonly ref?: Ref<ShellProfileElement>;
}) {
  const { name, ...attributes } = props;
  const lang = useLocale();
  // A new connection gets new elements, so nothing pending outlives lost access.
  return createElement(name, {
    ...attributes,
    key: use(ShellPanel),
    lang,
    style: SHELL_COLORS,
  });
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

/** Attributes for the app layout, whose classes make room for the navigation and hide the chat under More. */
export function useShellPhoneLayout() {
  const { shown, more } = useShellPhone();
  const keyboardOpen = useSoftwareKeyboardOpen();
  return {
    "data-shell-navigation": shown && !keyboardOpen ? "" : undefined,
    "data-shell-more": more ? "" : undefined,
  };
}

function useDestinations() {
  const gt = useGT();
  const router = useRouter();
  const panel = use(ShellPanel);
  const { more } = useShellPhone();
  const navigateToMainApp = useNavigateToMainApp();
  const utilityPage = useLocation({ select: ({ pathname }) => isSidebarUtilityPage(pathname) });
  return [
    {
      label: gt`Home`,
      Icon: HouseIcon,
      current: !more && !utilityPage,
      open: () => {
        if (utilityPage) void navigateToMainApp();
        else closeShellMore(router);
      },
    },
    {
      label: gt`More`,
      Icon: LayoutGridIcon,
      current: more,
      open: () => {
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
  return isMobile ? (
    <DrawerDestinations />
  ) : (
    <ShellElement name="lazurio-tools" layout="rows" className="mb-2 block" />
  );
}

function DrawerDestinations() {
  const { setOpenMobile } = useSidebarMobile();
  return (
    <div className="mb-2 flex flex-col border-b border-sidebar-border pb-2">
      {useDestinations().map(({ label, Icon, current, open }) => (
        <SidebarMenuButton
          key={label}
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

/** The account in the sidebar's footer. */
export function ShellProfile() {
  const { isMobile } = useSidebarMobile();
  if (use(ShellPanel) === null) return null;
  return (
    <ShellElement
      name="lazurio-profile"
      layout={isMobile ? "icon" : "row"}
      className={isMobile ? "block shrink-0" : "block w-full"}
    />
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
  return (
    <>
      {more ? (
        <section
          aria-label={gt`More`}
          className="fixed inset-x-0 top-0 bottom-(--shell-navigation-height,0px) z-20 flex flex-col bg-background pt-safe"
        >
          <div className="grid h-(--workspace-topbar-height) shrink-0 grid-cols-[2.75rem_1fr_2.75rem] items-center px-2">
            <ShellElement
              name="lazurio-environment"
              className="col-start-2 truncate text-center text-sm font-medium"
            />
            <ShellElement name="lazurio-profile" layout="icon" className="block" />
          </div>
          <ShellElement
            name="lazurio-tools"
            layout="tiles"
            className="block min-h-0 flex-1 overflow-y-auto p-4"
          />
        </section>
      ) : null}
      {keyboardOpen ? null : (
        <nav
          aria-label={gt`Bottom navigation`}
          className="fixed inset-x-0 bottom-0 z-20 flex h-(--shell-navigation-height) justify-center gap-4 bg-background pt-1 pb-safe"
        >
          {destinations.map(({ label, Icon, current, open }) => (
            <Button
              key={label}
              size="xl-pill"
              variant={current ? "secondary" : "ghost"}
              className="w-16"
              aria-label={label}
              aria-current={current ? "page" : undefined}
              onClick={open}
            >
              <Icon />
            </Button>
          ))}
        </nav>
      )}
    </>
  );
}

/** The phone header's menu, where the closed drawer leaves the profile reachable. */
export function ShellChatOptions() {
  const gt = useGT();
  const isMobile = useMediaQuery("max-md");
  const profile = useRef<ShellProfileElement>(null);
  if (use(ShellPanel) === null || !isMobile) return null;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={gt`Chat options`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => profile.current?.show?.()}>
            <UserRoundIcon />
            {gt`Profile`}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <ShellElement name="lazurio-profile" layout="none" ref={profile} />
    </>
  );
}
