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
import { screenSurface } from "./screenSurface";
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

/** What a reload of the page does to the saved tabs. */
async function reloadPanels() {
  const { storage, name } = useRightPanelStore.persist.getOptions();
  const saved = await storage!.getItem(name!);
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await storage!.setItem(name!, saved!);
  await useRightPanelStore.persist.rehydrate();
}

const openPanel = (load: () => Promise<unknown> = loadFakeShell) => {
  fakeShell.resetShell();
  return render(
    <ShellPanelHost load={load}>
      <Threads />
    </ShellPanelHost>,
  );
};

const newTab = page.getByRole("group", { name: "New tab" });
/** What the empty panel and its New tab offer in sight. */
const offer = (name: string) => newTab.getByRole("button", { name, exact: true });
const menuItem = (name: string) => page.getByRole("menuitem", { name: new RegExp(`^${name}`) });
const tabNames = () =>
  [...document.querySelectorAll("[data-active-tab]")].map((tab) => tab.textContent);
const activeTab = () => document.querySelector("[data-active-tab='true']")?.textContent;
const heading = (name: string) => page.getByRole("heading", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const screenElement = () => document.querySelector("lazurio-screen");
const NAMED = "Žluté 100 % #1";

// First, as a page cannot take back an element that its shell defined.
it("offers T3's own surfaces only while the shell is absent or cannot draw a screen", async () => {
  for (const load of [async () => ({}), loadFakeShell]) {
    await using _panel = await openPanel(load);
    await expect.element(offer("Project files")).toBeVisible();
    if (load === loadFakeShell) await vi.waitFor(() => expect(fakeShell.shellListeners()).toBe(1));
    expect(newTab.element().querySelector('[role="alert"]')).toBeNull();
    // The New tab of its own offers no more than that.
    await button("New tab").first().click();
    expect(tabNames()).toEqual(["New tab"]);
    await offer("More").click();
    await expect.element(menuItem("Device")).toBeVisible();
    for (const name of ["Approvals", "Apps", "Lazurio Files"])
      await expect.element(menuItem(name)).not.toBeInTheDocument();
    expect(screenElement()).toBeNull();
    useRightPanelStore.setState(useRightPanelStore.getInitialState());
  }
});

it("stands on the sidebar's color, the New tab and the frame of a screen alike", async () => {
  fakeShell.defineScreen();
  await using _panel = await openPanel();
  const ground = (element: Element) =>
    ["--background", "--app-chrome-background"].map((name) =>
      getComputedStyle(element).getPropertyValue(name).trim(),
    );
  const sidebar = getComputedStyle(document.documentElement).getPropertyValue("--sidebar").trim();
  expect(ground(document.documentElement)).not.toContain(sidebar);
  // The Apps under what the New tab offers.
  await expect.element(heading("App: root")).toBeVisible();
  expect(ground(newTab.element())).toEqual([sidebar, sidebar]);
  expect(ground(screenElement()!)).toEqual([sidebar, sidebar]);

  await offer("More").click();
  await menuItem("Lazurio Files").click();
  await expect.element(heading("Folder: root")).toBeVisible();
  expect(ground(screenElement()!)).toEqual([sidebar, sidebar]);
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
});

it("keeps a folder and an app with their thread across threads, a reload and closing", async () => {
  fakeShell.defineScreen();
  {
    await using _panel = await openPanel();
    await offer("More").click();
    await menuItem("Lazurio Files").click();
    await expect.element(heading("Folder: root")).toBeVisible();
    await button(`Open ${NAMED}`).click();
    await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();

    await button("New tab").click();
    await expect.element(heading("App: root")).toBeVisible();
    expect(tabNames()).toEqual(["Lazurio Files", "New tab"]);
    await offer("More").click();
    await menuItem("Apps").click();
    await expect.element(newTab).not.toBeInTheDocument();
    expect(tabNames()).toEqual(["Lazurio Files", "Apps"]);
    await expect.element(heading("App: root")).toBeVisible();
    await button("Open 2026").click();
    await expect.element(heading("App: 2026")).toBeVisible();
    expect(activeTab()).toBe("Apps");

    await button("Thread two").click();
    await expect.element(newTab).toBeVisible();
    await expect.element(heading("App: root")).toBeVisible();
    await button("Thread one").click();
    await expect.element(heading("App: 2026")).toBeVisible();
  }
  await reloadPanels();

  await using _reloaded = await openPanel();
  await expect.element(heading("App: 2026")).toBeVisible();
  await button("Lazurio Files").click();
  await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await button("Close Lazurio Files").click();
  await expect.element(heading("App: 2026")).toBeVisible();
  await button("Close Apps").click();
  await expect.element(newTab).toBeVisible();
  expect(activeTab()).toBeUndefined();
});

it("turns the New tab into the place that a person opens in its Apps, also after a reload", async () => {
  fakeShell.defineScreen();
  useRightPanelStore.getState().openScreen(threads.one, "files");
  useRightPanelStore.getState().openScreen(threads.one, "new");
  await reloadPanels();
  await using _panel = await openPanel();
  expect(activeTab()).toBe("New tab");
  // Again only leads to the one that is open.
  await button("Lazurio Files").click();
  await button("New tab").last().click();
  expect(tabNames()).toEqual(["Lazurio Files", "New tab"]);
  expect(activeTab()).toBe("New tab");

  await button("Open 2026").click();
  await expect.element(heading("App: 2026")).toBeVisible();
  expect(tabNames()).toEqual(["Lazurio Files", "Apps"]);
  await expect.element(newTab).not.toBeInTheDocument();
});

it("opens everything the panel has by its letter, on the New tab and in its menu", async () => {
  fakeShell.defineScreen();
  useRightPanelStore.getState().openScreen(threads.one, "new");
  const opened: string[] = [];
  const adds = {
    onAddBrowser: "B",
    onAddFiles: "F",
    onAddDiff: "D",
    onAddPullRequest: "P",
    onAddPullRequests: "L",
    onAddDevice: "M",
    onAddSubagents: "A",
    onAddSideChat: "S",
  };
  const screens: Record<string, string> = { approvals: "V", apps: "O", files: "Z" };
  const props = {
    ...T3_PANEL,
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
    subagentsAvailable: true,
    sideChatAvailable: true,
    ...Object.fromEntries(
      Object.entries(adds).map(([name, letter]) => [name, () => opened.push(letter)]),
    ),
    surfaces: [screenSurface("new")],
    activeSurfaceId: "lazurio:new",
    onAddScreen: (screen: string) => opened.push(screens[screen]!),
    children: null,
  } as unknown as RightPanelTabsProps;
  await using _panel = await render(
    <ShellPanelHost load={loadFakeShell}>
      <RightPanelTabs {...props} />
    </ShellPanelHost>,
  );
  await expect.element(heading("App: root")).toBeVisible();
  const letters = [...Object.values(screens), ...Object.values(adds)];
  for (const letter of letters) await userEvent.keyboard(letter.toLowerCase());
  expect(opened).toEqual(letters);

  opened.length = 0;
  for (const letter of letters) {
    await offer("More").click();
    await expect.element(menuItem("Lazurio Files")).toBeVisible();
    // The menu takes the keys once it has the focus, a moment after it shows.
    await expect.poll(() => document.activeElement?.closest('[role="menu"]')).toBeTruthy();
    await userEvent.keyboard(letter.toLowerCase());
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  }
  expect(opened).toEqual(letters);

  // The arrows reach every choice: two by two through the quick ones, and on into the menu. The
  // terminal is not among them, as a Lazurio Environment hides it until someone turns it on.
  newTab.element().focus();
  const reached: string[] = [];
  for (const key of [
    "Down",
    "Right",
    "Left",
    "Down",
    "Down",
    "Left",
    "Down",
    "Down",
    "Down",
    "Down",
  ]) {
    await userEvent.keyboard(`{Arrow${key}}`);
    reached.push(document.activeElement?.textContent ?? "");
  }
  expect(reached).toEqual([
    "Browser",
    "Project files",
    "Browser",
    "Changes",
    "More",
    "Changes",
    "More",
    "ApprovalsV",
    "AppsO",
    "Lazurio FilesZ",
  ]);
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
