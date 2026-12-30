import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppSidebarLayout } from "~/components/AppSidebarLayout";
import { SidebarInset } from "~/components/ui/sidebar";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { ShellPanelHost } from "./ShellPanelHost";

const BOTS = "https://bots.example.test/";
const load = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

async function openLayout(bots: string | null, size: "wide" | "phone" = "wide") {
  fakeShell.resetShell();
  fakeShell.setShell({ bots });
  await page.viewport(size === "wide" ? 1280 : 390, 800);
  return render(
    <ShellPanelHost load={load}>
      <AppSidebarLayout>
        <SidebarInset>
          <textarea aria-label="Message" />
        </SidebarInset>
      </AppSidebarLayout>
    </ShellPanelHost>,
    { router: size === "wide" ? "/usage" : "/" },
  );
}

const link = (name: string) => page.getByRole("link", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const product = () => document.querySelector("lazurio-product");

// Before the others: a page keeps an element once it is defined.
it("keeps its name and the row of an older shell, which has no switch", async () => {
  await using _screen = await openLayout(BOTS);
  await expect.element(link("Automate")).toHaveAttribute("href", BOTS);
  await expect.element(link("Lazurio Chat · Home")).toBeVisible();
  expect(product()).toBeNull();
  expect(document.querySelector("lazurio-tools")!.hasAttribute("product")).toBe(false);
});

it("puts the shell's switch where the name was, instead of the row", async () => {
  fakeShell.defineProduct();
  await using screen = await openLayout(BOTS);
  await expect.element(button("Lazurio Chat, switch")).toBeVisible();
  await expect.element(link("Lazurio Chat · Home")).not.toBeInTheDocument();
  await expect.element(link("Apps")).toBeVisible();
  await expect.element(link("Automate")).not.toBeInTheDocument();
  await expect.element(link("Lazurio Bots")).not.toBeInTheDocument();

  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("unsent words");
  await button("Lazurio Chat, switch").click();
  await expect.element(link("Lazurio Bots")).toHaveAttribute("href", BOTS);
  await link("Lazurio Chat").click();
  // Home without a new load of the page.
  await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/"));
  await expect.element(message).toHaveValue("unsent words");

  // Lost access takes the switch along, and Chat's own name is back.
  await act(() => fakeShell.setShell({ ready: false }));
  expect(product()).toBeNull();
  await expect.element(link("Lazurio Chat · Home")).toBeVisible();
});

it("starts where the name started", async () => {
  fakeShell.defineProduct();
  await using _screen = await openLayout(null);
  await expect.element(link("Lazurio Chat")).toBeVisible();
  const { left } = product()!.getBoundingClientRect();
  await act(() => fakeShell.setShell({ ready: false }));
  expect(left).toBe(link("Lazurio Chat · Home").element().getBoundingClientRect().left);
});

it("has Bots among the tiles of a phone, which has no switch", async () => {
  fakeShell.defineProduct();
  await using _screen = await openLayout(BOTS, "phone");
  await button("More").click();
  await expect.element(link("Lazurio Bots")).toHaveAttribute("href", BOTS);
  await expect.element(link("Automate")).not.toBeInTheDocument();
  expect(product()?.checkVisibility() ?? false).toBe(false);
});
