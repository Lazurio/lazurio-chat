import { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
/** Approvals lists what waits in both, so they start hidden. */
export const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [
  "pullRequests",
  "issues",
];

export const hiddenEntriesAreDefault = (entries: typeof HiddenNavigationEntries.Type) =>
  entries.length === DEFAULT_HIDDEN_ENTRIES.length &&
  DEFAULT_HIDDEN_ENTRIES.every((entry) => entries.includes(entry));

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}
