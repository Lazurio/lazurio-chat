import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Maximize2Icon, Minimize2Icon, XIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { ESCAPE_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import { Button } from "~/components/ui/button";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useViewportSize } from "~/hooks/useViewportSize";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { primaryServerConfigAtom } from "~/state/server";
import {
  closeCoordinator,
  COORDINATOR_AREA,
  openCoordinator,
  useCoordinator,
  useCoordinatorSign,
} from "./coordinator";
import idleUrl from "./coordinator-idle.png";
import { CoordinatorFace, FIGURE_BLUE, Sign } from "./CoordinatorFigure";
import {
  boxOf,
  figureBox,
  MovedPlace,
  placeOf,
  STEP,
  windowAtHome,
  windowBeside,
  type Box,
} from "./coordinatorPlace";
import { EDGE, FIGURE, figurePlaceAtom, PAIR } from "./figurePlace";
import { ShellElement, useGoHome, useShellPhoneLayout } from "./shellPanel";

const CoordinatorChat = lazy(() => import("./CoordinatorChat"));

/** How far the pointer goes before a press is a drag. */
const DRAG = 5;

/**
 * The Environment's Coordinator: his figure left of Buddy's and the window with his one thread.
 * On a phone he is an item of the bottom navigation, so there is only the window.
 *
 * Nothing is drawn until the server the page comes from names his thread. It is mounted once beside
 * the routes, like Buddy, so the window outlives navigation.
 */
export function Coordinator() {
  const { ref } = useCoordinator();
  return ref && <CoordinatorOf key={scopedThreadKey(ref)} threadRef={ref} />;
}

