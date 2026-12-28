import type { TimelineEntry } from "../session-logic";

/**
 * How many steps a finished reply folds away. Work the server has not sent yet is one entry that
 * says how many it stands for.
 */
export const countSteps = (entries: ReadonlyArray<TimelineEntry | undefined>): number =>
  entries.reduce((total, entry) => {
    if (entry === undefined) return total;
    if (entry.kind !== "work") return total + 1;
    if (entry.entry.sourceActivityKind === "context-compaction") return total;
    return total + (entry.entry.projectedItem?.item.deferredWork?.itemCount ?? 1);
  }, 0);
