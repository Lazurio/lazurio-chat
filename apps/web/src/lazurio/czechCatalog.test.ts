import { expect, it } from "vite-plus/test";

import cs from "../i18n/translations/cs.json";
import en from "../i18n/translations/en.json";

/** One sentence of a catalog: plain text, one piece, or several. A nested list is a value's name. */
type Sentence = string | Piece | ReadonlyArray<string | Piece | ReadonlyArray<unknown>>;
interface Piece {
  readonly i: number;
  readonly v?: string;
  readonly c?: Sentence;
  readonly d?: { readonly b?: Readonly<Record<string, Sentence>> };
}

const piecesOf = (sentence: Sentence) =>
  [sentence].flat().filter((piece): piece is Piece => typeof piece === "object" && "i" in piece);

/** GT renders the original where that has several pieces and the translation has one outside a list. */
function showsOriginal(source: Sentence | undefined, target: Sentence | undefined): boolean {
  if (source === undefined || typeof target === "string") return false;
  if (target === undefined || (Array.isArray(source) && !Array.isArray(target))) return true;
  return piecesOf(target).some((piece) => {
    const original = piecesOf(source).find(({ i }) => i === piece.i);
    const branches = original?.d?.b;
    if (!branches) return piece.v === undefined && showsOriginal(original?.c, piece.c);
    return Object.entries(piece.d?.b ?? {}).some(([name, branch]) =>
      showsOriginal(branches[name] ?? branches.other, branch),
    );
  });
}

const originals = en as unknown as Readonly<Record<string, Sentence>>;
const translations = Object.entries(cs as unknown as Readonly<Record<string, Sentence>>);

/** What a search in Settings matches. Nobody reads it, so it stays the way people type. */
const isSearchWords = (sentence: Sentence | undefined) =>
  typeof sentence === "string" && /^[\p{Ll}\d ]+$/u.test(sentence);

it("leaves no English inside a Czech sentence", () => {
  expect(
    translations.filter(([key, translation]) => showsOriginal(originals[key], translation)),
  ).toEqual([]);
});

it("writes Chat with a capital letter, as the name of a thread", () => {
  // Left alone: t3.chat, chatgpt.com, and "chatovací", which describes other companies' apps.
  const lowercase = /(?<![\p{L}\d.])chat(?!gpt|ovac)/u;

  expect(
    translations.filter(
      ([key, translation]) =>
        !isSearchWords(originals[key]) && lowercase.test(JSON.stringify(translation)),
    ),
  ).toEqual([]);
});

/** Threads that are not a Chat of this app. Named by the English original, so a new key keeps them. */
const notAChat = [
  // A review discussion on the code host, which has to be resolved before merging.
  /^"Resolve all threads before merging"$/,
  // The ID of Codex's own thread, sent to OpenAI with feedback. The Chat has a different ID.
  /Thread ID: |feedback thread ID|^"Could not copy thread ID"$/,
];

it("calls a thread a Chat", () => {
  expect(
    translations.filter(([key, translation]) => {
      const original = originals[key];
      const isAnotherThread = notAChat.some((pattern) => pattern.test(JSON.stringify(original)));
      return (
        !isSearchWords(original) && !isAnotherThread && /vlák/iu.test(JSON.stringify(translation))
      );
    }),
  ).toEqual([]);
});
