import { T } from "gt-react";
import { use, type ReactNode } from "react";

import { PHONE_MEDIA_QUERY, useMediaQuery } from "../hooks/useMediaQuery";
import { HiddenThreadContext } from "./chat/backgroundThread";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
}) {
  const phone = useMediaQuery(PHONE_MEDIA_QUERY);
  // The portal sits outside the inert thread. Let Settings or Usage own focus during a resize.
  const hiddenThread = use(HiddenThreadContext);
  return (
    <Sheet
      open={props.open && !hiddenThread}
      modal={phone}
      disablePointerDismissal={!phone}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        withBackdrop={phone}
        keepMounted
        // Leave the sidebar its 13rem minimum even at a larger interface font (threadSidebarWidth).
        className="w-full max-w-[min(560px,100%_-_13rem)] phone:max-w-none wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        {props.children}
      </SheetPopup>
    </Sheet>
  );
}
