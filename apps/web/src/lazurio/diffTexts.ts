import { type DiffsMessages, i18n } from "@pierre/diffs";
import { getLocale, getMessages, msg, onLocaleChange } from "gt-react";

/**
 * What the diff library writes into changes and into the search of the file editor. It stays
 * English until it is given messages. It fills in the values itself, and a catalog keeps the
 * braces of a plain message as they are.
 */
export const DIFF_TEXTS: DiffsMessages = {
  unmodifiedLines: msg("{count, plural, one {# unmodified line} other {# unmodified lines}}"),
  unknownUnmodifiedLines: msg("More unchanged context may be available"),
  expandAll: msg("Expand all"),
  noNewlineAtEndOfFile: msg("No newline at end of file"),
  acceptCurrentChange: msg("Accept current change"),
  acceptIncomingChange: msg("Accept incoming change"),
  acceptBoth: msg("Accept both"),
  searchPlaceholder: msg("Search"),
  replacePlaceholder: msg("Replace"),
  noSearchResults: msg("No results"),
  searchResultCount: msg("{count, plural, one {# result} other {# results}}"),
  searchResultPosition: msg("{index} of {count}"),
  matchCase: msg("Match Case"),
  wholeWord: msg("Whole Word"),
  regularExpression: msg("Regexp"),
  replaceMatch: msg("Replace"),
  replaceAllMatches: msg("Replace All"),
  previousMatch: msg("Previous"),
  nextMatch: msg("Next"),
  closeSearch: msg("Close"),
  toggleReplace: msg("Toggle Replace"),
};

async function translateDiffTexts(): Promise<void> {
  const locale = getLocale();
  const m = await getMessages();
  if (locale !== getLocale()) return;
  const messages = Object.fromEntries(
    Object.entries(DIFF_TEXTS).map(([key, text]) => [key, m(text)]),
  );
  i18n.set({ locale, messages });
}

onLocaleChange(() => void translateDiffTexts());
void translateDiffTexts();
