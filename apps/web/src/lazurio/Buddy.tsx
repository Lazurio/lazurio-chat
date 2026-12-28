import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import { createElement, type CSSProperties } from "react";

import { cn } from "~/lib/utils";
import { figurePlaceAtom, followChat, followSheets } from "./figurePlace";
import { SHELL_COLORS, useShellPhoneLayout } from "./shellPanel";

/**
 * The person's Buddy, drawn by the shell with his window. The shell takes his address from the
 * signed-in account and draws nothing without it, and without the shell this is an empty element.
 * Chat only says where the figure stands until the person moves it.
 *
 * Only the signed-in web app mounts it, once beside the routes, so his window outlives navigation.
 * His layer is over the chat's header and its controls (50). It follows the layout in the page, so
 * dialogs and menus in their portals stay over it. An open sheet (46) and the full-screen recap would
 * not, so the layer steps under them.
 */
export function Buddy() {
  const recap = useLocation({ select: (location) => location.pathname === "/wrapped" });
  const place = useAtomValue(figurePlaceAtom);
  const buddy = createElement("lazurio-buddy", {
    ...useShellPhoneLayout(),
    lang: useLocale(),
    hidden: place === null,
    // The figure's own keys. Chat then leaves the focus on it when his window closes.
    "aria-keyshortcuts": "ArrowUp ArrowDown ArrowLeft ArrowRight Home",
    // Without an open chat only the phone's bottom navigation is in the way.
    className: "phone:data-shell-navigation:[--lazurio-buddy-bottom:calc(3.5rem+22px)]",
    style: {
      ...SHELL_COLORS,
      // The shell adds the device's safe area, which the measured place already includes.
      ...(place && {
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

/** Marks the chat whose composer, terminal and panel the figure keeps clear of. */
export const FigureRoom = () => <span hidden ref={followChat} />;
