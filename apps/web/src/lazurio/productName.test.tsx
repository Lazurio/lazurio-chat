import { msg, part, plural, Var } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import cs from "../i18n/translations/cs.json";
import en from "../i18n/translations/en.json";
import { getMessages, mSource, nameCatalog, T, useGT, useMessages } from "./productName";

function mentions(catalog: Record<string, unknown>) {
  return Object.keys(catalog)
    .filter((key) => /T3[ -]Code/.test(JSON.stringify(catalog[key])))
    .sort();
}

it("requires a Czech decision on every upstream product name", () => {
  for (const key of mentions(en)) {
    const translation = cs[key as keyof typeof cs];
    expect(translation, key).toBeDefined();
    expect(translation, key).not.toEqual(en[key as keyof typeof en]);
  }
  expect(nameCatalog(cs)).toEqual(cs);
  // Czech also names upstream's users where a usage figure compares the person with them.
  // English says "people" there, and so may every other language.
  const named = new Set(mentions(en));
  const kept = mentions(cs).filter((key) => named.has(key));
  const catalogs = import.meta.glob<Record<string, unknown>>("../i18n/translations/*.json", {
    eager: true,
    import: "default",
  });
  for (const [file, catalog] of Object.entries(catalogs)) {
    expect(
      mentions(nameCatalog(catalog)).filter((key) => named.has(key)),
      file,
    ).toEqual(kept);
  }
});

it("names only the source, including compiled tags, and keeps variables and factual references", async () => {
  const title = "My T3 Code thread";
  const message = msg`Open ${{ title }} in T3 Code`;
  const expected = "Open My T3 Code thread in Lazurio Chat";
  function Example() {
    const gt = useGT();
    const m = useMessages();
    expect(gt`Open ${{ title }} in T3 Code`).toBe(expected);
    expect(gt({ context: "menu" })`Open ${{ title }} in T3 Code`).toBe(expected);
    expect(
      Reflect.apply(gt, undefined, [
        { $_tree: ["Open ", ["title"], " in T3 Code"], $_hash: "example" },
        { title },
      ]),
    ).toBe(expected);
    expect(
      gt`${plural({ count: 2 }, { one: part`T3 Code item`, other: part`T3 Code items` })}`,
    ).toBe("Lazurio Chat items");
    expect(m(message)).toBe(expected);
    expect(m(msg("Get T3 Code"))).toBe("Get T3 Code");
    expect(gt`It really helps T3 Code grow.`).toBe("It really helps T3 Code grow.");
    const serverLabel = "Studio";
    expect(
      gt`Update the T3 Code desktop app that runs the ${{ serverLabel }}? It will close and relaunch on that machine.`,
    ).toBe(
      "Update the T3 Code desktop app that runs the Studio? It will close and relaunch on that machine.",
    );
    return (
      <T>
        Open <Var>{title}</Var> in T3 Code
      </T>
    );
  }
  expect(renderToStaticMarkup(<Example />)).toBe(expected);
  expect(renderToStaticMarkup(<T>Get T3 Code</T>)).toBe("Get T3 Code");
  expect(mSource(message)).toBe(expected);
  for (const text of [
    "Preview is only available in the T3 Code desktop app.",
    "Open T3 Code in the desktop app to use the in-app preview.",
  ]) {
    expect(mSource(msg(text))).toBe(text);
  }
  expect((await getMessages())(message)).toBe(expected);
  expect(mSource(msg("T3 Code, T3 Connect and T3 Chat"))).toBe(
    "Lazurio Chat, T3 Connect and T3 Chat",
  );
});
