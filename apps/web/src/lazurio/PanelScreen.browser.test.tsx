import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createMemoryHistory } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Loaded here, so that its first transform stays out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { ShellPanelHost } from "./ShellPanelHost";

const threads = [threadWithHistory("thread-one", 1), threadWithHistory("thread-two", 1)] as const;
const [one, two] = threads;
const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

/** The whole app with both threads, the first one's right panel open and still empty. */
async function openThread(load = loadFakeShell, [width, height] = [1400, 900]) {
  fakeShell.resetShell();
  const environment = installFakeEnvironment([...threads]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().show(scopeThreadRef(ENVIRONMENT_ID, one.id));
  await page.viewport(width!, height!);
  const mount = async () => {
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${one.id}`] }),
    );
    await router.load();
    const screen = await render(
      <ShellPanelHost load={load}>
        <AppRoot router={router} />
      </ShellPanelHost>,
      { router: false },
    );
    return { router, screen };
  };
  let app = await mount();
  return {
    goTo: (thread: typeof one) =>
      act(() =>
        app.router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
        }),
      ),
    /** Starts the app over on what it saved. */
    async reload() {
      const { storage, name } = useRightPanelStore.persist.getOptions();
      const saved = await storage!.getItem(name!);
      await app.screen[Symbol.asyncDispose]();
      useRightPanelStore.setState(useRightPanelStore.getInitialState());
      await storage!.setItem(name!, saved!);
      await useRightPanelStore.persist.rehydrate();
      app = await mount();
    },
    async [Symbol.asyncDispose]() {
      await app.screen[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

const launcher = page.getByRole("group", { name: "Open a surface" });
const heading = (name: string) => page.getByRole("heading", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const activeTab = () => document.querySelector("[data-active-tab='true']")?.textContent;
const NAMED = "Žluté 100 % #1";

// First, as a page cannot take back an element that its shell defined.
it("offers T3's own surfaces only while the shell is absent or cannot draw a screen", async () => {
  for (const load of [async () => ({}), loadFakeShell]) {
    await using _app = await openThread(load);
    await expect.element(launcher.getByRole("button", { name: "Diff" })).toBeVisible();
    await expect.element(launcher.getByRole("button", { name: "Lazurio" })).not.toBeInTheDocument();
    await expect.element(launcher.getByRole("button", { name: "Apps" })).not.toBeInTheDocument();
  }
});

it("keeps a folder and an app beside their thread across threads, a reload and closing", async () => {
  fakeShell.defineScreen();
  await using app = await openThread();
  await launcher.getByRole("button", { name: "Lazurio Files" }).click();
  await expect.element(heading("Folder: root")).toBeVisible();
  await button(`Open ${NAMED}`).click();
  await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  await button("Add panel surface").click();
  await page.getByRole("menuitem", { name: "Apps" }).click();
  await expect.element(heading("App: root")).toBeVisible();
  await button("Open 2026").click();
  await expect.element(heading("App: 2026")).toBeVisible();
  expect(activeTab()).toBe("Apps");

  await app.goTo(two);
  await expect.element(heading("App: 2026")).not.toBeInTheDocument();
  expect(document.querySelector("lazurio-screen")).toBeNull();
  await app.goTo(one);
  await expect.element(heading("App: 2026")).toBeVisible();

  await app.reload();
  await expect.element(heading("App: 2026")).toBeVisible();
  await button("Lazurio Files").click();
  await expect.element(heading(`Folder: ${NAMED}`)).toBeVisible();

  await button("Close Lazurio Files").click();
  await expect.element(heading("App: 2026")).toBeVisible();
  await expect.element(button("Lazurio Files")).not.toBeInTheDocument();
  await button("Close Apps").click();
  expect(document.querySelector("lazurio-screen")).toBeNull();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
});

it("says why a kept tab is empty after the access is gone", async () => {
  fakeShell.defineScreen();
  await using _app = await openThread();
  await launcher.getByRole("button", { name: "Lazurio Files" }).click();
  await expect.element(heading("Folder: root")).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(document.querySelector("lazurio-screen")).toBeNull();
  await vi.waitFor(
    () => expect(page.getByRole("alert").element()).toHaveTextContent("Lazurio did not offer it"),
    { timeout: 6_000 },
  );
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(heading("Folder: root")).toBeVisible();
});

it("opens a screen in the panel on a phone within the width", async () => {
  fakeShell.defineScreen();
  await using _app = await openThread(loadFakeShell, [390, 844]);
  await launcher.getByRole("button", { name: "Lazurio Files" }).click();
  await expect.element(heading("Folder: root")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});
