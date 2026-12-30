import { expect, it } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import manifest from "../public/manifest.webmanifest?raw";
import { APP_BASE_NAME, APP_DISPLAY_NAME, APP_STAGE_LABEL } from "./branding";
import { resolveServerBackedAppDisplayName, resolveWindowTitle } from "./branding.logic";

it("names the web tab and accessible splash before the app loads", () => {
  expect(indexHtml.match(/<title>([^<]+)<\/title>/)?.[1]).toBe("Lazurio Chat");
  expect(indexHtml).toMatch(/role="group"\s+aria-label="Lazurio Chat splash screen"/);
  expect(indexHtml).toMatch(
    /<img[^>]+id="boot-shell-logo"[^>]+lazurio-symbol\.svg"[^>]+alt="Lazurio Chat"/,
  );
});

it("uses the same name when the web app is installed", () => {
  expect(JSON.parse(manifest)).toMatchObject({ name: APP_BASE_NAME, short_name: APP_BASE_NAME });
});

it("requests the install manifest with the signed-in session", () => {
  expect(indexHtml).toMatch(/<link rel="manifest"[^>]+crossorigin="use-credentials"/);
});

it("keeps the web name when the server reports a nightly build", () => {
  expect(APP_BASE_NAME).toBe("Lazurio Chat");
  expect(APP_DISPLAY_NAME).toBe(
    APP_STAGE_LABEL === "Latest" ? "Lazurio Chat" : `Lazurio Chat (${APP_STAGE_LABEL})`,
  );
  const appDisplayName = resolveServerBackedAppDisplayName({
    baseName: APP_BASE_NAME,
    fallbackDisplayName: APP_DISPLAY_NAME,
    fallbackStageLabel: APP_STAGE_LABEL,
    primaryServerVersion: "0.1.17-nightly.20261221.1",
  });
  expect(appDisplayName).toBe("Lazurio Chat (Nightly)");

  const thread = { appDisplayName, projectTitle: "Project", threadTitle: "Thread" };
  expect(resolveWindowTitle({ ...thread, desktop: false })).toBe(
    "Project / Thread - Lazurio Chat (Nightly)",
  );
  expect(
    resolveWindowTitle({ ...thread, desktop: false, screenReader: { threadStatus: "Busy" } }),
  ).toBe("Busy: Thread - Project - Lazurio Chat (Nightly)");
  expect(resolveWindowTitle({ ...thread, desktop: true })).toBe("Project / Thread");
});
