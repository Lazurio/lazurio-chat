import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Branch picker shortcut closes open popups before opening",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("demo");
    await t3.open("/");

    const branchTrigger = browser
      .locator('[data-slot="combobox-trigger"][aria-label^="Branch:"]:visible')
      .first();
    await branchTrigger.waitFor();
    await expect(branchTrigger).toBeEnabled();

    // Any menu of the composer will do; Lazurio Chat hides the one with permissions.
    await screen.getByRole("button", "Attach files or a secret").click();
    const menuPopup = browser.locator('[data-slot="menu-popup"]');
    await menuPopup.waitFor();

    await browser.keyboard.press("ControlOrMeta+Shift+G");
    const branchSearch = browser.locator('input[placeholder="Search refs..."]');
    await branchSearch.waitFor();

    await app.screenshot("after-branch-shortcut");
    await expect(menuPopup).toHaveCount(0);
    await expect(branchSearch).toBeFocused();
  },
);
