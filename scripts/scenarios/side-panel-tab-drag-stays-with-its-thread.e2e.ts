/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Dragging a side-panel tab cannot reorder the tabs in another thread",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo");
    const first = await t3.thread({ project, title: "First panel thread", messages: ["Start"] });
    const second = await t3.thread({ project, title: "Second panel thread", messages: ["Start"] });
    await browser.setViewport({ width: 1440, height: 900 });
    await t3.open(first);
    const openTabs = async () => {
      await screen.getByRole("button", "Toggle right panel", { exact: true }).tap();
      await screen.getByRole("button", "Project files", { exact: true }).tap();
      await screen.getByRole("button", "New tab", { exact: true }).tap();
      await screen.getByRole("button", "Changes", { exact: true }).tap();
      await screen.getByRole("button", "Close Changes", { exact: true }).waitFor();
    };
    await openTabs();
    await browser.locator(`[data-sidebar-row$=":${second.threadId}"]`).click();
    await openTabs();

    const tabs = () =>
      browser.evaluate(() =>
        Array.from(
          document.querySelectorAll("[data-right-panel-tab-list] [data-active-tab]"),
          (tab) => {
            const { left, top, width, height } = tab.getBoundingClientRect();
            return { x: left + width / 2, y: top + height / 2, label: tab.textContent };
          },
        ),
      );
    const [files, changes] = await tabs();
    if (files?.label !== "Project files" || changes?.label !== "Changes")
      throw new Error("The tabs did not open");

    await browser.mouse.move(files.x, files.y);
    await browser.mouse.down();
    await browser.mouse.move(files.x + 12, files.y);
    await browser.mouse.move(changes.x + 8, changes.y);
    await expect.poll(async () => (await tabs())[1]?.x ?? changes.x).toBeLessThan(changes.x - 5);
    await browser.keyboard.press("ControlOrMeta+[");
    await browser.waitForURL(new RegExp(first.threadId.split(":")[1]!));
    await screen.getByRole("button", "Close Project files", { exact: true }).waitFor();
    const beforeDrop = (await tabs()).map((tab) => tab.label).join(", ");
    if (beforeDrop !== "Project files, Changes")
      throw new Error("The first thread's tabs did not load");
    await browser.mouse.up();

    await app.screenshot("first-thread-after-tab-drag");
    expect((await tabs()).map((tab) => tab.label)).toEqual(["Project files", "Changes"]);

    const [firstFiles, firstChanges] = await tabs();
    if (!firstFiles || !firstChanges) throw new Error("The first thread's tabs did not load");
    await screen.swipe({ from: firstFiles, to: firstChanges, duration: 700 });
    await expect.poll(async () => (await tabs())[0]?.label).toBe("Changes");
  },
);
