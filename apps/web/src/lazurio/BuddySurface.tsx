import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useParams, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { SidebarProvider } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { subscribeRenderedAppearance, syncBrowserChromeTheme, useTheme } from "~/hooks/useTheme";
import { setHostLocale } from "~/i18n/runtime";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { primaryServerConfigAtom } from "~/state/server";
import { applyThemePalette } from "~/themePalette";
import { resolveThreadRouteRef } from "~/threadRoutes";

import "./buddy-window.css";
import { wholeChatOrigin } from "./buddyOrigin";
import { otherThreadUrl } from "./buddySurfaceLinks";
import { useBuddyFrame } from "./useBuddyFrame";

/** His name, the same in every language. */
const BUDDY_NAME = "Buddy";

/** Buddy's conversation in the Environment that serves this page. Null until the server names it. */
function useBuddyThread(): ScopedThreadRef | null {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const mainChat = useAtomValue(primaryServerConfigAtom)?.lazurioMainChat;
  const threadId = mainChat?.buddy === true ? mainChat.threadId : null;
  return environmentId === null || threadId === null
    ? null
    : scopeThreadRef(environmentId, threadId);
}

/**
 * Wears the appearance of the page around the window through T3's own preference. Where T3 cannot
 * wear it (storage is blocked, or the theme has the other appearance only), the document wears the
 * standard palette in that appearance.
 */
function useHostTheme() {
  const host = useBuddyFrame().context?.theme ?? null;
  const { resolvedTheme, appearanceMode, setAppearanceMode, refreshTheme } = useTheme();
  const standIn = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the host page's appearance, which arrives over postMessage, to the document
  useEffect(() => {
    if (host === null) return;
    if (resolvedTheme === host) {
      // T3 wears the host's appearance itself: it takes the document back.
      if (standIn.current) refreshTheme();
      standIn.current = false;
      return;
    }
    // The effect runs again with what T3 resolves once the preference is stored.
    if (appearanceMode !== host && setAppearanceMode(host)) return;
    standIn.current = true;
    const wear = () => {
      // "system" is T3's default theme, whose palette has both appearances.
      applyThemePalette("system", host);
      document.documentElement.classList.toggle("dark", host === "dark");
      syncBrowserChromeTheme();
    };
    wear();
    // T3 applies its saved theme again (another tab, a reload of its themes) without a new
    // snapshot when nothing it resolves changed, so the stand-in follows every application.
    return subscribeRenderedAppearance(wear);
  }, [host, resolvedTheme, appearanceMode, setAppearanceMode, refreshTheme]);
}

/** Speaks the language of the page around the window to a person who chose none in Chat. */
function useHostLanguage() {
  const host = useBuddyFrame().context?.lang ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the host page's language, which arrives over postMessage, to the i18n runtime
  useEffect(() => {
    if (host === null) return;
    setHostLocale(host);
    return () => setHostLocale(null);
  }, [host]);
}

const isWebLink = (link: HTMLAnchorElement) =>
  link.target === "_blank" && (link.protocol === "https:" || link.protocol === "http:");

const openTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

/**
 * Opens links in a new tab of the browser: a web link of the conversation, and one to another thread
 * in the whole Chat, because the window has only Buddy's conversation. The window's capture phase
 * runs before T3 would take a link into its panel. A click with a modifier on a web link stays the
 * browser's.
 */
