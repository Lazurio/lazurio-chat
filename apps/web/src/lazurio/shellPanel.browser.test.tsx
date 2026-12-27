import { useRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppSidebarLayout } from "~/components/AppSidebarLayout";
import { SidebarInset, SidebarProvider } from "~/components/ui/sidebar";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { ScreenPage } from "./ScreenPage";
import { ShellPhoneHeader, useShellPhoneHeader } from "./shellPanel";
import { ShellPanelHost } from "./ShellPanelHost";

const loadFakeShell = async (): Promise<unknown> => ({
  subscribePanel: fakeShell.subscribePanel,
});
function StandInHeader() {
  const optionsRef = useRef<HTMLButtonElement>(null);
  return (
    <header className="flex h-(--workspace-topbar-height) items-center pr-24 pl-12">
      {useShellPhoneHeader() ? (
        <ShellPhoneHeader optionsRef={optionsRef} />
      ) : (
        <h2>Sample thread</h2>
      )}
    </header>
  );
}

const sizes = { wide: [1280, 800], phone: [390, 844] } as const;

/**
 * The app's own layout around a stand-in chat, inside the host as the app mounts it. Another `visit`
 * starts the host over on the same history, as a reload or a return from an app does.
 */
const layout = (load: () => Promise<unknown>, visit = 1) => (
  <ShellPanelHost key={visit} load={load}>
    <AppSidebarLayout>
      <SidebarInset>
        <StandInHeader />
        <textarea aria-label="Message" className="mt-auto" />
      </SidebarInset>
    </AppSidebarLayout>
  </ShellPanelHost>
);

async function openLayout(size: keyof typeof sizes, load = loadFakeShell) {
  fakeShell.resetShell();
  const [width, height] = sizes[size];
  await page.viewport(width, height);
  const screen = await render(layout(load));
  await message.fill("unsent words");
  return screen;
}

const message = page.getByRole("textbox", { name: "Message" });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const link = (name: string) => page.getByRole("link", { name, exact: true });
const profile = page.getByRole("dialog", { name: "Profile" });
const environment = page.getByRole("button", { name: /Sample · Development/ });
const environments = page.getByRole("dialog", { name: "Environments" });
const tools = page.getByRole("region", { name: "More" });
const bottom = page.getByRole("navigation", { name: "Bottom navigation" });
const shellElements = () =>
  [...document.querySelectorAll("*")]
    .map((element) => element.localName)
    .filter((name) => name.startsWith("lazurio-"));

