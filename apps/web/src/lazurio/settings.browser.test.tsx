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
import { getThemeSnapshot, setTheme } from "~/hooks/useTheme";
import { getThemeDefinition, installCustomTheme } from "~/themePalette";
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
  "Environment",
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
          ...["general", "labs"].map(
            (path) =>
              createRoute({
                getParentRoute: () => settings as never,
                path,
                component: () => <p>{path}</p>,
              }) as never,
          ),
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
const names = () =>
  navigation
    .getByRole("button")
    .elements()
    .map((element) => element.textContent);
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
  expect(names()).toEqual([
    "Getting started",
    "General",
    "Appearance",
    "Chat",
    "Keybindings",
    "Providers",
    "Agent communication",
    "Automations",
    "Projects",
    "Environment",
    "Phone and computer",
    "Vault",
    "Account",
    "Advanced",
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

it("lists the skills only where the Platform has them", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/general");
  await expect.element(section("Vault")).toBeVisible();
  // An older Platform does not name its sections, and one without an Organization leaves skills out.
  await expect.element(section("Skills")).not.toBeInTheDocument();
  await searchField.fill("skills");
  await expect.element(dialog.getByRole("option", { name: /^Skills/ })).not.toBeInTheDocument();
  await searchField.fill("");
  await act(() => app.router.navigate({ href: THREAD } as never));

  await act(() => fakeShell.setShell({ settingsSections: ["agents", "vault"] }));
  await act(() => app.router.navigate({ href: "/settings/general" } as never));
  await expect.element(section("Vault")).toBeVisible();
  await expect.element(section("Skills")).not.toBeInTheDocument();
  await act(() => app.router.navigate({ href: THREAD } as never));

  await act(() => fakeShell.setShell({ settingsSections: ["agents", "skills", "vault"] }));
  await act(() => app.router.navigate({ href: "/settings/general" } as never));
  await expect.element(section("Skills")).toBeVisible();
  expect(names().slice(5, 9)).toEqual([
    "Providers",
    "Agent communication",
    "Skills",
    "Automations",
  ]);
  await searchField.fill("procedures");
  await dialog.getByRole("option", { name: /^Skills/ }).click();
  await expect.element(shown("skills")).toBeVisible();
  expect(app.path()).toBe("/settings/lazurio/skills");
  await searchField.fill("");
  await expect.element(section("Skills")).toHaveAttribute("aria-current", "page");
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
  await expect.element(section("Environment")).toHaveAttribute("aria-current", "page");
  await say({ kind: "close" });
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
  await vi.waitFor(() => expect(document.activeElement?.localName).toBe("lazurio-profile"));
});

it("opens the Environment's section from the header of More and comes back", async () => {
  fakeShell.defineScreen();
  await using app = await openApp(THREAD, { width: 390, height: 844 });
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Page options" }).click();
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

it("shows the Environment's theme inside Appearance and keeps its own address", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/appearance");
  await expect.element(shown("theme")).toBeVisible();
  // T3's own themes are not offered beside it.
  await expect.element(dialog.getByText("Grove")).not.toBeInTheDocument();
  // It is one of the page's parts, as tall as what it shows, and T3's next part comes after it.
  const part = screenElement() as HTMLElement;
  expect(part.hasAttribute("fit")).toBe(true);
  const next = () => dialog.getByRole("heading", { name: "Typography" }).element();
  const gap = () => next().getBoundingClientRect().top - part.getBoundingClientRect().bottom;
  part.style.height = "300px";
  const usual = gap();
  part.style.height = "500px";
  expect(gap()).toBeCloseTo(usual, 0);
  part.style.height = "";
  await searchField.fill("environment theme");
  await dialog.getByRole("option", { name: /^Environment theme/ }).click();
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("environment-theme"));
  expect(app.path()).toBe("/settings/appearance");

  await act(() => app.router.navigate({ href: "/settings/lazurio/theme" } as never));
  await expect.element(shown("theme")).toBeVisible();
  expect(screenElement()!.hasAttribute("fit")).toBe(false);
  await searchField.fill("");
  await expect.element(section("Appearance")).toHaveAttribute("aria-current", "page");
  await expect.element(section("Environment theme")).not.toBeInTheDocument();
});

/** The theme that this browser had before the update. */
function wear(theme: string) {
  localStorage.clear();
  setTheme(theme);
}
const customTheme = dialog.getByRole("button", { name: /^Custom theme/ });

it("keeps a built-in theme that it no longer offers, and leads back to the Environment's", async () => {
  fakeShell.defineScreen();
  wear("ocean");
  await using _app = await openApp("/settings/appearance");
  await expect.element(customTheme).toHaveTextContent("Custom themeOcean");
  expect(document.documentElement.dataset.themeId).toBe("ocean");
  expect(getThemeSnapshot().theme).toBe("ocean");

  await customTheme.click();
  const taken = new Promise((resolve) =>
    document.addEventListener("lazurio-theme", resolve, { once: true }),
  );
  await dialog.getByRole("button", { name: "Follow the Environment" }).click();
  await taken;
  expect(getThemeSnapshot().theme).toBe("system");
  await expect.element(customTheme).toHaveTextContent("Custom themeOnly in this browser");
});

it("keeps the person's own theme and offers it under Custom theme", async () => {
  fakeShell.defineScreen();
  localStorage.clear();
  const own = { ...getThemeDefinition("grove")!, id: "moss", label: "Moss" };
  installCustomTheme(own);
  setTheme("moss");
  await using _app = await openApp("/settings/appearance");
  await expect.element(customTheme).toHaveTextContent("Custom themeMoss");
  expect(document.documentElement.dataset.themeId).toBe("moss");
  await customTheme.click();
  await expect
    .element(dialog.getByRole("button", { name: "Use Moss theme", exact: true }))
    .toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Create theme" })).toBeVisible();
  wear("system");
});

it("folds the rest of T3 into Advanced, opens it for a section inside, and remembers it", async () => {
  fakeShell.defineScreen();
  localStorage.clear();
  const advanced = navigation.getByRole("button", { name: "Advanced", exact: true });
  {
    await using app = await openApp("/settings/general");
    await expect.element(advanced).toHaveAttribute("aria-expanded", "false");
    await expect.element(section("Labs")).not.toBeInTheDocument();
    await searchField.fill("labs");
    await expect
      .element(dialog.getByRole("option", { name: /Advanced › Labs/ }).first())
      .toBeVisible();
    await searchField.fill("");
    await act(() => app.router.navigate({ href: "/settings/labs" } as never));
    await expect.element(section("Labs")).toHaveAttribute("aria-current", "page");
    // The person may fold it over the open section too.
    await advanced.click();
    await expect.element(section("Labs")).not.toBeInTheDocument();
    // The arrow keys reach it like a section.
    (section("Account").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(advanced).toHaveFocus();
    await userEvent.keyboard("{Enter}{ArrowDown}");
    await expect.element(section("Diffs & pull requests")).toHaveFocus();
    await expect.element(section("Connected environments")).toBeInTheDocument();
  }
  await using _app = await openApp("/settings/general");
  await expect.element(section("Labs")).toBeInTheDocument();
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

const PHONE = { width: 390, height: 844 };
const heading = (name: string) => dialog.getByRole("heading", { level: 1, name, exact: true });
/** The arrow of what is on screen: the list hides under an open section. */
const back = dialog.getByRole("button", { name: "Back", exact: true });

it("starts with the list on a phone, and the arrow and Back return to it", async () => {
  fakeShell.defineScreen();
  localStorage.clear();
  await using app = await openApp("/settings", PHONE);
  await expect.element(section("Vault")).toBeVisible();
  expect(app.path()).toBe("/settings");
  expect(names().filter((name) => name)).toEqual([
    "Account",
    "Getting started",
    "General",
    "Appearance",
    "Chat",
    "Providers",
    "Agent communication",
    "Automations",
    "Projects",
    "Environment",
    "Phone and computer",
    "Vault",
    "Advanced",
  ]);

  for (const leave of [() => back.click(), () => act(() => app.router.history.back())]) {
    await section("Environment").click();
    await expect.element(shown("environment")).toBeVisible();
    await expect.element(heading("Environment")).toBeVisible();
    await expect.element(section("Vault")).not.toBeInTheDocument();
    const { left, right } = screenElement()!.getBoundingClientRect();
    expect([left, right]).toEqual([0, 390]);
    await leave();
    await expect.element(section("Vault")).toBeVisible();
    expect(app.path()).toBe("/settings");
  }
  // The search knows the shortcuts too, which the list leaves out.
  await searchField.fill("keybindings");
  await expect.element(dialog.getByRole("option", { name: /Keybindings/ }).first()).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(section("Vault")).toBeVisible();

  await back.click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
});

it("opens the skills from the phone's list", async () => {
  fakeShell.defineScreen();
  await using app = await openApp(THREAD, PHONE);
  await act(() => fakeShell.setShell({ settingsSections: ["skills"] }));
  await act(() => app.router.navigate({ href: "/settings" } as never));
  await section("Skills").click();
  await expect.element(shown("skills")).toBeVisible();
  await expect.element(heading("Skills")).toBeVisible();
  await back.click();
  await expect.element(section("Skills")).toBeVisible();
});

it("returns from a section opened by a link to where the link was", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/lazurio/devices", PHONE);
  await expect.element(heading("Phone and computer")).toBeVisible();
  await back.click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
});

it("searches over an open section on a phone and closes step by step", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings/lazurio/vault", PHONE);
  await expect.element(shown("vault")).toBeVisible();
  await userEvent.keyboard("/");
  await expect.element(searchField).toHaveFocus();
  await searchField.fill("phone");
  await userEvent.keyboard("{Escape}");
  await expect.element(searchField).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(searchField).not.toBeInTheDocument();
  await expect.element(shown("vault")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(app.path()).toBe(THREAD);
});

it("moves between the phone's list and a wide window without losing the way back", async () => {
  fakeShell.defineScreen();
  await using app = await openApp("/settings", PHONE);
  await expect.element(section("Vault")).toBeVisible();
  await page.viewport(1280, 800);
  await expect.element(section("General")).toHaveAttribute("aria-current", "page");
  expect(app.path()).toBe("/settings/general");
  await page.viewport(PHONE.width, PHONE.height);
  await expect.element(heading("General")).toBeVisible();
  await back.click();
  await expect.element(section("Vault")).toBeVisible();
  expect(app.path()).toBe("/settings");
});
