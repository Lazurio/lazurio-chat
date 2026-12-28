import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "An automatic project monogram keeps a Tai Tham stacked initial intact",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("ᨠ᩠ᨠ Alpha");
    await t3.open();

    // The sidebar of Lazurio Chat lists only projects with a Chat, so find this one by search.
    await screen.getByRole("textbox", "Message New thread").waitFor({ timeout: 120_000 });
    await browser.keyboard.press("ControlOrMeta+K");
    await screen.getByPlaceholder("Search commands, projects, and threads...").fill("Alpha");

    // The monogram tile is aria-hidden, so it has no accessible role or name.
    const monogram = browser.locator("[data-slot=project-monogram] text").first();
    await monogram.waitFor({ timeout: 120_000 });
    await app.screenshot("project-monogram");
    expect(await monogram.textContent()).toBe("ᨠ᩠ᨠA");
  },
);
