import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import { createElement, type CSSProperties } from "react";

import { useChatCanvas } from "~/components/chat/ChatCanvasContext";
import { PHONE_MEDIA_QUERY, useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { useBuddyWindowOpen } from "./buddyWindow";
import { figurePlaceAtom, followChat, followSheets } from "./figurePlace";
import { SHELL_COLORS, useShellPhoneLayout } from "./shellPanel";

/**
 * The person's Buddy, drawn by the shell with his window; without the shell an empty element. His layer
 * is over the chat's header (50) and under dialogs and menus. Sheets (46) and the recap would be under it.
 */
export function Buddy() {
  const recap = useLocation({ select: (location) => location.pathname === "/wrapped" });
  const layout = useShellPhoneLayout();
  // The phone's More hides the chat that stays under it, and what was measured there with it.
  const underMore = useMediaQuery(PHONE_MEDIA_QUERY) && layout["data-shell-more"] !== undefined;
  const measured = useAtomValue(figurePlaceAtom);
  const place = underMore ? undefined : measured;
  const windowOpen = useBuddyWindowOpen();
  const buddy = createElement("lazurio-buddy", {
    ...layout,
    lang: useLocale(),
    // Writing in his window opens the keyboard, which makes the chat low too. Then the window stays.
    hidden: place === null || (place === "low" && windowOpen === false),
    // The figure's own keys. Chat then leaves the focus on it when his window closes.
    "aria-keyshortcuts": "ArrowUp ArrowDown ArrowLeft ArrowRight Home",
    // Without an open chat only the phone's bottom navigation is in the way.
    className: "phone:data-shell-navigation:[--lazurio-buddy-bottom:calc(4.125rem+22px)]",
    style: {
      ...SHELL_COLORS,
      // The shell adds the device's safe area, which the measured place already includes.
      ...(place === "low"
        ? // The lowest corner, also over the phone's navigation, leaves his window the most room.
          { "--lazurio-buddy-bottom": "22px" }
        : place && {
            "--lazurio-buddy-right": `calc(${place.right}px - env(safe-area-inset-right, 0px))`,
            "--lazurio-buddy-bottom": `calc(${place.bottom}px - env(safe-area-inset-bottom, 0px))`,
          }),
    } as CSSProperties,
  });
  return (
    <div ref={followSheets} className={cn("relative z-50 data-under-sheet:z-45", recap && "z-45")}>
      {buddy}
    </div>
  );
}

/** Marks the chat whose composer, terminal, panel and floating preview the figure keeps clear of. */
export function FigureRoom() {
  const preview = useChatCanvas()?.layout.frame;
  return (
    <span
      hidden
      className="pr-safe pb-safe"
      data-preview={
        preview ? `${preview.x} ${preview.y} ${preview.width} ${preview.height}` : undefined
      }
      ref={followChat}
    />
  );
}
