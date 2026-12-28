import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { RightPanelSheet } from "~/components/RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "~/components/RightPanelTabs";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { PanelScreen, useAddPanelScreen } from "./PanelScreen";
import { ShellPanelHost } from "./ShellPanelHost";

const ENVIRONMENT = EnvironmentId.make("environment-one");
const threads = {
  one: scopeThreadRef(ENVIRONMENT, ThreadId.make("thread-one")),
  two: scopeThreadRef(ENVIRONMENT, ThreadId.make("thread-two")),
};
const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });
const nothing = () => {};
const T3_PANEL = {
  mode: "inline",
  open: true,
  keybindings: [],
  getShortcutContext: () => ({}),
  environmentId: ENVIRONMENT,
  pendingSurfaceIds: new Set(),
  browserProfiles: [],
  previewSessions: {},
  desktopByTabId: {},
  terminalLabelsById: new Map(),
  onAddFiles: nothing,
  filesAvailable: true,
} as unknown as RightPanelTabsProps;

/** The panel of a thread, on what the app saves of it. */
function Panel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { surfaces, activeSurfaceId } = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  const active = surfaces.find((surface) => surface.id === activeSurfaceId);
  return (
    <RightPanelTabs
      {...T3_PANEL}
      surfaces={surfaces}
      activeSurfaceId={activeSurfaceId}
      onActivate={(surface) => useRightPanelStore.getState().activateSurface(threadRef, surface.id)}
      onCloseSurface={(surface) =>
        useRightPanelStore.getState().closeSurface(threadRef, surface.id)
      }
      onAddScreen={useAddPanelScreen(threadRef)}
    >
      {active?.kind === "lazurio" ? (
        <PanelScreen key={active.id} threadRef={threadRef} surface={active} />
      ) : null}
    </RightPanelTabs>
  );
}

function Threads() {
  const [open, setOpen] = useState<keyof typeof threads>("one");
  return (
    <div className="flex h-screen flex-col">
      <button onClick={() => setOpen("one")}>Thread one</button>
      <button onClick={() => setOpen("two")}>Thread two</button>
      <Panel threadRef={threads[open]} />
    </div>
  );
}

const openPanel = (load: () => Promise<unknown> = loadFakeShell) => {
  fakeShell.resetShell();
  return render(
    <ShellPanelHost load={load}>
      <Threads />
    </ShellPanelHost>,
  );
};

/** What the empty panel offers. Its name ends with the shortcut. */
const offer = (name: string) =>
  page
    .getByRole("group", { name: "Open a surface" })
    .getByRole("button", { name: new RegExp(`^${name}\\s*\\S$`) });
const heading = (name: string) => page.getByRole("heading", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const screenElement = () => document.querySelector("lazurio-screen");
const NAMED = "Žluté 100 % #1";

// First, as a page cannot take back an element that its shell defined.
it("offers T3's own surfaces only while the shell is absent or cannot draw a screen", async () => {
  for (const load of [async () => ({}), loadFakeShell]) {
    await using _panel = await openPanel(load);
    await expect.element(offer("Files")).toBeVisible();
    if (load === loadFakeShell) await vi.waitFor(() => expect(fakeShell.shellListeners()).toBe(1));
    await expect.element(offer("Lazurio Files")).not.toBeInTheDocument();
    await expect.element(offer("Apps")).not.toBeInTheDocument();
  }
});

it("keeps a folder and an app with their thread across threads, a reload and closing", async () => {
  fakeShell.defineScreen();
  {
    await using _panel = await openPanel();
    await offer("Lazurio Files").click();
    await expect.element(heading("Folder: root")).toBeVisible();
    await button(`Open ${NAMED}`).click();
    await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();

    await button("Add panel surface").click();
    await page.getByRole("menuitem", { name: /^Apps/ }).click();
    await expect.element(heading("App: root")).toBeVisible();
    await button("Open 2026").click();
    await expect.element(heading("App: 2026")).toBeVisible();
    expect(document.querySelector("[data-active-tab='true']")?.textContent).toBe("Apps");

    await button("Thread two").click();
    await expect.element(offer("Apps")).toBeVisible();
    expect(screenElement()).toBeNull();
    await button("Thread one").click();
    await expect.element(heading("App: 2026")).toBeVisible();
  }
  const { storage, name } = useRightPanelStore.persist.getOptions();
  const saved = await storage!.getItem(name!);
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await storage!.setItem(name!, saved!);
  await useRightPanelStore.persist.rehydrate();

  await using _reloaded = await openPanel();
  await expect.element(heading("App: 2026")).toBeVisible();
  await button("Lazurio Files").click();
  await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await button("Close Lazurio Files").click();
  await expect.element(heading("App: 2026")).toBeVisible();
  await button("Close Apps").click();
  await expect.element(offer("Apps")).toBeVisible();
  expect(screenElement()).toBeNull();
});

it("removes the screen with the access, says so and returns to the place", async () => {
  fakeShell.defineScreen();
  useRightPanelStore.getState().openScreen(threads.one, "files", "secret");
  await using _panel = await openPanel();
  await expect.element(heading("Folder: secret")).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(screenElement()).toBeNull();
  await vi.waitFor(
    () => expect(page.getByRole("alert").element().textContent).toContain("Try again"),
    { timeout: 6_000 },
  );
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(heading("Folder: secret")).toBeVisible();
});

it("gives the screen's Escape to the sheet on a phone, and never to the thread beside it", async () => {
  fakeShell.defineScreen();
  fakeShell.resetShell();
  useRightPanelStore.getState().openScreen(threads.one, "files");
  const onKey = vi.fn();
  const onClose = vi.fn();
  const panel = (
    <div onKeyDown={onKey}>
      <Panel threadRef={threads.one} />
    </div>
  );
  {
    await using _inline = await render(
      <ShellPanelHost load={loadFakeShell}>{panel}</ShellPanelHost>,
    );
    await button("Close").click();
    expect(onKey).not.toHaveBeenCalled();
  }
  await using _sheet = await render(
    <ShellPanelHost load={loadFakeShell}>
      <RightPanelSheet animationDurationMs={0} open onClose={onClose}>
        {panel}
      </RightPanelSheet>
    </ShellPanelHost>,
  );
  await button("Close").click();
  expect(onClose).toHaveBeenCalledOnce();
});
