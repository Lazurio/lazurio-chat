import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppSidebarLayout } from "~/components/AppSidebarLayout";
import { SidebarInset } from "~/components/ui/sidebar";
import * as fakeShell from "../../test/fakeShell";
import { act, render } from "../../test/render";
import { Buddy, FigureLayer, FigureRoom } from "./Buddy";
import { closeBuddyWindow } from "./buddyWindow";
import { ShellPanelHost } from "./ShellPanelHost";

const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

/** The app's own layout around a stand-in chat, with Buddy beside it as the app mounts him. */
async function openLayout([width, height]: readonly [number, number], load = loadFakeShell) {
  fakeShell.resetShell();
  await page.viewport(width, height);
  const screen = await render(
    <ShellPanelHost load={load}>
      <AppSidebarLayout>
        <SidebarInset>
          <FigureRoom />
          <div data-chat-composer-overlay className="mt-auto">
            <textarea data-chat-composer-stack aria-label="Message" />
          </div>
        </SidebarInset>
      </AppSidebarLayout>
      <FigureLayer>
        <Buddy />
      </FigureLayer>
    </ShellPanelHost>,
  );
  await message.fill("unsent words");
  return screen;
}

const message = page.getByRole("textbox", { name: "Message", exact: true });
const figure = page.getByRole("button", { name: "Buddy", exact: true });

// First, as an element stays defined for the rest of the file.
it("leaves the chat as it is without the shell and without a Buddy in the account", async () => {
  const errors: Array<unknown> = [];
  const note = (event: ErrorEvent | PromiseRejectionEvent) => errors.push(event);
  window.addEventListener("error", note);
  window.addEventListener("unhandledrejection", note);
  try {
    await using _layout = await openLayout([1280, 800], () =>
      Promise.reject(new TypeError("Failed to fetch")),
    );
    const element = document.querySelector("lazurio-buddy")!;
    await expect.element(figure).not.toBeInTheDocument();
    expect(element.getBoundingClientRect().height).toBe(0);

    fakeShell.setShell({ buddy: false });
    fakeShell.defineBuddy();
    await expect.element(figure).not.toBeInTheDocument();
    await message.fill("still works");

    await act(() => fakeShell.setShell({ buddy: true }));
    await expect.element(figure).toBeVisible();
    // Another account, or none: he leaves with it.
    await act(() => fakeShell.setShell({ buddy: false }));
    await expect.element(figure).not.toBeInTheDocument();
    await expect.element(message).toHaveValue("still works");
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener("error", note);
    window.removeEventListener("unhandledrejection", note);
  }
});

it("closes his window when the phone's navigation leads elsewhere", async () => {
  fakeShell.defineBuddy();
  await using _layout = await openLayout([390, 844]);
  const bottom = page.getByRole("navigation", { name: "Bottom navigation" });
  await vi.waitFor(() =>
    expect(figure.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      bottom.element().getBoundingClientRect().top,
    ),
  );
  await figure.click();
  const dialog = page.getByRole("dialog", { name: "Buddy" });
  await expect.element(dialog).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(closeBuddyWindow()).toBe(false);
  await expect.element(page.getByRole("region", { name: "More" })).toBeVisible();
  // The panel hides the chat, which stays in the page.
  expect(document.querySelector("textarea")!.value).toBe("unsent words");
});
