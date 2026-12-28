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

it("leaves no English inside a Czech sentence", () => {
  const originals = en as unknown as Readonly<Record<string, Sentence>>;
  const translations = Object.entries(cs as unknown as Readonly<Record<string, Sentence>>);

  expect(
    translations.filter(([key, translation]) => showsOriginal(originals[key], translation)),
  ).toEqual([]);
});
