import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The route loads ChatView lazily, and its first transform would count into the test's timeout.
import "~/components/ChatView";
import { useRightPanelStore } from "~/rightPanelStore";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";
import { act } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const shell = vi.hoisted(() => ({ served: true }));
vi.mock(import("./shellScript"), () => ({
  loadShell: async () => {
    if (!shell.served) throw new TypeError("Failed to fetch");
    const { subscribePanel } = await import("../../test/fakeShell");
    return { subscribePanel };
  },
}));

const LONG = Array.from({ length: 12 }, (_, line) => `Line ${line} of an unsent message`).join(
  "\n",
);

async function openThread(name: string, [width, height]: readonly [number, number]) {
  await using stack = new AsyncDisposableStack();
  fakeShell.resetShell();
  await page.viewport(width, height);
  const thread = threadWithHistory(name, 12);
  stack.use(installFakeEnvironment([thread]));
  const { router } = stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  await expect.element(composer).toBeInTheDocument();
  const opened = stack.move();
  return {
    ref: scopeThreadRef(ENVIRONMENT_ID, thread.id),
    router,
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

const composer = page.getByTestId("composer-editor");
const figure = page.getByRole("button", { name: "Buddy", exact: true });
const part = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
const write = async (text: string) => {
  const collapsed = page.getByRole("button", { name: "Expand composer" });
  if (collapsed.query()) await collapsed.click();
  await composer.click();
  await cdp().send("Input.insertText", { text });
};

/** The figure and the free place of the same size to its left. */
function pair() {
  const { left, right, top, bottom } = figure.element().getBoundingClientRect();
  return { left: left - 68, right, top, bottom };
}
const apart = (a: ReturnType<typeof pair>, b: DOMRect) =>
  a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
const expectClear = (...selectors: ReadonlyArray<string>) =>
  vi.waitFor(() => {
    const place = pair();
    expect(place.left).toBeGreaterThanOrEqual(0);
    expect(place.right).toBeLessThanOrEqual(window.innerWidth);
    expect(place.top).toBeGreaterThanOrEqual(0);
    for (const selector of selectors) {
      expect(apart(place, part(selector)), selector).toBe(true);
    }
  });
const atEnd = ({ scrollTop, scrollHeight, clientHeight }: Element) =>
  scrollHeight - scrollTop - clientHeight < 100;
const COMPOSER = "[data-chat-composer-stack]";
const TERMINAL = '[data-terminal-owner="drawer"]';
const PANEL = '[data-preview-panel-mode="inline"]';

// First, as an element stays defined for the rest of the file.
it("leaves the chat as it is without the shell and without a Buddy in the account", async () => {
  const errors: Array<unknown> = [];
  const note = (event: ErrorEvent | PromiseRejectionEvent) => errors.push(event);
  window.addEventListener("error", note);
  window.addEventListener("unhandledrejection", note);
  shell.served = false;
  try {
    await using _thread = await openThread("no-buddy", [1280, 800]);
    const element = document.querySelector("lazurio-buddy")!;
    await expect.element(figure).not.toBeInTheDocument();
    expect(element.getBoundingClientRect().height).toBe(0);

    fakeShell.setShell({ buddy: false });
    fakeShell.defineBuddy();
    await expect.element(figure).not.toBeInTheDocument();
    await write("still works");
    await expect.element(composer).toHaveTextContent("still works");

    await act(() => fakeShell.setShell({ buddy: true }));
    await expect.element(figure).toBeVisible();
    // Another account, or none: he leaves with it.
    await act(() => fakeShell.setShell({ buddy: false }));
    await expect.element(figure).not.toBeInTheDocument();
    await expect.element(composer).toHaveTextContent("still works");
    expect(errors).toEqual([]);
  } finally {
    shell.served = true;
    window.removeEventListener("error", note);
    window.removeEventListener("unhandledrejection", note);
  }
});

it.each([
  ["wide", [1600, 900]],
  ["laptop", [1280, 800]],
  ["tablet", [820, 1180]],
  ["phone", [390, 844]],
] as const)("stands clear of the composer and the terminal on a %s", async (name, size) => {
  fakeShell.defineBuddy();
  await using thread = await openThread(`clear-${name}`, size);
  await expectClear(COMPOSER);
  if (name === "phone") await expectClear('[aria-label="Bottom navigation"]');
  await write(LONG);
  await expectClear(COMPOSER);
  act(() => useTerminalUiStateStore.getState().setTerminalOpen(thread.ref, true));
  await vi.waitFor(() => expect(part(TERMINAL).height).toBeGreaterThan(100));
  await expectClear(COMPOSER, TERMINAL);
});

it("moves out of the right panel's way and leaves while it covers the chat", async () => {
  fakeShell.defineBuddy();
  await using thread = await openThread("panel", [1600, 900]);
  const { right } = figure.element().getBoundingClientRect();
  act(() => useRightPanelStore.getState().open(thread.ref, "diff"));
  await vi.waitFor(() => expect(part(PANEL).width).toBeGreaterThan(200));
  await expectClear(COMPOSER, PANEL);

  await page.getByRole("button", { name: "Maximize panel" }).click();
  await expect.element(figure).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Restore panel size" }).click();
  await expectClear(COMPOSER, PANEL);
  act(() => useRightPanelStore.getState().close(thread.ref));
  await vi.waitFor(() => expect(figure.element().getBoundingClientRect().right).toBe(right));
});

it("opens and closes his window over an unsent message and gives the focus back", async () => {
  fakeShell.defineBuddy();
  await using thread = await openThread("window", [1280, 800]);
  await write(LONG);
  const editor = composer.element();
  const timeline = document.querySelector(".messages-timeline-scroll")!;
  // A person's scroll, as the timeline follows its end otherwise.
  const { left, top } = timeline.getBoundingClientRect();
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: left + 50,
    y: top + 50,
    deltaX: 0,
    deltaY: -600,
  });
  await vi.waitFor(() => expect(atEnd(timeline)).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const { scrollTop } = timeline;
  const text = editor.textContent;

  (figure.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const dialog = page.getByRole("dialog", { name: "Buddy" });
  await expect.element(dialog).toBeVisible();
  const frame = dialog.element().querySelector("iframe")!;
  await vi.waitFor(() => expect(frame.contentDocument?.querySelector("input")).toBeTruthy());
  frame.contentDocument!.querySelector("input")!.focus();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();

  // Chat takes the focus two frames after the window has it again, unless a control keeps it.
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(figure.element().matches(":focus")).toBe(true);
  expect(composer.element()).toBe(editor);
  expect(editor.textContent).toBe(text);
  expect(timeline.scrollTop).toBe(scrollTop);

  // His window stays as it is while the page under it changes.
  await userEvent.keyboard("{Enter}");
  await expect.element(dialog).toBeVisible();
  await act(() => thread.router.navigate({ to: "/lazurio/$screen", params: { screen: "files" } }));
  await expect.element(composer).not.toBeInTheDocument();
  await expect.element(dialog).toBeVisible();
  expect(frame.isConnected).toBe(true);
  // No chat, so he is back in the corner.
  expect(figure.element().getBoundingClientRect().bottom).toBe(window.innerHeight - 22);
});

it("closes his window when the phone's navigation leads elsewhere", async () => {
  fakeShell.defineBuddy();
  await using _thread = await openThread("navigation", [390, 844]);
  await write("unsent words");
  await figure.click();
  const dialog = page.getByRole("dialog", { name: "Buddy" });
  await expect.element(dialog).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(page.getByRole("region", { name: "More" })).toBeVisible();
  await expect.element(composer).toHaveTextContent("unsent words");
});
