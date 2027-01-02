// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection and the Platform script are fake, as in the other tests of the whole app.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The route loads ChatView lazily, and its first transform would count into the test's timeout.
import "~/components/ChatView";
import { shouldRefocusComposerOnWindowFocus } from "~/components/ChatView.logic";
import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { applyPreviewServerSnapshot, resetPreviewStateForTests } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { fakeApprovals } from "../../test/fakeApprovals";
import { option, threadThatWaits } from "../../test/fakeQuestions";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";
import { act } from "../../test/render";
import { figurePlaceAtom } from "./figurePlace";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const { shell } = vi.hoisted(() => ({
  shell: { load: (): Promise<unknown> => Promise.reject(new Error("No shell")) },
}));
vi.mock("./shellScript", () => ({ loadShell: () => shell.load() }));
const loadFakeShell = async () => ({ subscribePanel: fakeShell.subscribePanel });
shell.load = loadFakeShell;

const figure = page.getByRole("button", { name: "Buddy", exact: true });
const composer = page.getByTestId("composer-editor");
const part = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
/** The whole app draws here, which takes more than the usual second on a loaded runner. */
const settles = (check: () => void) => vi.waitFor(check, { timeout: 8000 });
const COMPOSER = "[data-chat-composer-stack]";
const TERMINAL = '[data-terminal-owner="drawer"]';
const PANEL = '[data-preview-panel-mode="inline"]';
const PREVIEW = "[data-preview-mini-player]";
const ITEM = "[data-approval-detail]";
const DECISION = "[data-approval-decision]";
const SHEET = '[data-slot="sheet-viewport"]:not([hidden])';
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

async function write(text: string) {
  const collapsed = page.getByRole("button", { name: "Expand composer" });
  if (collapsed.query()) await collapsed.click();
  await composer.click();
  await cdp().send("Input.insertText", { text });
}

const apart = (a: DOMRect, b: DOMRect) =>
  a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
const expectClear = (...selectors: ReadonlyArray<string>) =>
  settles(() => {
    const place = figure.element().getBoundingClientRect();
    expect(place.left).toBeGreaterThanOrEqual(0);
    expect(place.right).toBeLessThanOrEqual(window.innerWidth);
    expect(place.top).toBeGreaterThanOrEqual(0);
    for (const selector of selectors) {
      expect(apart(place, part(selector)), selector).toBe(true);
    }
  });
const atEnd = ({ scrollTop, scrollHeight, clientHeight }: Element) =>
  scrollHeight - scrollTop - clientHeight < 100;

