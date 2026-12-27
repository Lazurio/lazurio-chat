import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppSidebarLayout } from "~/components/AppSidebarLayout";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { SidebarInset } from "~/components/ui/sidebar";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { Route as SettingsRoute } from "../routes/_chat.settings";
import { Route as AppearanceRoute } from "../routes/_chat.settings.appearance";
import { Route as SectionRoute } from "../routes/_chat.settings.lazurio.$section";
import { ShellPanelHost } from "./ShellPanelHost";

const THREAD = "/environment-one/thread-one";
const SECTIONS = [
  "Getting started",
  "Agent communication",
  "This Environment",
  "Phone and computer",
  "Vault",
  "Account",
];
const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

/** The app's layout and its real Settings over a stand-in thread. */
async function openApp(
  url: string,
  {
    load = loadFakeShell,
    width = 1280,
    height = 800,
  }: { load?: () => Promise<unknown>; width?: number; height?: number } = {},
) {
  fakeShell.resetShell();
  await page.viewport(width, height);
  const root = createRootRoute({
    component: () => (
      <ShellPanelHost load={load}>
        <AppSidebarLayout>
          <Outlet />
        </AppSidebarLayout>
      </ShellPanelHost>
    ),
  });
  const chat = createRoute({
    getParentRoute: () => root,
    id: "_chat",
    component: () => (
      <>
        <SidebarInset>
          <textarea aria-label="Message" />
        </SidebarInset>
        <Outlet />
      </>
    ),
  });
  const thread = createRoute({ getParentRoute: () => chat, path: "$environmentId/$threadId" });
  const settings = SettingsRoute.update({
    id: "/settings",
    path: "/settings",
    getParentRoute: () => chat,
  } as never);
  const inSettings = (path: string, route: { update: (options: never) => unknown }) =>
    route.update({ id: path, path, getParentRoute: () => settings } as never) as never;
  const router = createRouter({
    routeTree: root.addChildren([
      chat.addChildren([
        thread,
        settings.addChildren([
          createRoute({
            getParentRoute: () => settings as never,
            path: "general",
            component: () => <p>General settings</p>,
          }) as never,
          inSettings("/appearance", AppearanceRoute),
          inSettings("/lazurio/$section", SectionRoute),
        ]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [THREAD] }),
    disableGlobalCatchBoundary: true,
  });
  await router.load();
  const stopTracking = startMainAppLocationTracking(router);
  const screen = await render(<RouterProvider router={router as never} />, { router: false });
  const composer = page.getByRole("textbox", { name: "Message" });
  (composer.element() as HTMLElement).focus();
  if (url !== THREAD) await act(() => router.navigate({ href: url } as never));
  return {
    router,
    path: () => router.state.location.pathname,
    index: () => router.state.location.state.__TSR_index,
    async [Symbol.asyncDispose]() {
      stopTracking();
      await screen[Symbol.asyncDispose]();
    },
  };
}

const dialog = page.getByRole("dialog", { name: "Settings" });
const navigation = dialog.getByRole("navigation", { name: "Settings sections" });
const section = (name: string) => navigation.getByRole("button", { name, exact: true });
const searchField = navigation.getByRole("combobox", { name: "Search settings" });
/** What the stand-in screen draws for its place. */
const shown = (at: string) => dialog.getByRole("heading", { name: `Folder: ${at}`, exact: true });
const screenElement = () => document.querySelector("lazurio-screen");
const profile = page.getByRole("button", { name: "Profile", exact: true });
/** The person's menu names the Settings of the Environment. */
const environmentSettings = page.getByRole("link", { name: "Environment settings", exact: true });
const say = (detail: unknown) =>
  act(() => screenElement()!.dispatchEvent(new CustomEvent("lazurio-screen", { detail })));

// First, while the page's shell has no screen yet: an element cannot be removed once defined.
it("leaves Settings alone with a shell that draws no screens", async () => {
  // A copied address of a section says what to do. Its links also show that the panel is ready.
  await using app = await openApp("/settings/lazurio/vault");
  const alert = dialog.getByRole("alert");
  await expect.element(alert.getByText("This page cannot open here")).toBeVisible();
  await expect
    .element(alert.getByRole("link", { name: "Apps" }))
    .toHaveAttribute("href", "/fake-shell/apps");
  await expect.element(section("General")).toBeVisible();
  for (const name of SECTIONS) await expect.element(section(name)).not.toBeInTheDocument();
  // The person's menu keeps the shell's own Settings of the Environment.
  await act(() => app.router.navigate({ href: THREAD } as never));
  await profile.click();
  await expect.element(environmentSettings).toHaveAttribute("href", "/fake-shell/settings");
});

it("leaves Settings alone without the panel", async () => {
  fakeShell.defineScreen();
  await using _app = await openApp("/settings/appearance", { load: async () => ({}) });
  await expect.element(section("Appearance")).toBeVisible();
  await expect.element(dialog.getByText("Interface", { exact: true })).toBeVisible();
  for (const name of SECTIONS) await expect.element(section(name)).not.toBeInTheDocument();
  await expect.element(dialog.getByText("Environment theme")).not.toBeInTheDocument();
  await searchField.fill("vault");
  await expect.element(dialog.getByText("No settings found")).toBeVisible();
});

it("places the sections among T3's and keeps one frame between them", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/general");
  await expect.element(section("Vault")).toBeVisible();
  const order = navigation
    .getByRole("button")
    .elements()
    .map((element) => element.textContent);
  const position = (name: string) => order.indexOf(name);
  expect(position("Getting started")).toBe(position("General") - 1);
  expect(position("Agent communication")).toBe(position("Providers") + 1);
  expect(order.slice(position("This Environment"), position("Environments") + 1)).toEqual([
    ...SECTIONS.slice(2),
    "Environments",
  ]);

  await section("Vault").click();
  await expect.element(shown("vault")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/vault");
  await expect.element(section("Vault")).toHaveAttribute("aria-current", "page");
  await expect
    .element(dialog.getByRole("navigation", { name: "Settings breadcrumb" }))
    .toHaveTextContent("Settings/Vault");
  const element = screenElement();
  await section("Account").click();
  await expect.element(shown("account")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/account");
  expect(screenElement()).toBe(element);
  expect(element?.getAttribute("screen")).toBe("settings");

  // As with T3's own sections, Back leaves Settings instead of walking through them.
  await act(() => app.router.history.back());
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
});

it("follows the screen to another section and opens one from its address", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/lazurio/start");
  await expect.element(shown("start")).toBeVisible();
  const element = screenElement();
  const index = app.index();
  await say({ kind: "navigate", at: "devices" });
  await expect.element(shown("devices")).toBeVisible();
  await expect.element(section("Phone and computer")).toHaveAttribute("aria-current", "page");
  expect(app.path()).toBe("/settings/lazurio/devices");
  expect(app.index()).toBe(index);
  expect(screenElement()).toBe(element);
  // The screen's own start is the first section.
  await say({ kind: "navigate", at: "" });
  await expect.element(shown("start")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/start");
});

it("lets Tab into the screen and out of it, and leaves the focus on the chosen section", async () => {
  fakeShell.defineScreen();
  await using _app = await openApp("/settings/general");
  await section("Vault").click();
  await expect.element(shown("vault")).toBeVisible();
  await expect.element(section("Vault")).toHaveFocus();
  const close = dialog.getByRole("button", { name: "Close", exact: true }).first();
  (close.element() as HTMLElement).focus();
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(screenElement());
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(close).toHaveFocus();
});

it("closes on the screen's Escape and returns to the thread and its focus", async () => {
  fakeShell.defineScreen();
  await using app = await openApp(THREAD);
  await act(() => app.router.navigate({ href: "/settings/lazurio/vault" } as never));
  await expect.element(shown("vault")).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
  await expect.element(page.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

it("opens the Environment's section from the person's menu and gives the focus back", async () => {
  fakeShell.defineScreen();
  await using app = await openApp(THREAD);
  await profile.click();
  await environmentSettings.click();
  await expect.element(shown("environment")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/environment");
  await expect.element(section("This Environment")).toHaveAttribute("aria-current", "page");
  await say({ kind: "close" });
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
  await vi.waitFor(() => expect(document.activeElement?.localName).toBe("lazurio-profile"));
});

it("opens the same section from the phone's drawer and from More", async () => {
  fakeShell.defineScreen();
  await using app = await openApp(THREAD, { width: 390, height: 844 });
  await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  await profile.click();
  await environmentSettings.click();
  await expect.element(shown("environment")).toBeVisible();
  await act(() => app.router.history.back());
  await expect.element(dialog).not.toBeInTheDocument();
  // The drawer closed for good, as with T3's own Settings.
  await expect.element(profile).not.toBeInTheDocument();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await profile.click();
  await environmentSettings.click();
  await expect.element(shown("environment")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/environment");
  await act(() => app.router.history.back());
  await expect.element(page.getByRole("region", { name: "More" })).toBeVisible();
});

it("finds the sections in the search", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/general");
  await expect.element(section("Vault")).toBeVisible();
  await searchField.fill("lazurio");
  await expect.element(dialog.getByRole("option").first()).toBeVisible();
  expect(dialog.getByRole("option").elements()).toHaveLength(SECTIONS.length + 1);
  await searchField.fill("ssh key");
  await dialog.getByRole("option", { name: /^Phone and computer/ }).click();
  await expect.element(shown("devices")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/devices");
});

it("leads from Appearance to the Environment's theme and keeps Appearance marked", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/appearance");
  await dialog.getByRole("link", { name: "Choose", exact: true }).click();
  await expect.element(shown("theme")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/theme");
  await expect.element(section("Appearance")).toHaveAttribute("aria-current", "page");
  await expect.element(section("Environment theme")).not.toBeInTheDocument();
});

it("removes a section's screen with the access and brings it back", async () => {
  fakeShell.defineScreen();
  await using _app = await openApp("/settings/lazurio/account");
  await expect.element(shown("account")).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(screenElement()).toBeNull();
  await expect.element(section("Account")).not.toBeInTheDocument();
  await vi.waitFor(
    () => expect(dialog.getByRole("alert").element().textContent).toContain("Try again"),
    { timeout: 6_000 },
  );
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(shown("account")).toBeVisible();
});

it("has the sections in the phone's icon rail", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/general", { width: 390, height: 844 });
  await section("This Environment").click();
  await expect.element(shown("environment")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/environment");
  const { right } = screenElement()!.getBoundingClientRect();
  expect(right).toBeLessThanOrEqual(390);
});
