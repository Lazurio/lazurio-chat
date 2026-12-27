import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useRef } from "react";

import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { isScreen } from "./screens";
import { ScreenView } from "./ScreenView";
import { ShellPhoneHeader, useShellPhoneHeader } from "./shellPanel";

// Runs once per screen: moving inside one keeps the element and leaves the focus to it.
const focusContent = (element: HTMLElement | null) => {
  if (!element) return;
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
  // Tab skips everything inside such an element, so it may not stay one once the focus moves on.
  element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
};

/**
 * A screen of the Platform in the main area. The shell's element draws it and says where it wants
 * to go. The address and the history stay Chat's.
 */
export function ScreenPage({
  screen,
  at,
}: {
  readonly screen: string;
  readonly at: string | undefined;
}) {
  const navigate = useNavigate();
  return (
    <SidebarInset
      {...workspaceAreaProps("screen", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <ScreenHeader />
        <ScreenView
          screen={isScreen(screen) ? screen : undefined}
          at={at}
          ref={focusContent}
          onNavigate={(place) =>
            void navigate({
              to: "/lazurio/$screen",
              params: { screen },
              search: { at: place || undefined },
            })
          }
        />
      </div>
    </SidebarInset>
  );
}

function ScreenHeader() {
  const phone = useShellPhoneHeader();
  const optionsRef = useRef<HTMLButtonElement>(null);
  const navigateToMainApp = useNavigateToMainApp();
  return (
    <WorkspacePageHeader electron={isElectron} className="relative bg-background">
      {phone ? (
        <ShellPhoneHeader optionsRef={optionsRef} />
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="ml-auto [-webkit-app-region:no-drag]"
          onClick={() => void navigateToMainApp()}
        >
          <ArrowLeftIcon />
          <T>Back to chat</T>
        </Button>
      )}
    </WorkspacePageHeader>
  );
}
