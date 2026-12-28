import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { getThemeSnapshot, refreshTheme, setAppearanceMode, setTheme } from "~/hooks/useTheme";
import { appAtomRegistry, AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { themeServerEnvironmentThemesAtom, themeServerSettingsAtom } from "~/state/server";
import { THEME_HALVES_STORAGE_KEY } from "~/themePalette";
import { act, render } from "../../test/render";
import { AppsTheme } from "./AppsTheme";

/** A server's default, which has to be a theme that Chat has. */
const DEFAULT_THEME = "t3-chat";
const root = document.documentElement;
const loadShell = async () => ({});
const worn = () => root.dataset.themeId;

/** The theme of Apps as the shell declares it. */
const declare = (theme: string) =>
  act(async () => {
    root.dataset.lazurioEnvironmentTheme = theme;
    document.dispatchEvent(new CustomEvent("lazurio-theme"));
  });

/** Chat after its start, in the theme that T3 gave it. */
async function openChat({
  theme = "system",
  apps,
  defaultTheme = DEFAULT_THEME,
  published = [],
  load = loadShell,
}: {
  readonly theme?: string;
  readonly apps?: string;
  readonly defaultTheme?: string;
  readonly published?: ReadonlyArray<never> | null;
  readonly load?: () => Promise<unknown>;
} = {}) {
  setTheme(theme);
  if (apps !== undefined) root.dataset.lazurioEnvironmentTheme = apps;
  const settings = { ...DEFAULT_SERVER_SETTINGS, defaultTheme };
  const get = appAtomRegistry.get.bind(appAtomRegistry);
  const registry = vi.spyOn(appAtomRegistry, "get").mockImplementation(((atom: never) => {
    if (atom === themeServerEnvironmentThemesAtom) return published;
    if (atom === themeServerSettingsAtom) return settings;
    return get(atom);
  }) as never);
  const screen = await render(
    <AppAtomRegistryProvider>
      <AppsTheme load={load} />
    </AppAtomRegistryProvider>,
  );
  return {
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      registry.mockRestore();
    },
  };
}

/** A browser that has not seen Chat yet. */
function newBrowser() {
  localStorage.clear();
  delete root.dataset.lazurioEnvironmentTheme;
  setTheme("system");
  localStorage.clear();
}

it("follows Apps in the person's own appearance, also on the next start", async () => {
  newBrowser();
  setAppearanceMode("dark");
  {
    await using _ = await openChat({ theme: DEFAULT_THEME, apps: "ocean" });
    await expect.poll(worn).toBe("ocean");
    await declare("ember");
    expect(worn()).toBe("ember");
    await declare("lazurio");
    expect(worn()).toBe(DEFAULT_THEME);
    await declare("ember");
  }
  await using _ = await openChat({ theme: getThemeSnapshot().theme, apps: "grove" });
  await expect.poll(worn).toBe("grove");
  expect(root.classList.contains("dark")).toBe(true);
});

it("keeps a theme picked in Chat until it is the one of Apps again", async () => {
  newBrowser();
  await using _ = await openChat({ theme: "iris", apps: "ocean" });
  await declare("ember");
  expect(worn()).toBe("iris");

  await act(() => void setTheme("ember"));
  await declare("grove");
  expect(worn()).toBe("grove");

  // Another theme for each appearance is the person's own too.
  localStorage.setItem(THEME_HALVES_STORAGE_KEY, JSON.stringify({ light: "iris" }));
  refreshTheme();
  await declare("ocean");
  expect(getThemeSnapshot()).toMatchObject({ theme: "grove", themeHalves: { light: "iris" } });
});

it("wears T3's own look for Lazurio where the server has no default, and leaves an unknown theme", async () => {
  newBrowser();
  await using _ = await openChat({ defaultTheme: "", apps: "ocean" });
  await expect.poll(worn).toBe("ocean");
  await declare("a-theme-of-tomorrow");
  expect(worn()).toBe("ocean");
  await declare("lazurio");
  expect(worn()).toBeUndefined();
});

it("waits for the server's themes, whose default T3 adopts first", async () => {
  newBrowser();
  {
    await using _ = await openChat({ published: null, apps: "ocean" });
    await declare("ocean");
    expect(worn()).toBeUndefined();
  }
  // The change is still to be taken once they are here.
  await using _ = await openChat({ apps: "ocean" });
  await expect.poll(worn).toBe("ocean");
});

it("changes nothing without the shell", async () => {
  newBrowser();
  await using _ = await openChat({
    theme: "iris",
    load: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  expect(worn()).toBe("iris");
});
