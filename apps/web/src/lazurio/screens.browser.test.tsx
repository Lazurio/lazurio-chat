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
import { Route as ScreenRoute } from "../routes/_chat.lazurio.$screen";
import { ShellPanelHost } from "./ShellPanelHost";

const THREAD = "/environment-one/thread-one";
const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

/** The app's layout with a stand-in thread beside the real screen route. */
async function openApp(url: string, [width, height] = [1280, 800]) {
  fakeShell.defineScreen();
  fakeShell.resetShell();
  await page.viewport(width!, height!);
  const root = createRootRoute({
    component: () => (
      <ShellPanelHost load={loadFakeShell}>
        <AppSidebarLayout>
          <Outlet />
        </AppSidebarLayout>
      </ShellPanelHost>
    ),
  });
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const thread = createRoute({
    getParentRoute: () => chat,
    path: "$environmentId/$threadId",
    component: () => (
      <SidebarInset>
        <textarea aria-label="Message" />
      </SidebarInset>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      chat.addChildren([
        thread,
        ScreenRoute.update({
          id: "/lazurio/$screen",
          path: "/lazurio/$screen",
          getParentRoute: () => chat,
        } as never),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [url] }),
    disableGlobalCatchBoundary: true,
  });
  await router.load();
  const stopTracking = startMainAppLocationTracking(router);
  const screen = await render(<RouterProvider router={router as never} />, { router: false });
  return {
    router,
    place: () => router.state.location.href,
    index: () => router.state.location.state.__TSR_index,
    async [Symbol.asyncDispose]() {
      stopTracking();
      await screen[Symbol.asyncDispose]();
    },
  };
}

const link = (name: string) => page.getByRole("link", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const folder = (name: string) =>
  page.getByRole("heading", { name: `Folder: ${name}`, exact: true });
const message = page.getByRole("textbox", { name: "Message" });
const screenElement = () => document.querySelector("lazurio-screen");
const NAMED = "Žluté 100 % #1";

it("opens Files from the sidebar and keeps each folder in the address and the history", async () => {
  await using app = await openApp(THREAD);
  await expect.element(link("Files")).not.toHaveAttribute("aria-current");
  await link("Files").click();
  await expect.element(folder("root")).toBeVisible();
  await expect.element(link("Files")).toHaveAttribute("aria-current", "page");
  await expect.element(link("Apps")).not.toHaveAttribute("aria-current");
  const element = screenElement();
  expect(element!.hasAttribute("phone")).toBe(false);

  for (let round = 0; round < 10; round++) {
    await button(`Open ${NAMED}`).click();
    await button("Open 2026").click();
    await expect.element(folder(`${NAMED}/2026`)).toBeVisible();
    // The thread, the root and two folders.
    expect(app.index()).toBe(3);
    app.router.history.back();
    await expect.element(folder(NAMED)).toBeVisible();
    app.router.history.forward();
    await expect.element(folder(`${NAMED}/2026`)).toBeVisible();
    app.router.history.go(-2);
    await expect.element(folder("root")).toBeVisible();
  }
  // The same element all along, so the page in its frame never loads again.
  expect(screenElement()).toBe(element);

  app.router.history.back();
  await expect.element(message).toBeVisible();
  expect(app.place()).toBe(THREAD);
});

it("opens the same folder from its address", async () => {
  for (const name of [NAMED, "2026", "true", '"quoted"', "a+b & c=d?/é"]) {
    let address: string;
    {
      await using app = await openApp("/lazurio/files");
      await expect.element(folder("root")).toBeVisible();
      await act(() =>
        screenElement()!.dispatchEvent(
          new CustomEvent("lazurio-screen", { detail: { kind: "navigate", at: name } }),
        ),
      );
      await expect.element(folder(name)).toBeVisible();
      address = app.place();
    }
    await using _copied = await openApp(address);
    await expect.element(folder(name)).toBeVisible();
  }
  // Written by hand, without the quotes the router puts around a number.
  await using _typed = await openApp("/lazurio/files?at=2026");
  await expect.element(folder("2026")).toBeVisible();
});

it("goes back to the thread and leaves Escape and a dialog's close alone", async () => {
  await using app = await openApp(THREAD);
  await link("Files").click();
  await button("Open 2026").click();
  await expect.element(folder("2026")).toBeVisible();
  await button("Close").click();
  await userEvent.keyboard("{Escape}");
  await expect.element(folder("2026")).toBeVisible();
  await button("Back to Chat").click();
  await expect.element(message).toBeVisible();
  expect(app.place()).toBe(THREAD);
});

it("moves the focus to the screen on arrival only", async () => {
  await using _app = await openApp(THREAD);
  await expect.element(link("Files")).toBeVisible();
  (link("Files").element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(folder("root")).toBeVisible();
  expect(document.activeElement).toBe(screenElement());
  await userEvent.keyboard("{Tab}");
  expect(screenElement()!.shadowRoot!.activeElement?.textContent).toBe(`Open ${NAMED}`);
  // Out of the screen and back into it.
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(button("Back to Chat")).toHaveFocus();
  await userEvent.keyboard("{Tab}");
  expect(screenElement()!.shadowRoot!.activeElement?.textContent).toBe(`Open ${NAMED}`);
  (button("Back to Chat").element() as HTMLElement).focus();
  await act(() =>
    screenElement()!.dispatchEvent(
      new CustomEvent("lazurio-screen", { detail: { kind: "navigate", at: "2026" } }),
    ),
  );
  await expect.element(folder("2026")).toBeVisible();
  await expect.element(button("Back to Chat")).toHaveFocus();
});

it("removes the screen with the access and says so", async () => {
  await using _app = await openApp("/lazurio/files?at=secret");
  await expect.element(folder("secret")).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(screenElement()).toBeNull();
  await vi.waitFor(
    () => expect(page.getByRole("alert").element().textContent).toContain("Try again"),
    { timeout: 6_000 },
  );
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(folder("secret")).toBeVisible();
});

it("opens the other screens it knows, and Settings only as a dialog", async () => {
  await using app = await openApp(THREAD);
  await link("Apps").click();
  await expect.element(page.getByRole("heading", { name: "App: root" })).toBeVisible();
  expect(app.place()).toBe("/lazurio/apps");
  expect(screenElement()!.getAttribute("screen")).toBe("apps");
  await act(() => app.router.navigate({ href: "/lazurio/connections" } as never));
  await vi.waitFor(() => expect(screenElement()?.getAttribute("screen")).toBe("connections"));
  await act(() => app.router.navigate({ href: "/lazurio/settings" } as never));
  await expect.element(page.getByText("This page cannot open here")).toBeVisible();
});

it("explains an unknown screen and offers the shell's tools", async () => {
  await using _app = await openApp("/lazurio/unknown");
  const alert = page.getByRole("alert");
  await expect.element(alert.getByText("This page cannot open here")).toBeVisible();
  await alert.getByRole("link", { name: "Files" }).click();
  await expect.element(folder("root")).toBeVisible();
});

it("opens from More on a phone, returns there and goes home to the thread", async () => {
  await using app = await openApp(THREAD, [390, 844]);
  const bottom = page.getByRole("navigation", { name: "Bottom navigation" });
  const more = bottom.getByRole("button", { name: "More" });
  await more.click();
  await link("Files").click();
  await expect.element(folder("root")).toBeVisible();
  await expect.element(page.getByRole("region", { name: "More" })).not.toBeInTheDocument();
  await expect.element(more).toHaveAttribute("aria-current", "page");
  await expect.element(button("Toggle main sidebar")).toBeVisible();
  await expect.element(button("Back to Chat")).not.toBeInTheDocument();
  // The screen cannot tell a phone from a narrow frame, so Chat says it.
  expect(screenElement()!.hasAttribute("phone")).toBe(true);
  expect(screenElement()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    bottom.element().getBoundingClientRect().top,
  );
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);

  app.router.history.back();
  await expect.element(page.getByRole("region", { name: "More" })).toBeVisible();
  await link("Files").click();
  await bottom.getByRole("button", { name: "Home" }).click();
  await expect.element(message).toBeVisible();
  expect(app.place()).toBe(THREAD);
});
