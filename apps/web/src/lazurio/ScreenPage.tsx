import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, UnplugIcon } from "lucide-react";
import { use, useRef, type Ref } from "react";

import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useDelayedStatus } from "~/hooks/useDelayedStatus";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { isScreen, shellDrawsScreens } from "./screens";
import {
  ShellElement,
  ShellPhoneHeader,
  ShellTools,
  useShellPhoneHeader,
  type ShellScreenEvent,
} from "./shellPanel";
import { ShellPanel } from "./shellPanelState";

/** How long the shell may take to answer before the page says that it did not. */
const SHELL_WAIT_MS = 4_000;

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
        <ScreenContent
          screen={isScreen(screen) ? screen : undefined}
          at={at}
          ref={focusContent}
          // "close" is for a dialog around the screen. Escape leaves no page of Chat.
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

/** The shell's element of a screen, or what to do when the shell cannot draw it. */
export function ScreenContent({
  screen,
  at,
  ref,
  onNavigate,
  onClose,
}: {
  readonly screen: string | undefined;
  readonly at: string | undefined;
  readonly ref?: Ref<HTMLElement>;
  readonly onNavigate: (at: string) => void;
  readonly onClose?: (element: HTMLElement) => void;
}) {
  const ready = use(ShellPanel) !== null;
  if (!ready) return <WaitForShell />;
  if (screen === undefined || !shellDrawsScreens()) return <Unavailable tools />;
  return (
    <ShellElement
      name="lazurio-screen"
      screen={screen}
      at={at}
      {...(ref ? { ref } : {})}
      className="block min-h-0 flex-1 outline-none"
      onlazurio-screen={({ detail, currentTarget }: ShellScreenEvent) => {
        if (detail.kind === "navigate") onNavigate(detail.at);
        else if (currentTarget instanceof HTMLElement) onClose?.(currentTarget);
      }}
    />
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

function WaitForShell() {
  const late = useDelayedStatus("shell", true, SHELL_WAIT_MS);
  if (late) return <Unavailable tools={false} />;
  return (
    <div className="grid min-h-0 flex-1 place-items-center">
      <Spinner size="lg" tone="muted" />
    </div>
  );
}

/** Says that Chat cannot show the screen, with the shell's own links where the shell offers them. */
function Unavailable({ tools }: { readonly tools: boolean }) {
  const gt = useGT();
  return (
    <div role="alert" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <Empty>
        <EmptyMedia variant="icon">
          <UnplugIcon />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>
            <T>This page cannot open here</T>
          </EmptyTitle>
          <EmptyDescription>
            {tools
              ? gt`Chat cannot show it yet. Open it in Lazurio instead.`
              : gt`Lazurio did not offer it. Your access may have changed, or Lazurio is not responding.`}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {tools ? (
            <ShellTools layout="rows" className="w-full text-start" />
          ) : (
            <Button variant="outline" onClick={() => window.location.reload()}>
              <T>Try again</T>
            </Button>
          )}
        </EmptyContent>
      </Empty>
    </div>
  );
}