it.each([
  ["missing", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["older", async () => ({ subscribeAppsLocale: () => () => {} })],
  ["not ready", async () => ({ subscribePanel: (tell: (ready: boolean) => void) => tell(false) })],
  ["unclear", async () => ({ subscribePanel: (tell: (ready: unknown) => void) => tell("yes") })],
  [
    "failing",
    async () => ({
      subscribePanel: (tell: (ready: boolean) => void) => {
        tell(true);
        throw new Error("incomplete");
      },
    }),
  ],
] as const)("keeps the standalone layout with a shell that is %s", async (_name, load) => {
  for (const size of ["wide", "phone"] as const) {
    await using _screen = await openLayout(size, load);
    if (size === "phone") await button("Toggle main sidebar").click();
    await expect.element(button("Settings")).toBeVisible();
    expect(shellElements()).toEqual([]);
    for (const name of ["Home", "More", "Chat options", "Profile"]) {
      await expect.element(button(name)).not.toBeInTheDocument();
    }
    expect(document.querySelector("[data-shell-navigation], [data-shell-more]")).toBeNull();
  }
});

it("puts the tools and the profile into the wide sidebar and keeps Settings", async () => {
  await using _screen = await openLayout("wide");
  const rows = [
    button("New chat"),
    page.getByRole("combobox", { name: "Search threads" }),
    link("Apps"),
    link("Files"),
    link("Integrations"),
    button("Settings"),
    button("Profile"),
  ];
  for (const row of rows) await expect.element(row).toHaveLength(1);
  const tops = rows.map((row) => row.element().getBoundingClientRect().top);
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  await expect.element(link("Apps")).toHaveAttribute("href", "/fake-shell/apps");

  await button("Profile").click();
  await expect
    .element(profile.getByRole("link", { name: "Sign out" }))
    .toHaveAttribute("href", "/fake-gateway/sign-out");
});

it("offers no sign-out of its own when the shell has none", async () => {
  await using _screen = await openLayout("wide");
  await expect.element(button("Profile")).toBeVisible();
  fakeShell.setShell({ signOut: undefined });
  await button("Profile").click();
  await expect.element(link("Organization and Environment")).toBeVisible();
  await expect.element(page.getByText("Sign out")).not.toBeInTheDocument();
});

it("drops the open profile with the access and keeps the message", async () => {
  await using screen = await openLayout("wide");
  await button("Profile").click();
  await expect.element(link("Sign out")).toBeVisible();
  const node = message.element();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(shellElements()).toEqual([]);
  await expect.element(button("Settings")).toBeVisible();
  expect(message.element()).toBe(node);
  await expect.element(message).toHaveValue("unsent words");
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(button("Profile")).toBeVisible();
  await expect.element(link("Sign out")).not.toBeInTheDocument();

  expect(fakeShell.shellListeners()).toBe(1);
  await screen.unmount();
  expect(fakeShell.shellListeners()).toBe(0);
});

it("opens the tools from More on a phone and comes back to the message", async () => {
  await using screen = await openLayout("phone");
  const more = bottom.getByRole("button", { name: "More" });
  const home = bottom.getByRole("button", { name: "Home" });
  await expect.element(home).toHaveAttribute("aria-current", "page");
  expect(message.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    bottom.element().getBoundingClientRect().top,
  );
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);

  for (const leave of [() => home.click(), async () => screen.router!.history.back()]) {
    await more.click();
    await expect.element(tools.getByRole("link", { name: "Apps" })).toBeVisible();
    await expect.element(more).toHaveAttribute("aria-current", "page");
    await expect.element(message).not.toBeInTheDocument();
    await leave();
    await expect.element(tools).not.toBeInTheDocument();
    await expect.element(message).toHaveValue("unsent words");
  }

  // Access lost over the tools: the chat is back, and new access does not reopen them.
  await more.click();
  await expect.element(tools).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  await expect.element(tools).not.toBeInTheDocument();
  await expect.element(bottom).not.toBeInTheDocument();
  await expect.element(message).toBeVisible();
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(more).toBeVisible();
  await expect.element(tools).not.toBeInTheDocument();
});

it("keeps More closed after lost access when the page loads again", async () => {
  await using screen = await openLayout("phone");
  const more = bottom.getByRole("button", { name: "More" });
  await more.click();
  await expect.element(tools).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  await act(() => fakeShell.setShell({ ready: true }));

  await screen.rerender(layout(loadFakeShell, 2));
  await expect.element(more).toBeVisible();
  await expect.element(tools).not.toBeInTheDocument();
  await expect.element(message).toBeVisible();

  // More opened since then is found again on the way back from an app, and the old one is not.
  await more.click();
  await expect.element(tools).toBeVisible();
  await screen.rerender(layout(loadFakeShell, 3));
  await expect.element(tools).toBeVisible();
  screen.router!.history.back();
  await expect.element(tools).not.toBeInTheDocument();
  await expect.element(message).toBeVisible();
  screen.router!.history.back();
  await expect.element(more).toBeVisible();
  await expect.element(tools).not.toBeInTheDocument();
});

