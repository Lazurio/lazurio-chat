import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { T } from "gt-react";
import { expect, it, vi } from "vite-plus/test";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
  persistClientSettingsPatch,
} from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { getFormattingLocale, startI18n, whenLocaleReady } from "~/i18n/runtime";
import { act, render } from "../../test/render";
import { AppsLanguage } from "./AppsLanguage";

const listeners = new Set<(locale: unknown) => void>();
let appsLocale: unknown;

const loadShell = async (): Promise<unknown> => ({
  subscribeAppsLocale: (listener: (locale: unknown) => void) => {
    listeners.add(listener);
    listener(appsLocale);
    return () => void listeners.delete(listener);
  },
});

const setAppsLocale = (locale: unknown) =>
  act(async () => {
    appsLocale = locale;
    for (const listener of listeners) listener(locale);
    await whenLocaleReady();
  });
const choose = (language: string) =>
  act(async () => {
    await persistClientSettingsPatch({ language }, async () => {});
    await whenLocaleReady();
  });

async function openChat(browser: ReadonlyArray<string>, apps: unknown = null, load = loadShell) {
  appsLocale = apps;
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);
  startI18n();
  await whenLocaleReady();
  // The app's own runtime sets the language here, so the test's renderer leaves it alone.
  const screen = await render(
    <I18nProvider>
      <AppsLanguage load={load} />
      <p>
        <T>Cancel</T>
      </p>
    </I18nProvider>,
    { locale: false },
  );
  return {
    text: screen.getByRole("paragraph"),
    unmount: screen.unmount,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      languages.mockRestore();
      __resetClientSettingsPersistenceForTests();
    },
  };
}

it("follows Apps, keeps a choice made in Chat and saves nothing by itself", async () => {
  await using chat = await openChat(["en-US"]);
  const { text } = chat;
  await expect.element(text).toHaveTextContent("Cancel");

  await setAppsLocale("cs");
  await expect.element(text).toHaveTextContent("Zrušit");
  expect(getFormattingLocale()).toBe("cs");
  expect(getClientSettings().language).toBe("system");

  await choose("de");
  await expect.element(text).toHaveTextContent("Abbrechen");
  await setAppsLocale("en");
  await setAppsLocale("cs");
  await expect.element(text).toHaveTextContent("Abbrechen");
  await choose("system");
  await expect.element(text).toHaveTextContent("Zrušit");

  // Unknown again, as after a lost access, and a value outside the interface.
  await setAppsLocale(null);
  await expect.element(text).toHaveTextContent("Cancel");
  await setAppsLocale("cs");
  await setAppsLocale("de");
  await expect.element(text).toHaveTextContent("Cancel");

  await setAppsLocale("cs");
  await act(() => chat.unmount());
  await whenLocaleReady();
  expect(listeners.size).toBe(0);
  expect(getFormattingLocale()).toBeUndefined();
});

it("puts English Apps before a Czech browser", async () => {
  await using chat = await openChat(["cs-CZ", "cs"], "en");
  await expect.element(chat.text).toHaveTextContent("Cancel");
});

it.each([
  ["missing", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["older", async () => ({ subscribePanel: () => () => {} })],
  ["without a known language", loadShell],
] as const)("keeps the browser's language with a shell that is %s", async (_name, load) => {
  await using chat = await openChat(["cs-CZ", "cs"], null, load);
  await expect.element(chat.text).toHaveTextContent("Zrušit");
});