function CoordinatorOf({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { open, phone, full, covers, setLarge } = useCoordinator();
  const view = useViewportSize();
  const free = useAtomValue(figurePlaceAtom);
  const [moved, setMoved] = useLocalStorage("lazurio:coordinator-place", null, MovedPlace);
  const [dragged, setDragged] = useState<Box | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLButtonElement>(null);
  const home = figureBox(
    view.width - (free?.right ?? EDGE) - PAIR,
    view.height - (free?.bottom ?? EDGE) - FIGURE,
    view,
  );
  const box = dragged ?? boxOf(moved, home, view);

  const close = () => {
    // First, as the focus would otherwise fall out of the closing window to the chat.
    figure.current?.focus({ preventScroll: true });
    closeCoordinator();
  };
  const goHome = useGoHome();
  useWindowEvents({ root, threadRef, open, phone, full, close, goHome, setLarge });

  return (
    <div ref={root} hidden={free === null && !covers}>
      {phone ? null : (
        <Figure
          ref={figure}
          box={box}
          home={home}
          covered={full}
          onDrag={setDragged}
          onMove={(next) => {
            setDragged(null);
            setMoved(placeOf(next, home, view));
          }}
          onStep={(next) => setMoved(next && placeOf(next, home, view, 0))}
          onClick={() => (open ? close() : openCoordinator({ focus: true }))}
        />
      )}
      {open ? (
        <CoordinatorWindow
          threadRef={threadRef}
          box={moved === null ? windowAtHome(home, view) : windowBeside(box, view)}
          phone={phone}
          full={full}
          onResize={() => setLarge(!full)}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function Figure(props: {
  readonly ref: React.Ref<HTMLButtonElement>;
  readonly box: Box;
  readonly home: Box;
  /** The full window covers it. The focus still returns to it, but no key gets there before. */
  readonly covered: boolean;
  readonly onDrag: (box: Box) => void;
  readonly onMove: (box: Box) => void;
  /** A move by keys. Null returns the figure to its usual place. */
  readonly onStep: (box: Box | null) => void;
  readonly onClick: () => void;
}) {
  const { box } = props;
  const view = useViewportSize();
  const { open } = useCoordinator();
  const { sign, label } = useCoordinatorSign();
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const swallowClick = useRef(false);

  const boxAt = (event: ReactPointerEvent, from: { x: number; y: number }) =>
    figureBox(event.clientX - from.x, event.clientY - from.y, view);
  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    swallowClick.current = false;
    if (event.button !== 0) return;
    press.current = { x: event.clientX - box.left, y: event.clientY - box.top, dragging: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const from = press.current;
    if (!from) return;
    const distance = Math.hypot(
      event.clientX - from.x - box.left,
      event.clientY - from.y - box.top,
    );
    if (!from.dragging && distance < DRAG) return;
    from.dragging = true;
    props.onDrag(boxAt(event, from));
  };
  const onPointerEnd = (event: ReactPointerEvent) => {
    const from = press.current;
    press.current = null;
    if (!from?.dragging) return;
    // The browser still sends the click that ends the drag.
    swallowClick.current = true;
    props.onMove(event.type === "pointercancel" ? box : boxAt(event, from));
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 4 * STEP : STEP;
    const [x, y] =
      event.key === "ArrowLeft"
        ? [-step, 0]
        : event.key === "ArrowRight"
          ? [step, 0]
          : event.key === "ArrowUp"
            ? [0, -step]
            : event.key === "ArrowDown"
              ? [0, step]
              : [0, 0];
    if (x === 0 && y === 0 && event.key !== "Home") return;
    event.preventDefault();
    props.onStep(event.key === "Home" ? null : figureBox(box.left + x, box.top + y, view));
  };

  return (
    <button
      ref={props.ref}
      type="button"
      data-coordinator-figure
      aria-label={label}
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home"
      tabIndex={props.covered ? -1 : undefined}
      // A phone shows it only without the shell, so it does not flash while the shell loads.
      className="fixed z-45 grid cursor-pointer touch-none place-items-center rounded-xl -outline-offset-2 select-none focus-visible:outline-2 focus-visible:outline-ring max-md:transition-opacity max-md:delay-1000 max-md:starting:opacity-0"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        const swallow = swallowClick.current && event.detail !== 0;
        swallowClick.current = false;
        if (!swallow) props.onClick();
      }}
    >
      <span
        aria-hidden
        className="absolute -bottom-1.25 h-2.25 w-10 rounded-full"
        style={
          open
            ? { boxShadow: `0 0 0 2px ${FIGURE_BLUE}` }
            : { background: "light-dark(#10234021, #0006)" }
        }
      />
      <img
        src={idleUrl}
        alt=""
        draggable={false}
        className="relative h-15.5 w-14 max-w-none object-contain drop-shadow-sm"
      />
      <Sign sign={sign} />
    </button>
  );
}

function CoordinatorWindow({
  threadRef,
  box,
  phone,
  full,
  onResize,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly box: Box;
  readonly phone: boolean;
  readonly full: boolean;
  readonly onResize: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const thread = useQuietThreadShell(threadRef);
  const label = useAtomValue(primaryServerConfigAtom)?.environment.label;
  const layout = useShellPhoneLayout();
  const loading = (
    <p className="p-3 text-xs text-muted-foreground" role="status">
      {gt`Loading the thread…`}
    </p>
  );
  // The shell knows the Environment's name for people. Without the shell it is the server's own.
  const environment = <ShellElement name="lazurio-environment">{label}</ShellElement>;
  return (
    // One element for every size, so the conversation and its draft stay mounted.
    <section
      {...layout}
      role="dialog"
      aria-label={gt`Coordinator`}
      aria-modal={full || undefined}
      data-workspace-area={COORDINATOR_AREA}
      data-workspace-order={45}
      className={cn(
        "fixed z-46 flex flex-col overflow-hidden bg-background text-foreground",
        phone
          ? "inset-x-0 top-0 bottom-(--shell-navigation-height,0px) pt-safe data-shell-navigation:[--shell-navigation-height:calc(3.5rem+env(safe-area-inset-bottom))]"
          : full
            ? "inset-0 [--chat-content-max-width:47.5rem]"
            : "rounded-2xl border shadow-2xl",
      )}
      style={phone || full ? undefined : box}
    >
      {phone ? (
        <header className="flex h-(--workspace-topbar-height) shrink-0 items-center justify-center gap-1.5 px-4 text-sm font-medium">
          <span className="shrink-0">{gt`Coordinator`}</span>
          <span aria-hidden>·</span>
          <span className="min-w-0 truncate">{environment}</span>
        </header>
      ) : (
        <header className="flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-3 text-sm">
          <CoordinatorFace className="size-7" />
          <strong className="ml-1 shrink-0 font-semibold">{gt`Coordinator`}</strong>
          <span className="ml-1 min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {environment}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={full ? gt`Make the window smaller` : gt`Open over the whole page`}
            onClick={onResize}
          >
            {full ? <Minimize2Icon /> : <Maximize2Icon />}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={onClose}>
            <XIcon />
          </Button>
        </header>
      )}
      <Suspense fallback={loading}>
        {thread === null ? loading : <CoordinatorChat threadRef={threadRef} thread={thread} />}
      </Suspense>
    </section>
  );
}

interface Location {
  readonly href: string;
  readonly pathname: string;
}

/** What closes or shrinks the window from the page around it. */
function useWindowEvents(props: {
  readonly root: React.RefObject<HTMLElement | null>;
  readonly threadRef: ScopedThreadRef;
  readonly open: boolean;
  readonly phone: boolean;
  readonly full: boolean;
  readonly close: () => void;
  readonly goHome: () => void;
  readonly setLarge: (large: boolean) => void;
}) {
  const router = useRouter();
  const { root, open, full } = props;
  const [firstPath] = useState(() => router.state.location.pathname);

  // Buddy's window opened, so this one leaves without taking the focus from him.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the shell's element, which React does not own
  useEffect(() => {
    const onBuddy = (event: Event) => {
      if ((event as CustomEvent<{ open?: boolean } | null>).detail?.open) closeCoordinator();
    };
    document.addEventListener("lazurio-buddy", onBuddy, true);
    return () => document.removeEventListener("lazurio-buddy", onBuddy, true);
  }, []);

  // A page opened from the conversation must be seen: a phone closes the window, a full one shrinks.
  // The thread has no page of its own, so its address leads back to where the person was.
  const onLoad = useEffectEvent((from: Location | undefined, to: Location) => {
    const { environmentId, threadId } = props.threadRef;
    const own = `/${environmentId}/${threadId}`;
    if (to.pathname === own) void router.navigate({ href: from?.href ?? "/", replace: true });
    // A page loaded at his address leaves it by itself, before the router has resolved it.
    if (to.pathname === own || (from?.pathname ?? firstPath) === own)
      openCoordinator({ focus: !props.phone });
    else if (props.phone) closeCoordinator();
    else if (props.full) props.setLarge(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- router listener, as the window lives beside the routes
  useEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ fromLocation, toLocation, pathChanged }) => {
        if (pathChanged) onLoad(fromLocation, toLocation);
      }),
    [router],
  );

  // The other parts of the page are out of reach under a full window, as under a dialog.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets inert on elements outside this component
  useEffect(() => {
    const layer = root.current?.parentElement;
    if (!full || !layer?.parentElement) return;
    const covered = [...layer.parentElement.children].filter(
      (element) => element !== layer && !element.hasAttribute("inert"),
    );
    for (const element of covered) element.setAttribute("inert", "");
    return () => {
      for (const element of covered) element.removeAttribute("inert");
    };
  }, [full, root]);

  const onEscape = useEffectEvent(() => {
    if (props.phone) {
      closeCoordinator();
      props.goHome();
    } else if (props.full) props.setLarge(false);
    else props.close();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window key listener that runs after the chat's own Escape handlers
  useEffect(() => {
    if (!open) return;
    const inside = (node: EventTarget | null) =>
      node instanceof Node && root.current?.contains(node) === true;
    // Read before the layer closes, as its own handler runs first.
    let layered = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === "Escape")
        layered = [...document.querySelectorAll(ESCAPE_LAYER_SELECTOR)].some(
          (layer) => layer.parentElement !== root.current,
        );
    };
    const after = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || layered || event.defaultPrevented) return;
      if (event.isComposing || event.keyCode === 229 || event.repeat) return;
      const elsewhere = event.target !== document.body && !inside(event.target);
      // Beside a small window, Escape belongs to the chat.
      if (elsewhere && !props.phone) return;
      event.preventDefault();
      onEscape();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", after);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", after);
    };
  }, [open, props.phone, root]);
}