it("keeps More open while the shell checks a page restored from the browser's cache", async () => {
  await using _screen = await openLayout("phone");
  await bottom.getByRole("button", { name: "More" }).click();
  await expect.element(tools).toBeVisible();

  await act(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await act(() => fakeShell.setShell({ ready: false }));
  await act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect.element(tools).not.toBeInTheDocument();
  await act(() => fakeShell.setShell({ ready: true }));
  await expect.element(tools).toBeVisible();
  expect(fakeShell.shellListeners()).toBe(1);
});

it("reaches the profile and More from the phone's header and drawer", async () => {
  await using _screen = await openLayout("phone");
  await button("Chat options").click();
  await page.getByRole("menuitem", { name: "Profile" }).click();
  await expect.element(profile.getByRole("link", { name: "Sign out" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(profile).not.toBeInTheDocument();
  await expect.element(button("Chat options")).toHaveFocus();

  const drawer = page.getByRole("dialog", { name: "Threads" });
  await button("Toggle main sidebar").click();
  await expect.element(drawer.getByRole("button", { name: "Settings" })).toBeVisible();
  const controls = ["New chat", "Search threads", "Profile"].map((name) =>
    drawer.getByRole("button", { name, exact: true }),
  );
  await vi.waitFor(() => {
    const boxes = controls.map((control) => control.element().getBoundingClientRect());
    for (const [index, box] of boxes.entries()) {
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(box.left).toBeGreaterThanOrEqual(index === 0 ? 0 : boxes[index - 1]!.right);
      expect(box.right).toBeLessThanOrEqual(390);
    }
  });
  await controls[2]!.click();
  await expect.element(profile.getByRole("link", { name: "Sign out" })).toBeVisible();
  // Escape closes the profile and leaves the drawer under it open.
  await userEvent.keyboard("{Escape}");
  await expect.element(profile).not.toBeInTheDocument();
  await expect.element(controls[0]!).toBeVisible();

  await drawer.getByRole("button", { name: "More" }).click();
  await expect.element(tools.getByRole("link", { name: "Apps" })).toBeVisible();
  await expect.element(drawer).not.toBeInTheDocument();
});

it("opens the shell's Environment picker from the name in the phone's header", async () => {
  await using _screen = await openLayout("phone");
  const title = page.getByRole("heading", { name: "Sample thread" });
  const openAndClose = async () => {
    await environment.click();
    await expect.element(environments).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(environments).not.toBeInTheDocument();
    await expect.element(environment).toHaveFocus();
  };
  await expect.element(environment).toBeVisible();
  await expect.element(title).not.toBeInTheDocument();
  expect(environment.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    button("Chat options").element().getBoundingClientRect().left,
  );
  await openAndClose();
  await expect.element(message).toHaveValue("unsent words");
  // A tap that focuses no button, as in Safari.
  (document.activeElement as HTMLElement).blur();
  await act(() => (environment.element() as HTMLElement).click());
  await expect.element(environments).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(environment).toHaveFocus();

  // More covers the chat's header with its own, and lost access takes the open picker along.
  await bottom.getByRole("button", { name: "More" }).click();
  await expect.element(tools).toBeVisible();
  await openAndClose();
  await environment.click();
  await expect.element(environments).toBeVisible();
  await act(() => fakeShell.setShell({ ready: false }));
  await expect.element(environments).not.toBeInTheDocument();
  await expect.element(environment).not.toBeInTheDocument();
  await expect.element(title).toBeVisible();
  await expect.element(message).toHaveValue("unsent words");
});

it("leaves the Environment to the profile in the wide layout", async () => {
  await using _screen = await openLayout("wide");
  await expect.element(button("Profile")).toBeVisible();
  await expect.element(environment).not.toBeInTheDocument();
});

// No test of this file defines the screen's element, as with a shell from before it.
it("leaves Files to an older shell and says where a screen's address leads", async () => {
  await using _screen = await openLayout("wide");
  await expect.element(link("Files")).toHaveAttribute("href", "/fake-shell/files");

  await using _page = await render(
    <ShellPanelHost load={loadFakeShell}>
      <SidebarProvider>
        <ScreenPage screen="files" at={undefined} />
      </SidebarProvider>
    </ShellPanelHost>,
    { router: "/lazurio/files" },
  );
  const alert = page.getByRole("alert");
  await expect
    .element(alert.getByText("Chat cannot show it yet. Open it in Lazurio instead."))
    .toBeVisible();
  const files = alert.getByRole("link", { name: "Files" });
  await expect.element(files).toHaveAttribute("href", "/fake-shell/files");
  await expect.element(files).not.toHaveAttribute("aria-current");
});
