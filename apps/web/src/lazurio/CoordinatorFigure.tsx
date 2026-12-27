import { cn } from "~/lib/utils";
import { useCoordinatorSign, type CoordinatorSign } from "./coordinator";
import faceUrl from "./coordinator-face.png";

/** The head in a circle, for the window's header and the phone's navigation. */
export function CoordinatorFace({ className }: { readonly className?: string }) {
  return (
    <img
      src={faceUrl}
      alt=""
      draggable={false}
      className={cn("shrink-0 rounded-full", className)}
      style={{ background: "light-dark(#dfe7f7, #2b3550)" }}
    />
  );
}

/** The shell's blue, which also marks the figure whose window is open. */
export const FIGURE_BLUE = "light-dark(#1f56c4, #3f78e6)";

/** The sign at the top right of what it belongs to, drawn as the shell draws Buddy's. */
export function Sign({ sign }: { readonly sign: CoordinatorSign | null }) {
  if (sign === null) return null;
  return (
    <span
      aria-hidden
      data-coordinator-sign={sign}
      className={cn(
        "pointer-events-none absolute -top-1.25 -right-1.25 z-1 flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full border-2 border-background px-1 text-xs leading-none font-bold text-white",
        sign === "working" && "w-7",
        sign === "answered" && "-top-px -right-px size-3.25 min-w-0 p-0",
      )}
      style={{ background: sign === "working" ? FIGURE_BLUE : "light-dark(#c9282d, #d63a3f)" }}
    >
      {sign === "working"
        ? [0, 150, 300].map((delay) => (
            <i
              key={delay}
              className="size-1 rounded-full bg-current motion-safe:animate-status-pulse"
              style={{ animationDelay: `${delay}ms` }}
            />
          ))
        : sign === "waiting"
          ? "?"
          : sign === "failed"
            ? "!"
            : null}
    </span>
  );
}

/** The phone's item in the bottom navigation and in the drawer. */
export function CoordinatorIcon() {
  return (
    <span className="relative">
      <CoordinatorFace className="size-7.5" />
      <Sign sign={useCoordinatorSign().sign} />
    </span>
  );
}
