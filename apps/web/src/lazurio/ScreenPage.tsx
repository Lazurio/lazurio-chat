import { useNavigate } from "@tanstack/react-router";

import { SidebarInset } from "~/components/ui/sidebar";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { PageHeader } from "./PageHeader";
import { isScreen } from "./screens";
import { ScreenView } from "./ScreenView";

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
        <PageHeader />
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
