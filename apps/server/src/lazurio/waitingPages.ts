import type { PreviewAutomationActionEvent } from "@t3tools/contracts/previewAutomation";

/** Who is asked in the morning may answer the next afternoon. */
const WAIT_MS = 48 * 60 * 60 * 1000;
/** Every page takes memory from everyone in the Environment. */
const AT_MOST = 5;
/** What an agent does only to look. Anything else may have left something in the page. */
const LOOKING = new Set(["navigate", "hover", "scroll"]);

interface IdlePage {
  /** When an agent last used it. */
  readonly usedAt: number;
  readonly actionTimeline: ReadonlyArray<Pick<PreviewAutomationActionEvent, "action">>;
}

const isPrepared = ({ actionTimeline }: IdlePage) =>
  actionTimeline.some(({ action }) => !LOOKING.has(action));

/**
 * Of the agents' pages that T3 would close now, those that wait for a person's word. An agent fills
 * in a form and asks whether to send it, and the answer comes in the evening or the next day. The
 * pages an agent worked in go first, then those it used last.
 */
export const waitingPages = <Page extends IdlePage>(idle: ReadonlyArray<Page>, now: number) =>
  idle
    .filter(({ usedAt }) => now - usedAt < WAIT_MS)
    .toSorted(
      (one, other) =>
        Number(isPrepared(other)) - Number(isPrepared(one)) || other.usedAt - one.usedAt,
    )
    .slice(0, AT_MOST);
