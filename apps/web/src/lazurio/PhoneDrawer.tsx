import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  PinIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode, Ref } from "react";

import { useSidebarMobile } from "~/components/ui/sidebar";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { hasMcpFailuresAtom } from "~/state/presentation";
import { textDirection } from "~/textDirection";
import { useApprovalsEntry } from "./ApprovalsSidebarItem";
import styles from "./phone.module.css";
import { useDestinations } from "./shellPanel";

/** The phone's sidebar as a sheet of its own: narrower than the page and rounded. */
export const PHONE_DRAWER = {
  // Every page has the same button, but the one that opened it can have left with Usage.
  finalFocus: () =>
    document.querySelector<HTMLElement>("[data-sidebar-control] [data-sidebar=trigger]") ?? true,
  style: {
    "--sidebar-width": "min(20.625rem, 84vw)",
    "--sidebar-content-inset": "0.625rem",
    overflow: "hidden",
    borderRadius: "0 1.625rem 1.625rem 0",
    backgroundColor: "light-dark(var(--sidebar), var(--popover))",
    boxShadow: "var(--phone-drawer-shadow)",
  } as CSSProperties,
};

/** Home and More at the top of the phone's sidebar, and the heading of the chats below. */
export function PhoneDrawerTop({ showsChats }: { readonly showsChats: boolean }) {
  const gt = useGT();
  const { setOpenMobile } = useSidebarMobile();
  const approvals = useApprovalsEntry();
  return (
    <>
      {/* A tap beside the sidebar closes it. A screen reader has no such place. */}
      <button type="button" className={styles.drawerClose} onClick={() => setOpenMobile(false)}>
        <XIcon />
        {gt({ context: "button, closes the panel" })`Close`}
      </button>
      <div className={styles.drawerDestinations}>
        {useDestinations().map(({ key, label, Icon, current, open }) => {
          const count = key === "more" ? approvals.count : null;
          return (
            <button
              key={key}
              type="button"
              className={styles.drawerDestination}
              aria-label={count === null ? undefined : `${label}, ${approvals.label}`}
              aria-current={current ? "page" : undefined}
              onClick={() => {
                setOpenMobile(false);
                open();
              }}
            >
              <Icon />
              <span>{label}</span>
              {count === null ? null : <span className={styles.count}>{count}</span>}
            </button>
          );
        })}
      </div>
      {showsChats ? <h2 className={styles.chatsHeading}>{gt`Chats`}</h2> : null}
    </>
  );
}

/** What a chat's row shows on a phone: its name and one icon, its status before its pin. */
export function PhoneChatRow({
  title,
  status,
  pinned,
}: {
  /** The name, or the field that renames it. */
  readonly title: ReactNode;
  readonly status: ReactNode;
  readonly pinned: boolean;
}) {
  return (
    <>
      {typeof title === "string" ? (
        <span className={styles.chatName} dir={textDirection(title)}>
          {title}
        </span>
      ) : (
        title
      )}
      {status || pinned ? (
        <span className={styles.chatIcon}>{status || <PinIcon aria-hidden />}</span>
      ) : null}
    </>
  );
}
export const PHONE_CHAT_ROW_CLASS = styles.chatRow;

/** The heading of Snoozed and Settled. */
export function PhoneShelfHeading({
  label,
  count,
  expanded,
  onToggle,
  ...attributes
}: {
  readonly label: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly "data-sidebar-row": string;
  readonly "data-testid": string;
}) {
  return (
    <button
      {...attributes}
      type="button"
      className={styles.shelf}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <span>{label}</span>
      <span className={styles.shelfCount}>{count}</span>
      <ChevronDownIcon aria-hidden />
    </button>
  );
}

/** The bottom of the phone's sidebar: what needs attention, a new chat, the search and Settings. */
export function PhoneDrawerFooter({
  notices,
  children,
}: {
  readonly notices: ReactNode;
  readonly children: ReactNode;
}) {
  if (useSoftwareKeyboardOpen()) return null;
  return (
    <div className={styles.drawerFooter}>
      <div className={styles.drawerNotices}>{notices}</div>
      <div className={styles.drawerActions}>{children}</div>
    </div>
  );
}

export function PhoneDrawerActions({
  newChatDisabled,
  onNewChat,
  searchRef,
  searching,
  onToggleSearch,
}: {
  readonly newChatDisabled: boolean;
  readonly onNewChat: () => void;
  readonly searchRef: Ref<HTMLButtonElement>;
  readonly searching: boolean;
  readonly onToggleSearch: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebarMobile();
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  return (
    <>
      <button
        type="button"
        className={styles.newChat}
        disabled={newChatDisabled}
        onClick={onNewChat}
      >
        <SquarePenIcon />
        <span>{gt`New chat`}</span>
      </button>
      <div className={styles.drawerTools}>
        <button
          ref={searchRef}
          type="button"
          aria-label={gt`Search threads`}
          aria-pressed={searching}
          onClick={onToggleSearch}
        >
          <SearchIcon />
        </button>
        <button
          type="button"
          aria-label={gt`Settings`}
          onClick={() => {
            setOpenMobile(false);
            void navigate({ to: "/settings" });
          }}
        >
          <SettingsIcon />
          {hasMcpFailures ? <span aria-hidden className={styles.attention} /> : null}
        </button>
      </div>
    </>
  );
}
