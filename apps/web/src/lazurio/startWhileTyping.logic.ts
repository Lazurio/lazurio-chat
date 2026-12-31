/** The server lets an agent wait a minute. Someone who still types says so again before that. */
const REPEAT_AFTER_MS = 40_000;
/** After a break this long the waiting agent is gone, and going on counts as starting to type. */
const BREAK_MS = 60_000;

/** Decides at which changes of a text the server hears that a person types. */
export function makeTypingReports() {
  let last: { readonly key: string; readonly toldAt: number; typedAt: number } | undefined;
  return {
    /** `key` names the thread and the agent. `once` is for a connection that may cost money. */
    isDue: (key: string, at: number, once: boolean): boolean => {
      if (last?.key === key && at - last.typedAt < BREAK_MS) {
        last.typedAt = at;
        if (once || at - last.toldAt < REPEAT_AFTER_MS) return false;
      }
      last = { key, toldAt: at, typedAt: at };
      return true;
    },
  };
}

/** A phone can be on a connection that is paid by the byte, and most do not say so. */
export const mayBeMetered = (
  connection: { readonly saveData?: boolean; readonly type?: string } | undefined,
  hasFinePointer: boolean,
): boolean => connection?.saveData === true || connection?.type === "cellular" || !hasFinePointer;
