import { Link, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { SearchIcon } from "lucide-react";
import { use, useRef, type ReactNode } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import type { SettingsPath } from "~/components/settings/settingsSearch";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { useApprovalsEntry } from "./ApprovalsSidebarItem";
import styles from "./phone.module.css";
import { DEVICE_SETTINGS, useLazurioSettings } from "./settings";
import { rememberMoreTile, takeMoreTile } from "./shellMore";
import {
  ShellAccount,
  ShellPageHeader,
  ShellTools,
  useDestinations,
  useShellPhone,
  type ShellProfileElement,
} from "./shellPanel";
import { ShellPanel } from "./shellPanelState";
import { TileIcon, TilePaints, type TileIconName } from "./TileIcon";

/** The phone's bottom navigation and the tiles it opens over the chat. */
export function ShellPhone() {
  const { isMobile } = useSidebarMobile();
  const { shown, more } = useShellPhone();
  const keyboardOpen = useSoftwareKeyboardOpen();
  if (!isMobile || !shown) return null;
  return (
    <>
      {more ? <More /> : null}
      {keyboardOpen ? null : <BottomNavigation />}
    </>
  );
}

function BottomNavigation() {
  const gt = useGT();
  return (
    <nav aria-label={gt`Bottom navigation`} className={styles.navigation}>
      {useDestinations().map(({ key, label, Icon, current, open }) => (
        <button
          key={key}
          type="button"
          className={styles.destination}
          aria-label={label}
          aria-current={current ? "page" : undefined}
          onClick={open}
        >
          <span>
            <Icon />
          </span>
        </button>
      ))}
    </nav>
  );
}

/** The link or button of a tile that an event or the memory names, in the shell's element too. */
const tileOf = (event: Event) =>
  event
    .composedPath()
    .find(
      (target): target is HTMLElement =>
        target instanceof HTMLElement && target.matches("a, [data-tile]"),
    );
const tileName = (tile: HTMLElement) => tile.dataset.tile ?? tile.getAttribute("href") ?? "";
const findTile = (section: HTMLElement, name: string) =>
  [section, section.querySelector("lazurio-tools")?.shadowRoot]
    .flatMap((root) => [...(root?.querySelectorAll<HTMLElement>("a, [data-tile]") ?? [])])
    .find((tile) => tileName(tile) === name);

function More() {
  const gt = useGT();
  const router = useRouter();
  // Back from what a tile opened returns to that tile. The shell may draw its own a moment later.
  const focusLeftTile = (section: HTMLElement | null) => {
    const name = section && takeMoreTile(router);
    if (!name) return;
    let frame = 0;
    const attempt = (left: number) => {
      const tile = findTile(section, name);
      if (tile) {
        // Usage can close into the open sidebar, which holds the focus then.
        if (!document.querySelector("[data-mobile=true][data-open]")) tile.focus();
      } else if (left > 0) frame = requestAnimationFrame(() => attempt(left - 1));
    };
    frame = requestAnimationFrame(() => attempt(30));
    return () => cancelAnimationFrame(frame);
  };
  return (
    <section
      ref={focusLeftTile}
      aria-label={gt`More`}
      className={styles.more}
      onClickCapture={({ nativeEvent }) => {
        const tile = tileOf(nativeEvent);
        if (tile) rememberMoreTile(router, tileName(tile));
      }}
    >
      <TilePaints />
      <div className="relative h-(--workspace-topbar-height) shrink-0">
        <ShellPageHeader />
      </div>
      <Tiles />
      <div className={styles.searchBar}>
        <button
          type="button"
          className={styles.search}
          aria-haspopup="dialog"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            openCommandPalette();
          }}
        >
          <SearchIcon />
          <span>{gt`Search`}</span>
        </button>
      </div>
    </section>
  );
}

/**
 * The shell's tiles and Chat's own as one grid. A shell that takes tiles has them as its direct
 * children. An older one leaves them to a grid below its own.
 */
function Tiles() {
  // Read once the shell is ready, and the element defined with it.
  const panel = use(ShellPanel);
  const takesTiles = panel !== null && shellTakesTiles();
  const profile = useRef<ShellProfileElement>(null);
  const ownTiles = <OwnTiles openEnvironments={() => profile.current?.showEnvironments?.()} />;
  return (
    <div className={styles.tiles}>
      <ShellTools layout="tiles">{takesTiles ? ownTiles : null}</ShellTools>
      {takesTiles ? null : <div className={styles.ownTiles}>{ownTiles}</div>}
      <ShellAccount layout="none" ref={profile} />
    </div>
  );
}

const shellTakesTiles = () => {
  const tools: unknown = customElements.get("lazurio-tools");
  return (
    typeof tools === "function" && "supportsTileSlot" in tools && tools.supportsTileSlot === true
  );
};

/** Renders no element around the tiles: the shell's grid takes only its direct children. */
function OwnTiles({ openEnvironments }: { readonly openEnvironments: () => void }) {
  const gt = useGT();
  const approvals = useApprovalsEntry();
  const devices = useLazurioSettings() ? DEVICE_SETTINGS : "/settings/connections";
  return (
    <>
      <TileLink to="/usage" icon="usage">
        {gt`Usage`}
      </TileLink>
      <TileLink to={devices} icon="devices">
        {gt`Connections`}
      </TileLink>
      <TileLink to="/approvals" icon="approvals" label={approvals.label} count={approvals.count}>
        {approvals.name}
      </TileLink>
      <button
        type="button"
        data-tile="environment"
        aria-haspopup="dialog"
        className={styles.tile}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          openEnvironments();
        }}
      >
        <span>{gt`Environment`}</span>
        <TileIcon name="environment" />
      </button>
      <TileLink to="/settings" icon="settings">
        {gt`Settings`}
      </TileLink>
    </>
  );
}

function TileLink({
  to,
  icon,
  label,
  count = null,
  children,
}: {
  readonly to: "/usage" | "/approvals" | "/settings" | SettingsPath;
  readonly icon: TileIconName;
  readonly label?: string;
  readonly count?: string | null;
  readonly children: ReactNode;
}) {
  return (
    <Link to={to} data-tile={icon} aria-label={label} className={styles.tile}>
      <span>{children}</span>
      <TileIcon name={icon} />
      {count === null ? null : <span className={styles.count}>{count}</span>}
    </Link>
  );
}
