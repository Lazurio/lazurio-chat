// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The routes load these lazily; importing them here keeps their first transform out of the timeout.
import "~/components/ChatView";
import "~/components/settings/SettingsPanels";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import * as primaryAuth from "~/environments/primary/auth";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });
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

type Given = {
  readonly lazurio: boolean;
  readonly on: boolean;
  readonly shown: boolean;
  readonly keybindings?: ResolvedKeybindingsConfig;
};
const HIDDEN: Given = { lazurio: true, on: false, shown: false };
const TURNED_ON: Given = { lazurio: true, on: true, shown: true };
const OUTSIDE: Given = { lazurio: false, on: false, shown: true };
const CHAT = threadWithHistory("one", 1);

/** The whole app in a Lazurio Environment or outside it, on a computer or on a phone. */
async function open(given: Given, path = `/${ENVIRONMENT_ID}/${CHAT.id}`, phone = false) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  await (phone ? page.viewport(390, 844) : page.viewport(1440, 900));
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  useTerminalUiStateStore.setState(useTerminalUiStateStore.getInitialState());
  stack.use(fakeApprovals());
  stack.use(
    installFakeEnvironment([CHAT], {
      settings: { lazurioTerminal: given.on },
      ...(given.keybindings ? { keybindings: given.keybindings } : {}),
      ...(given.lazurio ? { managed: { lazurioManagedFolder: "/workspace/render" } } : {}),
    }),
  );
  fakeShell.resetShell();
  fakeShell.defineScreen();
  shell.load = given.lazurio
    ? async () => ({ subscribePanel: fakeShell.subscribePanel })
    : () => Promise.reject(new Error("No shell"));
  stack.use(await openApp(path));
  return stack.move();
}

const settles = (check: () => void) => vi.waitFor(check, { timeout: 8000 });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const drawer = () => document.querySelector("[data-thread-terminal-drawer]");
const inShell = async () =>
  expect.element(page.getByRole("link", { name: "Apps", exact: true }).first()).toBeVisible();

it.each([
  { name: "hides it in a Lazurio Environment", given: HIDDEN },
  { name: "shows it there once turned on", given: TURNED_ON },
  { name: "leaves it outside Lazurio", given: OUTSIDE },
])("$name on a computer", async ({ given }) => {
  await using _app = await open(given);
  await expect.element(button("Toggle right panel")).toBeVisible();
  if (given.lazurio) await inShell();
  await settles(() =>
    expect(button("Toggle terminal drawer").elements()).toHaveLength(given.shown ? 1 : 0),
  );
  await userEvent.keyboard("{ControlOrMeta>}j{/ControlOrMeta}");
  await userEvent.click(button("Toggle right panel"));
  const newTab = page.getByRole("group", { name: "New tab" });
  await expect.element(newTab).toBeVisible();
  expect(newTab.getByText("Terminal", { exact: true }).elements()).toHaveLength(
    given.shown ? 1 : 0,
  );
  // The shortcut came first, so its drawer is here by now, or still loads.
  await settles(() => expect(drawer() !== null).toBe(given.shown));
});

it("offers it among a phone's options only once turned on", async () => {
  for (const given of [HIDDEN, TURNED_ON]) {
    await using _app = await open(given, undefined, true);
    await userEvent.click(button("Chat options"));
    const options = page.getByRole("dialog", { name: "Chat options" });
    await expect.element(options.getByRole("button", { name: "Right panel" })).toBeVisible();
    expect(options.getByRole("button", { name: "Terminal" }).elements()).toHaveLength(
      given.shown ? 1 : 0,
    );
  }
});

it("gives it room in a phone's new Chat", async () => {
  const draftId = DraftId.make("draft-terminal");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  await using _app = await open(TURNED_ON, `/draft/${draftId}`, true);
  await userEvent.click(button("Chat options"));
  await userEvent.click(page.getByRole("button", { name: "Terminal", exact: true }));
  await settles(() => expect(drawer()?.getBoundingClientRect().height).toBeGreaterThan(180));
  // The message field, resting as one row, stays above it.
  const field = button("Expand composer").element().getBoundingClientRect();
  expect(field.top).toBeGreaterThan(0);
  expect(field.bottom).toBeLessThanOrEqual(drawer()!.getBoundingClientRect().top);
});

it("is one switch in Settings, with its own settings behind it", async () => {
  const saved: unknown[] = [];
  using _save = answerRpc(WS_METHODS.serverUpdateSettings, (input: unknown) => {
    saved.push(input);
    return Effect.interrupt;
  });
  const settings = page.getByRole("dialog", { name: "Settings" });
  const ask = settings.getByRole("switch", { name: "Confirm terminal closing" });
  const search = settings.getByRole("combobox", { name: "Search settings" });
  for (const given of [HIDDEN, TURNED_ON]) {
    await using _app = await open(given, "/settings/general");
    const terminal = settings.getByRole("switch", { name: "Terminal", exact: true });
    await expect.element(terminal).toHaveAttribute("aria-checked", String(given.on));
    if (given.shown) await expect.element(ask).toBeVisible();
    else await expect.element(ask).not.toBeInTheDocument();
    await search.fill("terminal");
    await expect
      .element(settings.getByRole("option", { name: /^Terminal\b.*General/ }).first())
      .toBeVisible();
    expect(settings.getByRole("option", { name: /^Terminal font/ }).elements()).toHaveLength(
      given.shown ? 1 : 0,
    );
    await search.fill("");
    await userEvent.click(terminal);
    await settles(() =>
      expect(saved.at(-1)).toMatchObject({ patch: { lazurioTerminal: !given.on } }),
    );
  }
});

it("lists its shortcuts in Settings, and lets them take keys, only once turned on", async () => {
  const settings = page.getByRole("dialog", { name: "Settings" });
  // The later of two equal shortcuts wins.
  const keybindings = compileResolvedKeybindingsConfig([
    { command: "chat.new", key: "mod+j" },
    { command: "terminal.toggle", key: "mod+j" },
  ]);
  for (const given of [HIDDEN, TURNED_ON]) {
    await using _app = await open({ ...given, keybindings }, "/settings/keybindings");
    // All groups come at once, and this one is after the terminal's.
    await expect.element(settings.getByRole("heading", { name: "Preview & diff" })).toBeVisible();
    const shortcuts = settings.getByRole("heading", { name: /^Terminal: / });
    await settles(() => expect(shortcuts.elements().length > 0).toBe(given.shown));
    await userEvent.click(settings.getByRole("button", { name: "Add keybinding" }));
    const newChat = page
      .getByRole("option")
      .filter({ has: page.getByText("Chat: New", { exact: true }) });
    await expect.element(newChat).toBeVisible();
    expect(newChat.getByText("Ctrl+J").elements()).toHaveLength(given.shown ? 0 : 1);
  }
});
