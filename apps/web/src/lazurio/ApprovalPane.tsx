import { useGT } from "gt-react";
import { type CSSProperties, type KeyboardEvent, type ReactNode, useState } from "react";

import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { followApproval } from "./figurePlace";
import { PANEL_GROUND } from "./panelScreens";

/** What the list and the item each keep, however far the person drags the edge between them. */
const LEAST = 360;
/** The widest it is until the person drags it. */
const USUAL = 452;
const KEY_STEP = 16;

/** The open item: beside the list, as wide as the person makes it, or in its place in a narrow view. */
export function ApprovalPane({
  beside,
  children,
}: {
  /** In a Chat's panel, where the Chat says where Buddy's figure stands. */
  readonly beside: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [room, setRoom] = useState(0);
  const maxWidth = Math.max(LEAST, room - LEAST);
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey: "lazurio.approvals.itemWidth",
    defaultWidth: Math.max(LEAST, Math.min(room * 0.4, USUAL)),
    minWidth: LEAST,
    maxWidth,
    edge: "left",
  });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = {
      ArrowLeft: width + KEY_STEP,
      ArrowRight: width - KEY_STEP,
      Home: LEAST,
      End: maxWidth,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setWidth(next);
  };
  return (
    // The ground is around the scrolling, which fades out under the header.
    <div
      ref={(pane) => {
        const row = pane?.parentElement;
        if (!row) return;
        const measure = () => setRoom(row.clientWidth);
        measure();
        return observeResize(row, measure);
      }}
      className={cn(
        PANEL_GROUND,
        "relative flex min-h-0 min-w-0 flex-1 @3xl/approvals:w-(--resizable-width) @3xl/approvals:flex-none",
      )}
      style={{ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties}
    >
      <RightPanelResizeHandle
        handlers={handlers}
        className="hidden @3xl/approvals:block"
        label={gt`Resize the open item`}
        tabIndex={0}
        aria-valuenow={Math.round(width)}
        aria-valuemin={LEAST}
        aria-valuemax={maxWidth}
        onKeyDown={onKeyDown}
      />
      {children}
      {beside ? null : <span hidden className="pr-safe pb-safe" ref={followApproval} />}
    </div>
  );
}
