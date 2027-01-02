import type { UnknownContextRecord } from "@t3tools/contracts/composerContext";
import { useGT } from "gt-react";
import { MapPinIcon, XIcon } from "lucide-react";
import { type ReactElement, useSyncExternalStore } from "react";

import { ContextChip, ContextChipAction, ContextChipLabel } from "~/components/ContextChip";
import { buddyHostOfWindow } from "./buddySurfaceFrame";
import { LAZURIO_PAGE_KIND, pageRecordOf } from "./buddySurfacePage";
import { type BuddyContext, buddyWindowOf } from "./buddySurfaceProtocol";
import { buddyFrame, useBuddyFrame } from "./useBuddyFrame";

/** The pages that the person left out. They stay out while the window is open. */
let removed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function pageOf(
  context: BuddyContext | null,
  without: ReadonlySet<string>,
): UnknownContextRecord | null {
  if (context === null) return null;
  const from = buddyWindowOf(buddyHostOfWindow(window), context.environment?.id);
  const page = pageRecordOf(context, from);
  return page === null || without.has(page.contextId) ? null : page;
}

/** The page that the next message to Buddy carries. None outside his window. */
export const buddyPageToSend = (): UnknownContextRecord | null =>
  pageOf(buddyFrame().context(), removed);

/**
 * Above Buddy's composer: the page that the next message carries, and a button that leaves it out.
 * An answer to his question carries none, so the chat hides it meanwhile.
 */
export function BuddyPageChip() {
  const gt = useGT();
  const { context } = useBuddyFrame();
  const page = pageOf(
    context,
    useSyncExternalStore(subscribe, () => removed),
  );
  if (page === null) return null;
  return (
    <div className="flex min-w-0 px-3 pt-2 text-sm" data-lazurio-buddy-page>
      <ContextChip>
        <MapPinIcon aria-hidden />
        <ContextChipLabel>{page.label}</ContextChipLabel>
        <ContextChipAction
          aria-label={gt`Don't send the page`}
          onClick={() => {
            removed = new Set([...removed, page.contextId]);
            for (const listener of listeners) listener();
          }}
        >
          <XIcon />
        </ContextChipAction>
      </ContextChip>
    </div>
  );
}

/** A page in a sent message, where T3 would call it unavailable context. None for any other kind. */
export function buddyPageReferenceChip(
  kind: string,
  label: string,
  copyMarkdown?: string,
): ReactElement | undefined {
  return kind === LAZURIO_PAGE_KIND ? (
    <ContextChip data-markdown-copy={copyMarkdown}>
      <MapPinIcon aria-hidden />
      <ContextChipLabel>{label}</ContextChipLabel>
    </ContextChip>
  ) : undefined;
}