function useLinksInNewTab(thread: ScopedThreadRef | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window capture listener that must run before T3's own link handlers
  useEffect(() => {
    if (thread === null) return;
    const onClick = (event: MouseEvent) => {
      const primary = event.type === "click" && event.button === 0;
      const middle = event.type === "auxclick" && event.button === 1;
      if (!(primary || middle) || !(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      const elsewhere = otherThreadUrl(link.href, {
        page: window.location.origin,
        chat: wholeChatOrigin(),
        buddy: thread,
      });
      const inConversation = link.closest("[data-timeline-root]") !== null;
      if (elsewhere === null && !(inConversation && isWebLink(link))) return;
      event.stopPropagation();
      const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      if (elsewhere === null && (middle || modified)) return;
      event.preventDefault();
      openTab(elsewhere ?? link.href);
    };
    window.addEventListener("click", onClick, true);
    window.addEventListener("auxclick", onClick, true);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("auxclick", onClick, true);
    };
  }, [thread]);
}

function BuddyHeader() {
  const gt = useGT();
  const { framed, layout, requestLayout } = useBuddyFrame();
  const full = layout === "fullscreen";
  const size = full ? gt`Back to the small window` : gt`Full screen`;
  const close = gt({ context: "button, closes the panel" })`Close`;
  return (
    <header
      className="flex h-12 shrink-0 items-center gap-2 border-b px-3"
      data-buddy-window-header
    >
      <span className="min-w-0 flex-1 truncate font-medium text-sm" data-buddy-window-title>
        {BUDDY_NAME}
      </span>
      {framed ? (
        <>
          <Button
            aria-label={size}
            onClick={() => requestLayout(full ? "panel" : "fullscreen")}
            size="icon-sm"
            title={size}
            variant="ghost"
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </Button>
          <Button
            aria-label={close}
            onClick={() => requestLayout("closed")}
            size="icon-sm"
            title={close}
            variant="ghost"
          >
            <X />
          </Button>
        </>
      ) : null}
    </header>
  );
}

/**
 * Leads from any other address to Buddy's conversation. What the person opens from there, such as
 * Settings, opens in the whole Chat instead.
 */
function ToBuddy({
  thread,
  fromThere,
}: {
  readonly thread: ScopedThreadRef | null;
  /** Whether the window already showed the conversation. */
  readonly fromThere: boolean;
}) {
  const router = useRouter();
  const answered = useAtomValue(primaryServerConfigAtom) !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates the router to Buddy's conversation once the server names it
  useEffect(() => {
    if (thread === null) return;
    const chat = wholeChatOrigin();
    const { href, pathname } = router.state.location;
    if (fromThere && chat !== undefined && pathname !== "/") openTab(`${chat}${href}`);
    void router.navigate({ to: "/$environmentId/$threadId", params: thread, replace: true });
  }, [fromThere, router, thread]);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
      {thread === null && answered ? (
        <>
          <p>
            <T>Buddy is still being set up.</T>
          </p>
          <Button onClick={() => window.location.reload()} variant="ghost">
            <T>Try again</T>
          </Button>
        </>
      ) : (
        <>
          <Spinner />
          <p className="text-muted-foreground">
            <T>Opening Buddy…</T>
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Buddy's window: only his conversation, in place of Chat's sidebar, command palette and other
 * pages. The page around it is any page of Lazurio that shows him.
 */
export function BuddySurface({ children }: { readonly children: ReactNode }) {
  const thread = useBuddyThread();
  useHostTheme();
  useHostLanguage();
  useLinksInNewTab(thread);
  const { framed } = useBuddyFrame();
  const opened = resolveThreadRouteRef(useParams({ strict: false }));
  const atBuddy =
    thread !== null &&
    opened?.environmentId === thread.environmentId &&
    opened.threadId === thread.threadId;
  const [arrived, setArrived] = useState(false);
  if (atBuddy && !arrived) setArrived(true);
  // T3's controls of the chat stand fixed in this window's header, left of its own buttons.
  const ownControls = framed ? 2 : 0;
  return (
    <div
      className="flex h-dvh w-full min-w-0 flex-col bg-background [--workspace-controls-right:calc(env(safe-area-inset-right)+0.75rem+var(--buddy-own-controls)*2.5rem)] sm:[--workspace-controls-right:calc(env(safe-area-inset-right)+0.75rem+var(--buddy-own-controls)*2.25rem)]"
      data-buddy-window-design=""
      style={
        {
          "--buddy-own-controls": ownControls,
          // Centred on the header's content box: h-12 less its bottom border.
          "--workspace-controls-top": "calc((3rem - 1px - var(--workspace-topbar-height)) / 2)",
        } as CSSProperties
      }
    >
      <BuddyHeader />
      {/* T3's parts read the sidebar's state. The window has none, and its header no button for it. */}
      <SidebarProvider
        className="contents"
        style={
          {
            "--workspace-titlebar-content-left": "var(--workspace-gutter-start)",
          } as CSSProperties
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {atBuddy ? children : <ToBuddy thread={thread} fromThere={arrived} />}
        </div>
      </SidebarProvider>
    </div>
  );
}
