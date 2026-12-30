import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Composer control shortcut closes open popups before opening",
  WEB,
  async ({ t3, app, browser }) => {
    await t3.project("demo");
    await t3.open("/");

    const branchTrigger = browser
      .locator('[data-slot="combobox-trigger"][aria-label^="Branch:"]:visible')
      .first();
    await branchTrigger.waitFor();
    await expect(branchTrigger).toBeEnabled();

    // Base UI skips focus-out dismissal when focus returns to the element focused before a popup opened.
    // Lazurio Chat hides the permissions upstream uses here, so the workspace stands in for them.
    const workspaceTrigger = browser
      .locator('[data-composer-shortcut~="composer.workspace"]:visible')
      .first();
    await workspaceTrigger.focus();

    await browser.keyboard.press("ControlOrMeta+Shift+G");
    const branchSearch = browser.locator('input[placeholder="Search refs..."]');
    await expect(branchSearch).toBeFocused();

    await browser.keyboard.press("ControlOrMeta+Shift+X");
    await browser.locator('[data-slot="select-popup"]').waitFor();

    await app.screenshot("after-workspace-shortcut");
    await expect(branchSearch).toHaveCount(0);
  },
);
