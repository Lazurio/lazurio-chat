// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { createModelCapabilities } from "@t3tools/shared/model";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { newThreadId } from "~/lib/utils";

import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const SPEED = {
  id: "serviceTier",
  label: "Speed",
  type: "select",
  options: [
    { id: "default", label: "Standard", isDefault: true },
    { id: "fast", label: "Fast" },
  ],
} as const;
const EFFORT = {
  id: "reasoningEffort",
  label: "Reasoning",
  type: "select",
  role: "reasoning",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
  ],
} as const;

const RAW_AUDIO = "t3code:voice-raw-audio:v1";

async function openPhone({ effort = true, mic = true, running = false, width = 390 } = {}) {
  await using stack = new AsyncDisposableStack();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  stack.defer(async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });
  await page.viewport(width, 844);
  // A phone's page does not zoom on a double tap. Here two quick taps would lose the second click.
  document.documentElement.style.touchAction = "manipulation";
  stack.defer(() => void document.documentElement.style.removeProperty("touch-action"));
  if (mic) localStorage.setItem(RAW_AUDIO, "true");
  stack.defer(() => localStorage.removeItem(RAW_AUDIO));
  const capabilities = createModelCapabilities({
    optionDescriptors: effort ? [EFFORT, SPEED] : [SPEED],
  });
  const thread = threadWithHistory(newThreadId(), 1);
  if (running) Object.assign(thread.runs.at(-1)!, { status: "running", completedAt: null });
  stack.use(
    installFakeEnvironment([thread], {
      acceptCommands: true,
      providers: [
        {
          ...CODEX_PROVIDER,
          models: CODEX_PROVIDER.models.map((model) => ({
            ...model,
            capabilities,
            supportsAudioInput: mic,
          })),
        },
      ],
    }),
  );
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await expect.element(attach).toBeVisible();
  return stack.move();
}

// "Attach files" is T3's button, which a tablet keeps.
const attach = page.getByRole("button", { name: /^Attach( files)?$/ });
const hint = page.getByRole("button", { name: "Expand composer" });
const mic = page.getByRole("button", { name: "Record audio" });
const send = page.getByRole("button", { name: /^(Send|Submit) message$/ });
const stop = page.getByRole("button", { name: "Stop generation" });
const editor = page.getByTestId("composer-editor");
const model = page.getByRole("button", { name: /^GPT-5\.4, / });
const slider = page.getByRole("slider", { name: "Reasoning" });
const sheet = page.getByRole("dialog", { name: "Choose model" });
const modelName = page.getByRole("button", { name: /^GPT-5\.4 ?(Low|Medium|High)$/ });
const box = (locator: { element(): Element }) => locator.element().getBoundingClientRect();
/** The field has not folded, looked at several times because folding waits for a frame. */
async function staysOpen() {
  let looks = 0;
  await vi.waitFor(() => {
    expect(hint.query()).toBeNull();
    expect(++looks).toBeGreaterThan(4);
  });
}

/** Where the test's frame shows a point of the page, in the coordinates of the browser. */
function inBrowser(x: number, y: number) {
  const frame = window.frameElement!.getBoundingClientRect();
  const scale = frame.width / window.innerWidth;
  return { x: frame.left + x * scale, y: frame.top + y * scale };
}
const middle = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return inBrowser(left + width / 2, top + height / 2);
};
async function touch(...points: { x: number; y: number }[]) {
  for (const [index, point] of points.entries()) {
    await cdp().send("Input.dispatchTouchEvent", {
      type: index === 0 ? "touchStart" : "touchMove",
      touchPoints: [point],
    });
  }
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
/** Taps once the element is uncovered and has stopped moving, as a person would. */
async function tap(locator: { element(): Element }) {
  let before = "";
  await vi.waitFor(() => {
    const element = locator.element();
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    expect(element === hit || element.contains(hit)).toBe(true);
    const now = [left, top, width, height].join();
    expect([before, (before = now)][0]).toBe(now);
  });
  await touch(middle(locator.element()));
}
async function write(text: string) {
  await tap(hint);
  await expect.element(editor).toHaveFocus();
  await cdp().send("Input.insertText", { text });
}
/** The conversation above the field, where there is nothing to press. */
const elsewhere = { element: () => document.querySelector(".messages-timeline-scroll")! };

it.each([390, 360])("rests in one row and opens for writing at %ipx", async (width) => {
  await using _app = await openPhone({ width });
  const row = [attach, hint, mic].map(box);
  for (const { height } of row) expect(height).toBe(44);
  expect(row[0]!.width).toBe(44);
  expect(row[2]!.width).toBe(44);
  expect(new Set(row.map(({ top }) => top)).size).toBe(1);
  expect(row[0]!.right).toBeLessThanOrEqual(row[1]!.left);
  expect(row[1]!.right).toBeLessThanOrEqual(row[2]!.left);
  expect(getComputedStyle(hint.element()).textAlign).toBe("center");
  expect(send.query()).toBeNull();
  expect(model.query()).toBeNull();

  await tap(hint);
  await expect.element(editor).toHaveFocus();
  await expect.element(mic).toBeVisible();
  await expect.element(send).not.toBeInTheDocument();
  // The row under the text: plus, the model with its effort, the microphone.
  for (const locator of [attach, model, mic]) {
    expect(box(locator).height).toBe(44);
    expect(box(locator).top).toBeGreaterThanOrEqual(box(editor).bottom - 4);
  }
  expect(box(model).left).toBe(box(attach).right);
  await expect.element(model).toHaveTextContent("GPT-5.4Medium");

  await cdp().send("Input.insertText", { text: "Compare both offers" });
  await expect.element(send).toBeEnabled();
  await expect.element(mic).not.toBeInTheDocument();
  expect(box(send).height).toBe(44);
  await tap(send);
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "message.dispatch", text: "Compare both offers" }),
    ),
  );
});

