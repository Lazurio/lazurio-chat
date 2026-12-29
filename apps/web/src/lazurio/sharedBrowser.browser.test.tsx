// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import type { PreviewOpenInput, PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The routes load these lazily; importing them here keeps their first transform out of the timeout.
import "~/components/ChatView";
import "~/components/preview/PreviewPanel";
import "~/routes/_chat.settings.browser";

import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

// The socket is the only fake layer of the app.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const LAZURIO = { managed: { lazurioManagedFolder: "/workspace/render" } };
/** What the person saved before, with a default of their own. */
const SAVED = {
  browserProfiles: [{ id: "work", name: "Work", kind: "persistent" as const }],
  browserDefaultProfileId: "work",
};

/** The whole app over a server with a browser, in Lazurio or outside it. */
async function open(path: string, environment: Partial<typeof LAZURIO>) {
  await page.viewport(1600, 1000);
  await using stack = new AsyncDisposableStack();
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const opened: PreviewOpenInput[] = [];
  stack.use(
    installFakeEnvironment([threadWithHistory("one", 1)], {
      ...environment,
      capabilities: { serverBrowser: true },
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.previewOpen, (input: PreviewOpenInput) => {
      opened.push(input);
      return Effect.succeed<PreviewSessionSnapshot>({
        ...input,
        tabId: `tab-${opened.length}`,
        navStatus: { _tag: "Idle" },
        canGoBack: false,
        canGoForward: false,
        updatedAt: "2026-07-13T00:00:00.000Z",
      });
    }),
  );
  stack.use(
    await openApp(path, () =>
      __setClientSettingsForTests({
        ...DEFAULT_CLIENT_SETTINGS,
        ...SAVED,
        onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      }),
    ),
  );
  const resources = stack.move();
  return { opened, [Symbol.asyncDispose]: () => resources.disposeAsync() };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const newTab = page.getByRole("group", { name: "New tab" });
const menuItems = () =>
  page
    .getByRole("menuitem")
    .elements()
    .map((item) => item.textContent);

it.each([
  {
    where: "in a Lazurio Environment",
    environment: LAZURIO,
    menu: "Open browser or incognito window",
    offered: ["Shared browser", "Incognito window"],
    saved: "Shared browser",
  },
  {
    where: "outside one",
    environment: {},
    menu: "Open browser in a profile",
    offered: ["Default", "Incognito", "Work"],
    saved: "Profile: Work",
  },
])("offers what separates sign-ins in the panel $where", async (given) => {
  await using app = await open(`/${ENVIRONMENT_ID}/one`, given.environment);
  await expect.element(page.getByText("Answer 0 for one.")).toBeVisible();
  await button("Toggle right panel").click();

  // The person's own default still opens, and the tab says which browser it is.
  await newTab.getByRole("button", { name: "Browser", exact: true }).click();
  await button("Preview menu").click();
  await expect.element(page.getByText(given.saved, { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  await expect.element(page.getByText(given.offered[0]!)).not.toBeInTheDocument();

  await button("New tab").click();
  await button(given.menu).click();
  await vi.waitFor(() => expect(menuItems()).toEqual(given.offered));
  await page.getByRole("menuitem", { name: given.offered[1]!, exact: true }).click();
  await expect.element(page.getByText(given.offered[1]!, { exact: true })).toBeVisible();
  expect(app.opened.map(({ profileId }) => profileId)).toEqual(["work", "incognito"]);
  expect(getClientSettings()).toMatchObject(SAVED);
});

it("says in Settings that the Environment shares its sign-ins, and offers no profiles", async () => {
  const search = page.getByRole("combobox", { name: "Search settings" });
  const shared = page.getByRole("heading", { name: "Shared browser", exact: true });
  const profiles = page.getByRole("heading", { name: "Browser profiles", exact: true });
  const results = () =>
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent);
  {
    await using _app = await open("/settings/browser", LAZURIO);
    await expect.element(shared).toBeVisible();
    await expect.element(page.getByText(/share one browser and its sign-ins/)).toBeVisible();
    await expect.element(profiles).not.toBeInTheDocument();
    await expect.element(button("Add profile")).not.toBeInTheDocument();
    await search.fill("browser profile");
    await vi.waitFor(() => expect(results()).toEqual([expect.stringMatching(/^Shared browser/)]));
    expect(getClientSettings()).toMatchObject(SAVED);
  }
  await using _outside = await open("/settings/browser", {});
  await expect.element(profiles).toBeVisible();
  await expect.element(button("Add profile")).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Rename Work" })).toHaveValue("Work");
  await expect.element(shared).not.toBeInTheDocument();
  await search.fill("browser profile");
  await vi.waitFor(() =>
    expect(results()).toEqual([
      expect.stringMatching(/^Browser profiles/),
      expect.stringMatching(/^Default browser profile/),
    ]),
  );
});