// First, as an element stays defined for the rest of the file.
it("leaves the chat as it is without the shell and without a Buddy in the account", async () => {
  const errors: Array<unknown> = [];
  const note = (event: ErrorEvent | PromiseRejectionEvent) => errors.push(event);
  window.addEventListener("error", note);
  window.addEventListener("unhandledrejection", note);
  shell.load = () => Promise.reject(new TypeError("Failed to fetch"));
  try {
    await using thread = await openThread("no-buddy", [900, 900]);
    const element = document.querySelector("lazurio-buddy")!;
    await expect.element(figure).not.toBeInTheDocument();
    expect(element.getBoundingClientRect().height).toBe(0);
    // Nothing of the chat is measured or followed for him, not even its right panel as a sheet.
    const underSheet = () => element.parentElement!.hasAttribute("data-under-sheet");
    act(() => useRightPanelStore.getState().open(thread.ref, "diff"));
    await settles(() => expect(part(SHEET).width).toBeGreaterThan(200));
    expect(appAtomRegistry.get(figurePlaceAtom)).toBeUndefined();
    expect(underSheet()).toBe(false);

    fakeShell.setShell({ buddy: false });
    fakeShell.defineBuddy();
    await settles(() => expect(underSheet()).toBe(true));
    expect(appAtomRegistry.get(figurePlaceAtom)).toBeDefined();
    act(() => useRightPanelStore.getState().close(thread.ref));
    await settles(() => expect(underSheet()).toBe(false));
    await expect.element(figure).not.toBeInTheDocument();
    await write("still works");

    await act(() => fakeShell.setShell({ buddy: true }));
    await expect.element(figure).toBeVisible();
    // Another account, or none: he leaves with it.
    await act(() => fakeShell.setShell({ buddy: false }));
    await expect.element(figure).not.toBeInTheDocument();
    await expect.element(composer).toHaveTextContent("still works");
    expect(errors).toEqual([]);
  } finally {
    shell.load = loadFakeShell;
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
  await write(LONG);
  await expectClear(COMPOSER);
  act(() => useTerminalUiStateStore.getState().setTerminalOpen(thread.ref, true));
  await settles(() => expect(part(TERMINAL).height).toBeGreaterThan(100));
  await expectClear(COMPOSER, TERMINAL);
});

it("moves out of the right panel's way and leaves while it covers the chat", async () => {
  fakeShell.defineBuddy();
  await using thread = await openThread("panel", [1600, 900]);
  const { right } = figure.element().getBoundingClientRect();
  act(() => useRightPanelStore.getState().open(thread.ref, "diff"));
  await settles(() => expect(part(PANEL).width).toBeGreaterThan(200));
  await expectClear(COMPOSER, PANEL);

  await page.getByRole("button", { name: "Maximize panel" }).click();
  await expect.element(figure).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Restore panel size" }).click();
  await expectClear(COMPOSER, PANEL);
  act(() => useRightPanelStore.getState().close(thread.ref));
  await settles(() => expect(figure.element().getBoundingClientRect().right).toBe(right));
});

it.each([
  ["computer", [1440, 900]],
  ["phone", [390, 844]],
] as const)("keeps off the floating preview of an agent's page on a %s", async (name, size) => {
  fakeShell.defineBuddy();
  await using thread = await openThread(`preview-${name}`, size);
  using stack = new DisposableStack();
  stack.defer(resetPreviewStateForTests);
  const player = usePreviewMiniPlayerStore.getState();
  stack.defer(() => player.removeThread(thread.ref));
  await expectClear(COMPOSER);
  const { right, bottom } = figure.element().getBoundingClientRect();

  await act(() => {
    applyPreviewServerSnapshot(thread.ref, {
      threadId: thread.ref.threadId,
      tabId: "form",
      navStatus: { _tag: "Success", url: "https://example.com/", title: "A form" },
      canGoBack: false,
      canGoForward: false,
      runtime: "server",
      updatedAt: "2026-12-30T00:00:00.000Z",
    });
    player.open(thread.ref, browserMiniPlayerSource("form"));
  });
  await settles(() => expect(part(PREVIEW).width).toBeGreaterThan(100));
  await expectClear(COMPOSER, PREVIEW);

  // The person drags it, over him as well, and he makes room each time.
  const chat = document.querySelector(PREVIEW)!.parentElement!.getBoundingClientRect();
  const { width, height } = part(PREVIEW);
  for (const [x, y] of [
    [chat.width - width - 12, 12],
    [chat.width - width - 12, (chat.height - height) / 2],
    [12, 12],
  ] as const) {
    await act(() => player.move(thread.ref, "browser:form", { x, y }));
    await settles(() => expect(part(PREVIEW).top - chat.top).toBeCloseTo(y, 0));
    await expectClear(COMPOSER, PREVIEW);
  }

  await act(() => player.close(thread.ref));
  await settles(() => {
    expect(figure.element().getBoundingClientRect()).toMatchObject({ right, bottom });
  });
});

it.each([
  ["computer", [1440, 900]],
  ["phone", [390, 844]],
] as const)("keeps off the open item of Approvals on a %s", async (name, size) => {
  fakeShell.resetShell();
  fakeShell.defineBuddy();
  await page.viewport(size[0], size[1]);
  // The tests before asked a server without Approvals, and those after must not find these.
  appAtomRegistry.reset();
  using stack = new DisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  const chat = threadThatWaits("asks", [
    { id: "short", questions: [{ question: "Which month?", options: [option("May")] }] },
  ]);
  const github = stack.use(fakeApprovals([chat]));
  // More than fits, so the buttons stay at the bottom, where he stands.
  github.request = { ...github.request, body: Array(30).fill("A long request.").join("\n\n") };
  await using _screen = await openApp("/approvals");
  const corner = () => window.innerWidth - figure.element().getBoundingClientRect().right;
  const item = page.getByRole("link", { name: /Doprava v nabídce/ });
  await expect.element(item).toBeVisible();
  await settles(() => expect(corner()).toBe(22));

  // Beside the list he stands in its corner. Where the item takes the list's place, over the decision.
  const off = name === "phone" ? [DECISION] : [DECISION, ITEM];
  await item.click();
  await settles(() => expect(part(DECISION).height).toBeGreaterThan(30));
  await expectClear(...off);
  await page.getByRole("button", { name: "Return to author", exact: true }).click();
  await expect.element(page.getByRole("textbox", { name: "Reason" })).toBeVisible();
  await expectClear(...off);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expectClear(...off);
  if (name === "phone") await page.getByRole("button", { name: "Back to the list" }).click();
  else await page.getByRole("button", { name: "To check", exact: true }).click();
  await settles(() => expect(corner()).toBe(22));

  // The question of a Chat ends above him, or he stands over it.
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("link", { name: /Thread asks/ }).click();
  await expect.element(page.getByRole("radio", { name: "May" })).toBeVisible();
  await expectClear(...off);
});

it("opens and closes his window over an unsent message and gives the focus back", async () => {
  fakeShell.defineBuddy();
  await using thread = await openThread("window", [1280, 800]);
  await write(LONG);
  const editor = composer.element();
  const timeline = document.querySelector(".messages-timeline-scroll")!;
  // A person's scroll, as the timeline follows its end otherwise.
  const { left, top } = timeline.getBoundingClientRect();
  const settled = new Promise((resolve) =>
    timeline.addEventListener("scrollend", resolve, { once: true }),
  );
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: left + 50,
    y: top + 50,
    deltaX: 0,
    deltaY: -600,
  });
  await settles(() => expect(atEnd(timeline)).toBe(false));
  await settled;
  const { scrollTop } = timeline;
  const text = editor.textContent;

  (figure.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const dialog = page.getByRole("dialog", { name: "Buddy" });
  await expect.element(dialog).toBeVisible();
  const frame = dialog.element().querySelector("iframe")!;
  await settles(() => expect(frame.contentDocument?.querySelector("input")).toBeTruthy());
  frame.contentDocument!.querySelector("input")!.focus();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();

  await settles(() => expect(figure.element().matches(":focus")).toBe(true));
  // The page has the focus again, and Chat leaves it on the figure instead of the composer.
  expect(shouldRefocusComposerOnWindowFocus(document.activeElement, null)).toBe(false);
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

it.each([
  ["phone", [390, 844]],
  ["tablet with the terminal", [900, 900]],
  ["laptop with the terminal", [1280, 800]],
] as const)("shows his window over the header and under what opens on a %s", async (name, size) => {
  fakeShell.defineBuddy();
  await using thread = await openThread(`layer-${size[0]}`, size);
  const phone = name === "phone";
  if (phone) {
    // His window reaches the header once the draft lifts the figure.
    await write(LONG);
    await expectClear(COMPOSER);
  } else {
    act(() => useTerminalUiStateStore.getState().setTerminalOpen(thread.ref, true));
    await settles(() => expect(part(TERMINAL).height).toBeGreaterThan(100));
    await expectClear(COMPOSER, TERMINAL);
  }
  await figure.click();
  const dialog = page.getByRole("dialog", { name: "Buddy" });
  await expect.element(dialog).toBeVisible();
  // The shortcuts below belong to the page, not to his frame.
  (document.activeElement as HTMLElement).blur();
  const area = dialog.element().getBoundingClientRect();
  const at = (x: number, y: number) => document.elementFromPoint(x, y);
  // The header's buttons that his window reaches.
  const covered = [
    ...document.querySelectorAll(
      "[data-workspace-titlebar-controls] button, [data-sidebar-control] button",
    ),
  ]
    .map((button) => button.getBoundingClientRect())
    .map(({ left, right, top, bottom }) => [(left + right) / 2, (top + bottom) / 2] as const)
    .filter(([x, y]) => x > area.left && x < area.right && y > area.top && y < area.bottom);
  expect(covered.length).toBeGreaterThan(0);
  for (const [x, y] of covered) expect(at(x, y)?.localName).toBe("lazurio-buddy");

  const inside = [area.left + 20, area.top + area.height / 2] as const;
  if (phone) {
    await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
    await settles(() =>
      expect(at(...inside)?.closest('[data-slot="sheet-viewport"]')).toBeTruthy(),
    );
    await userEvent.keyboard("{Escape}");
    await settles(() => expect(at(...inside)?.localName).toBe("lazurio-buddy"));
  }
  // The right panel is a sheet up to 1023 px, on a tablet one that leaves the chat in use.
  if (size[0] < 1024) {
    act(() => useRightPanelStore.getState().open(thread.ref, "diff"));
    await settles(() =>
      expect(at(...inside)?.closest('[data-slot="sheet-viewport"]')).toBeTruthy(),
    );
    act(() => useRightPanelStore.getState().close(thread.ref));
    await settles(() => expect(at(...inside)?.localName).toBe("lazurio-buddy"));
  }
  await userEvent.keyboard("{ControlOrMeta>}k{/ControlOrMeta}");
  await settles(() => expect(at(...inside)?.closest('[data-slot^="command-dialog"]')).toBeTruthy());
});

const buddyDialog = page.getByRole("dialog", { name: "Buddy" });
const navigation = page.getByRole("navigation", { name: "Bottom navigation" });
/** The figure's distance from the bottom navigation. */
const overNavigation = () =>
  navigation.element().getBoundingClientRect().top -
  figure.element().getBoundingClientRect().bottom;

it("closes his window when the phone's navigation leads elsewhere", async () => {
  fakeShell.defineBuddy();
  await using _thread = await openThread("navigation", [390, 844]);
  await write("unsent words");
  await vi.waitFor(() => expect(overNavigation()).toBeGreaterThanOrEqual(0));
  await figure.click();
  await expect.element(buddyDialog).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect.element(buddyDialog).not.toBeInTheDocument();
  await expect.element(page.getByRole("region", { name: "More" })).toBeVisible();
  // The panel hides the chat, which stays in the page.
  expect(document.querySelector('[data-testid="composer-editor"]')!.textContent).toBe(
    "unsent words",
  );
});

it("stands in the corner of More, not over the chat that More hides", async () => {
  fakeShell.defineBuddy();
  await using thread = await openThread("more", [390, 844]);
  await write(LONG);
  await settles(() => expect(overNavigation()).toBeGreaterThan(100));
  await page.getByRole("button", { name: "More", exact: true }).click();
  await settles(() => expect(overNavigation()).toBe(22));
  // Back in the chat he is over the message again.
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await settles(() => expect(overNavigation()).toBeGreaterThan(100));

  // A maximized panel leaves him no room in the chat, which says nothing about More.
  act(() => {
    useRightPanelStore.getState().open(thread.ref, "diff");
    useRightPanelStore.getState().setMaximized(thread.ref, true);
  });
  await expect.element(figure).not.toBeInTheDocument();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await settles(() => expect(overNavigation()).toBe(22));
});

it("closes his window when Home or More in the phone's drawer leads elsewhere", async () => {
  fakeShell.defineBuddy();
  await using _thread = await openThread("drawer", [390, 844]);
  for (const name of ["More", "Home"]) {
    await figure.click();
    await expect.element(buddyDialog).toBeVisible();
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
    await page
      .getByRole("dialog", { name: "Threads" })
      .getByRole("button", { name, exact: true })
      .click();
    await expect.element(buddyDialog).not.toBeInTheDocument();
  }
});

it("leaves a chat too low for him, but not with his window open", async () => {
  fakeShell.defineBuddy();
  await using _thread = await openThread("low", [390, 844]);
  await write(LONG);
  await expectClear(COMPOSER);
  await page.viewport(390, 300);
  await expect.element(figure).not.toBeInTheDocument();
  await page.viewport(390, 844);
  await expectClear(COMPOSER);

  await figure.click();
  const frame = buddyDialog.element().querySelector("iframe")!;
  await settles(() => expect(frame.contentDocument?.querySelector("input")).toBeTruthy());
  const field = frame.contentDocument!.querySelector("input")!;
  field.focus();
  await page.viewport(390, 300);
  // The lowest corner gives the window the most room.
  await settles(() => expect(figure.element().getBoundingClientRect().bottom).toBe(300 - 22));
  await expect.element(buddyDialog).toBeVisible();
  await cdp().send("Input.insertText", { text: "still here" });
  expect(field.value).toBe("still here");
  await userEvent.keyboard("{Escape}");
  await expect.element(buddyDialog).not.toBeInTheDocument();
  await expect.element(figure).not.toBeInTheDocument();
});
