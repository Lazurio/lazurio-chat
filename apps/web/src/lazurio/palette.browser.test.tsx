import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { Button } from "~/components/ui/button";
import { applyThemePalette } from "~/themePalette";
import { render } from "../../test/render";

const root = document.documentElement;
type Rgb = readonly [number, number, number];

/** What the browser paints for a CSS color. */
function painted(color: string): Rgb {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function contrast(first: string, second: string): number {
  const luminance = (color: string) =>
    painted(color)
      .map((value) => value / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
  const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high! + 0.05) / (low! + 0.05);
}

function wearTheme(id: string, mode: "light" | "dark"): Disposable {
  root.classList.toggle("dark", mode === "dark");
  applyThemePalette(id, mode);
  return {
    [Symbol.dispose]() {
      applyThemePalette("light", "light");
      root.classList.remove("dark");
    },
  };
}

it.each(
  BUILT_IN_THEMES.flatMap((theme) => (["light", "dark"] as const).map((mode) => ({ theme, mode }))),
)("paints $theme.id $mode as the design does", async ({ theme, mode }) => {
  using _theme = wearTheme(theme.id, mode);
  await using screen = await render(
    <>
      <div data-testid="sidebar" className="bg-sidebar" />
      <Button>Save</Button>
      <button type="button" className="bg-message-action text-message-action-foreground">
        Send
      </button>
      <button type="button" disabled className="bg-message-action disabled:opacity-64">
        Empty
      </button>
      <p className="chat-markdown">
        <a href="https://example.com/">Link</a>
      </p>
    </>,
  );
  const styles = (element: { element: () => Element }) => getComputedStyle(element.element());

  const accent = (mode === "light" ? theme.colors : theme.variants!.dark!).accent;
  const sidebar = mode === "light" ? "3.5%, #f9f9fa" : "6%, #0f0f10";
  const expected = painted(`color-mix(in oklab, ${accent} ${sidebar})`);
  painted(styles(screen.getByTestId("sidebar")).backgroundColor).forEach((value, index) =>
    expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(1),
  );

  const save = styles(screen.getByRole("button", { name: "Save" }));
  expect(painted(save.color)).toEqual(painted("#152239"));
  expect(contrast(save.color, save.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  const send = styles(screen.getByRole("button", { name: "Send" }));
  expect(contrast(send.color, send.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  if (mode === "dark") expect(painted(send.backgroundColor)).toEqual(painted("#edeef3"));
  const waiting = styles(screen.getByRole("button", { name: "Empty" }));
  expect(waiting.opacity).toBe("1");
  expect(contrast(waiting.color, waiting.backgroundColor)).toBeGreaterThanOrEqual(3);

  const link = styles(screen.getByRole("link", { name: "Link" }));
  for (const surface of ["--background", "--card", "--message-surface"]) {
    const color = getComputedStyle(root).getPropertyValue(surface);
    expect(contrast(link.color, color), surface).toBeGreaterThanOrEqual(4.5);
  }
});
