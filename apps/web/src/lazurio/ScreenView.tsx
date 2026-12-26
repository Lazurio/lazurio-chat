import { T, useGT } from "gt-react";
import { UnplugIcon } from "lucide-react";
import { use, type Ref } from "react";

import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Spinner } from "~/components/ui/spinner";
import { useDelayedStatus } from "~/hooks/useDelayedStatus";
import { isScreen, shellDrawsScreens } from "./screens";
import { ShellElement, ShellTools, type ShellScreenEvent } from "./shellPanel";
import { ShellPanel } from "./shellPanelState";

/** How long the shell may take to answer before the page says that it did not. */
const SHELL_WAIT_MS = 4_000;

/** A screen of the Platform, or why there is none. What holds it keeps the place. */
export function ScreenView({
  screen,
  at,
  onPlace,
  ref,
}: {
  readonly screen: string;
  readonly at: string | undefined;
  /** The screen asks to go to another place, empty for where it starts. */
  readonly onPlace: (at: string) => void;
  readonly ref?: Ref<HTMLElement>;
}) {
  if (use(ShellPanel) === null) return <WaitForShell />;
  if (!isScreen(screen) || !shellDrawsScreens()) return <Unavailable tools />;
  return (
    <ShellElement
      name="lazurio-screen"
      screen={screen}
      at={at}
      tabIndex={-1}
      ref={ref}
      data-workspace-focus-default=""
      className="block min-h-0 flex-1 outline-none"
      onlazurio-screen={({ detail }: ShellScreenEvent) => {
        // "close" is for a dialog around the screen. Escape leaves no page or panel of Chat.
        if (detail.kind === "navigate") onPlace(detail.at);
      }}
    />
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
