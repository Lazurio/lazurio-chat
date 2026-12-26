import {
  ArrowDown,
  ArrowDownIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  QuoteIcon,
  ShieldIcon,
} from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { iconPaths } from "./paths";

it("draws the same Lazurio arrow with either import spelling", () => {
  for (const Arrow of [ArrowDown, ArrowDownIcon]) {
    const svg = renderToStaticMarkup(<Arrow />);
    expect(svg).toContain(`d="${iconPaths.lower}"`);
    expect(svg).toContain('stroke-width="1.65"');
    expect(svg).toContain('aria-hidden="true"');
  }
});

it("resolves saved project icons and legacy aliases without losing the rest of the picker", async () => {
  const { lucideIconByName, lucideIconNames } = await import("~/lib/lucideIconByName");
  expect(lucideIconByName("arrow-down")).toBe(ArrowDownIcon);
  expect(lucideIconByName("more-horizontal")).toBe(EllipsisIcon);
  expect(lucideIconByName("loader-circle")).toBe(LoaderCircleIcon);
  expect(lucideIconByName("create-lucide-icon")).toBeUndefined();
  expect(lucideIconNames.filter((name) => !lucideIconByName(name))).toEqual([]);
});

it("keeps the original loading indicator, quotation marks and unchecked shield", async () => {
  const original = await import("lucide-react/dist/esm/lucide-react.js");
  expect(LoaderCircleIcon).toBe(original.LoaderCircleIcon);
  expect(QuoteIcon).toBe(original.QuoteIcon);
  expect(ShieldIcon).toBe(original.ShieldIcon);
});
