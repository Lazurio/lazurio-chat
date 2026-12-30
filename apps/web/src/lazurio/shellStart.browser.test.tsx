import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { use } from "react";
import { expect, it, vi } from "vite-plus/test";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import * as fakeShell from "../../test/fakeShell";
import { render } from "../../test/render";
import { AppsLanguage } from "./AppsLanguage";
import { ShellPanelHost } from "./ShellPanelHost";
import { ShellPanel } from "./shellPanelState";
import { __resetShellForTests, startShell, whenShellAnswered } from "./shellStart";

/** Opens Chat as the app does and gives what each render showed, from the first one. */
async function openChat(load: () => Promise<unknown>) {
  __resetShellForTests();
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  startI18n();
  startShell(load);
  await whenShellAnswered();
  await whenLocaleReady();
  const renders: Array<string> = [];
  function Render() {
    const layout = use(ShellPanel) === null ? "standalone" : "panel";
    renders.push(`${layout}: ${useGT()`Cancel`}`);
    return null;
  }
  const screen = await render(
    <I18nProvider>
      <AppsLanguage load={load} />
      <ShellPanelHost load={load}>
        <Render />
      </ShellPanelHost>
    </I18nProvider>,
    { locale: false },
  );
  await whenLocaleReady();
  return {
    renders: () => [...new Set(renders)],
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      languages.mockRestore();
      __resetClientSettingsPersistenceForTests();
      __resetShellForTests();
      fakeShell.resetShell();
    },
  };
}

it("opens in the language of Apps and with the panel at once", async () => {
  fakeShell.setShell({ ready: false });
  let locale: unknown = null;
  const listeners = new Set<(locale: unknown) => void>();
  // The script says nothing until it has read the document of the Environment.
  setTimeout(() => {
    locale = "cs";
    for (const listener of listeners) listener(locale);
    fakeShell.setShell({ ready: true });
  });
  await using chat = await openChat(async () => ({
    subscribePanel: fakeShell.subscribePanel,
    subscribeAppsLocale: (listener: (locale: unknown) => void) => {
      listeners.add(listener);
      listener(locale);
      return () => void listeners.delete(listener);
    },
  }));
  expect(chat.renders()).toEqual(["panel: Zrušit"]);
  // Only the mounted component follows the later changes.
  expect(listeners.size).toBe(1);
});

it.each([
  ["missing", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["older", async () => ({})],
  ["silent", () => new Promise(() => {})],
  ["without a known language", async () => ({ subscribeAppsLocale: () => () => {} })],
] as const)("opens as it is with a shell that is %s", async (_name, load) => {
  await using chat = await openChat(load);
  expect(chat.renders()).toEqual(["standalone: Cancel"]);
});
