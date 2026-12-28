import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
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
import { toastManager } from "~/components/ui/toast";
import { useDelayedStatus } from "~/hooks/useDelayedStatus";
import { PHONE_MEDIA_QUERY, useMediaQuery } from "~/hooks/useMediaQuery";
import { dispatchSnapShotComposerFocus } from "~/lib/desktopSnapShot";
import { cn } from "~/lib/utils";
import { folderProjectAtom, openMessage } from "./compose";
import { shellDrawsScreens } from "./screens";
import { ShellElement, ShellTools, type ShellScreenEvent } from "./shellPanel";
import { ShellPanel } from "./shellPanelState";

/** How long the shell may take to answer before the page says that it did not. */
const SHELL_WAIT_MS = 4_000;

/** A screen of the Platform, or why there is none. What holds it keeps the place. */
export function ScreenView({
  screen,
  at,
  fit = false,
  ref,
  onNavigate,
}: {
  /** Undefined for a name that Chat does not know. */
  readonly screen: string | undefined;
  readonly at: string | undefined;
  /** One part of a page, as tall as what it shows. Otherwise it fills the place and scrolls. */
  readonly fit?: boolean;
  readonly ref?: Ref<HTMLElement>;
  /** The screen asks to go to another place, empty for where it starts. */
  readonly onNavigate: (at: string) => void;
}) {
  const gt = useGT();
  const router = useRouter();
  const phone = useMediaQuery(PHONE_MEDIA_QUERY);
  const folder = useAtomValue(folderProjectAtom);
  const compose = async (text: string, element: EventTarget | null) => {
    const opened = folder && (await openMessage(router, folder, text));
    if (opened === false)
      toastManager.add({ type: "error", title: gt`Lazurio Chat could not open a new thread.` });
    else if (opened && element instanceof HTMLElement && element.isConnected) {
      // The message went to the empty thread beside the screen. A sheet would cover it, and the
      // focus is still in the frame. A phone would open its keyboard over the message.
      closeDialogAround(element);
      if (!window.matchMedia("(pointer: coarse)").matches)
        window.requestAnimationFrame(dispatchSnapShotComposerFocus);
    }
  };
  if (use(ShellPanel) === null) return <WaitForShell />;
  if (screen === undefined || !shellDrawsScreens()) return <Unavailable tools />;
  return (
    <ShellElement
      name="lazurio-screen"
      screen={screen}
      at={at}
      compose={folder !== null}
      phone={phone}
      fit={fit}
      {...(ref ? { ref } : {})}
      className={cn("block outline-none", !fit && "min-h-0 flex-1")}
      onlazurio-screen={({ detail, currentTarget }: ShellScreenEvent) => {
        if (detail.kind === "navigate") onNavigate(detail.at);
        else if (detail.kind === "compose") void compose(detail.text, currentTarget);
        else if (currentTarget instanceof HTMLElement) closeDialogAround(currentTarget);
      }}
    />
  );
}

/**
 * The frame keeps its keys, so the shell passes on an Escape that nothing in it used. Given to the
 * dialog around the screen as a key, it closes the way it always does and returns the focus. It
 * goes nowhere else: beside a thread, Escape would stop the agent.
 */
function closeDialogAround(element: HTMLElement) {
  if (element.closest('[role="dialog"]'))
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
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