it("offers what to attach in a sheet from below, at rest and while writing", async () => {
  await using _app = await openPhone();
  const input = document.querySelector<HTMLInputElement>("[data-chat-composer-form] [type=file]")!;
  const asked: Array<readonly unknown[]> = [];
  vi.spyOn(input, "click").mockImplementation(() => {
    // A browser opens the phone's picker only within the tap itself.
    asked.push([input.accept, input.getAttribute("capture"), input.multiple]);
    expect(navigator.userActivation.isActive).toBe(true);
  });
  const menu = page.getByRole("menu", { name: "Attach" });
  const choose = async (name: RegExp) => {
    await tap(attach);
    await vi.waitFor(() => {
      expect(box(menu)).toMatchObject({ left: 0, width: 390, bottom: 844 });
    });
    const item = menu.getByRole("menuitem", { name });
    expect(box(item).height).toBeGreaterThanOrEqual(56);
    await tap(item);
    await expect.element(menu).not.toBeInTheDocument();
  };
  await choose(/^Camera/);
  await choose(/^Photos/);
  await tap(hint);
  await expect.element(editor).toHaveFocus();
  await choose(/^Files/);
  expect(asked).toEqual([
    ["image/*", "environment", false],
    ["image/*,video/*", null, true],
    ["", null, true],
  ]);
  await expect.element(model).toBeVisible();

  // Closing has a name of its own, and nothing moves for whoever asked for less motion.
  await cdp().send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await tap(attach);
  await expect.element(menu).toBeVisible();
  const sheetOfMenu = document.querySelector('[data-slot="menu-popup"]')!;
  expect(getComputedStyle(sheetOfMenu).transitionProperty).toBe("none");
  await tap(menu.getByRole("menuitem", { name: "Close" }));
  await expect.element(menu).not.toBeInTheDocument();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

it("keeps sending in the row where there is no voice input", async () => {
  await using _app = await openPhone({ mic: false });
  await expect.element(send).toBeDisabled();
  expect(box(send).width).toBe(44);
  expect(mic.query()).toBeNull();
});

it("folds a short text after a tap elsewhere and stays open for a longer one or a file", async () => {
  await using _app = await openPhone();
  await write("Short");
  await tap(elsewhere);
  await expect.element(hint).toHaveTextContent("Short");
  await expect.element(send).toBeEnabled();
  await expect.element(mic).not.toBeInTheDocument();

  await tap(hint);
  await expect.element(editor).toHaveFocus();
  await cdp().send("Input.insertText", { text: " and then much more of it, over two lines" });
  await tap(elsewhere);
  await expect.element(editor).not.toHaveFocus();
  await staysOpen();
  await expect.element(model).toBeVisible();

  await tap(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  const input = document.querySelector<HTMLInputElement>("[data-chat-composer-form] [type=file]")!;
  const files = new DataTransfer();
  files.items.add(new File(["offer"], "offer.txt", { type: "text/plain" }));
  input.files = files.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.element(page.getByText("offer.txt")).toBeVisible();
  await tap(elsewhere);
  await expect.element(editor).not.toHaveFocus();
  await staysOpen();
});

it("folds only once a press elsewhere has ended, so its button still gets the click", async () => {
  await using _app = await openPhone();
  await tap(hint);
  await expect.element(editor).toHaveFocus();
  const copy = page.getByRole("button", { name: /^Copy/ }).last();
  const clicked = vi.fn();
  // Copying renames the button, so the second press can be on its neighbor.
  using stack = new DisposableStack();
  stack.defer(() => document.removeEventListener("click", clicked));
  document.addEventListener("click", clicked);
  const mouse = { ...middle(copy.element()), button: "left", clickCount: 1 } as const;
  await cdp().send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
  await expect.element(editor).not.toHaveFocus();
  await staysOpen();
  await cdp().send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
  await expect.element(hint).toBeVisible();
  expect(clicked).toHaveBeenCalledOnce();

  await tap(hint);
  await expect.element(editor).toHaveFocus();
  clicked.mockClear();
  await tap(copy);
  await expect.element(hint).toBeVisible();
  expect(clicked).toHaveBeenCalledOnce();
});

it("sets the effort over the field with the keyboard open and leads to the models", async () => {
  await using _app = await openPhone();
  await write("Plan it");
  // The on-screen keyboard takes the lower part of the window.
  await page.viewport(390, 480);
  await tap(model);
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect.element(editor).toHaveFocus();
  const track = slider.element().parentElement!;
  const field = document.querySelector("[data-chat-composer-main-surface]")!;
  await vi.waitFor(() => {
    const ends = track.parentElement!.getBoundingClientRect();
    expect(ends.bottom).toBeCloseTo(field.getBoundingClientRect().bottom, 0);
    expect(ends.width).toBeCloseTo(field.getBoundingClientRect().width, 0);
  });
  expect(getComputedStyle(field).opacity).toBe("0");
  expect(box(modelName).top).toBeGreaterThan(0);
  expect(box(modelName).height).toBeGreaterThanOrEqual(44);

  const { left, right, top } = track.getBoundingClientRect();
  await touch(
    middle(track),
    inBrowser(left + 60, top + 22),
    inBrowser(left + 200, top + 22),
    inBrowser(right - 4, top + 22),
  );
  await expect.element(modelName).toHaveTextContent("GPT-5.4High");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Plan it");

  // A tap beside it closes only the slider.
  await touch(inBrowser(195, 100));
  await expect.element(slider).not.toBeInTheDocument();
  await expect.element(editor).toHaveFocus();
  await expect.element(model).toHaveTextContent("GPT-5.4High");

  await page.viewport(390, 844);
  await tap(model);
  await tap(modelName);
  await expect.element(sheet).toBeVisible();
  await expect.element(slider).not.toBeInTheDocument();
  await vi.waitFor(() => {
    expect(box(sheet).bottom).toBe(844);
    expect(box(sheet).left).toBe(0);
    expect(box(sheet).width).toBe(390);
  });
  // The slider had the levels, so the sheet leaves them out.
  expect(sheet.getByRole("radio", { name: "Low" }).query()).toBeNull();
  const fast = sheet.getByRole("radio", { name: "Fast" });
  expect(box(fast).height).toBeGreaterThanOrEqual(44);
  await tap(fast);
  await expect.element(fast).toBeChecked();
  await tap(sheet.getByRole("option", { name: /GPT-5\.5/ }));
  await tap(sheet.getByRole("button", { name: "Done" }));
  await expect.element(sheet).not.toBeInTheDocument();
  // Someone was writing before the picker, so writing goes on after it.
  await expect.element(editor).toHaveFocus();
  await expect.element(page.getByRole("button", { name: /^GPT-5\.5, / })).toBeVisible();
});

it("has the slider for the keyboard too", async () => {
  await using _app = await openPhone();
  await write("Plan it");
  await tap(model);
  await expect.element(slider).toBeInTheDocument();
  await userEvent.keyboard("{Tab}");
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{Escape}");
  await expect.element(slider).not.toBeInTheDocument();
  await expect.element(editor).toHaveFocus();
  await expect.element(model).toHaveTextContent("GPT-5.4High");
});

it("opens the models at once where the model has no levels of effort", async () => {
  await using _app = await openPhone({ effort: false });
  await tap(hint);
  await tap(page.getByRole("button", { name: /^GPT-5\.4/ }));
  await expect.element(sheet).toBeVisible();
  expect(slider.query()).toBeNull();
  await vi.waitFor(() => expect(box(sheet).bottom).toBe(844));
});

it("stops running work from the row and sends to it while writing", async () => {
  await using _app = await openPhone({ running: true });
  await expect.element(stop).toBeVisible();
  expect(box(stop).width).toBe(44);
  await expect.element(mic).not.toBeInTheDocument();
  await tap(hint);
  await expect.element(editor).toHaveFocus();
  await expect.element(stop).toBeVisible();
  await expect.element(mic).toBeVisible();
  await cdp().send("Input.insertText", { text: "Also the dates" });
  await expect.element(page.getByRole("button", { name: "Steer message" })).toBeEnabled();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await tap(stop);
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
});

it("leaves an iPad with T3's composer and picker", async () => {
  await using _app = await openPhone({ width: 1024 });
  await expect.element(mic).toBeVisible();
  await expect.element(send).toBeDisabled();
  expect(hint.query()).toBeNull();
  await tap(model);
  await expect.element(sheet).toBeVisible();
  expect(slider.query()).toBeNull();
  await expect.element(sheet.getByRole("radio", { name: "Low" })).toBeVisible();
  expect(sheet.getByRole("button", { name: "Done" }).query()).toBeNull();
  expect(box(sheet).bottom).toBeLessThan(844);
});
