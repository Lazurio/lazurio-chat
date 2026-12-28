// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The composer measures which of its controls fit, so it needs the real styles.
import "~/index.css";
// The routes load these lazily; importing them here keeps the first transform out of the timeout.
import "~/components/ChatView";
import "~/components/settings/SettingsPanels";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { act } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const LIMITED = { defaultRuntimeMode: "approval-required" };
const permissions = page.getByRole("button", { name: /^Permissions/ });
const supervised = page.getByRole("button", { name: "Permissions: Supervised" });
const fullAccess = page.getByRole("menuitemradio", { name: "Full access" });
const models = page.getByPlaceholder("Search models...");
const openModels = async () => {
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("composer model picker trigger missing");
  await userEvent.click(trigger);
  await expect.element(models).toBeVisible();
};
const openDraft = (id: string) => {
  const draftId = DraftId.make(id);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  return openApp(`/draft/${draftId}`);
};

it("offers permissions in a chat only while it has less than full access", async () => {
  await page.viewport(1280, 800);
  const thread = threadWithHistory("full-access", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const composer = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(composer);
  await expect.element(permissions).not.toBeInTheDocument();

  // The shortcut finds nothing to open, and the model picker has no permissions either.
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}a{/Shift}{/ControlOrMeta}");
  await expect.element(models).not.toBeInTheDocument();
  await openModels();
  await expect.element(permissions).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(models).not.toBeInTheDocument();

  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  act(() => useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required"));
  await userEvent.click(composer);
  await expect.element(supervised).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}a{/Shift}{/ControlOrMeta}");
  await userEvent.click(fullAccess);
  await expect.element(permissions).not.toBeInTheDocument();
});

it("starts a new chat with full access and without asking about it", async () => {
  await page.viewport(1280, 800);
  using _environment = installFakeEnvironment([]);
  await using _app = await openDraft("draft-full-access");
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await expect.element(permissions).not.toBeInTheDocument();
});

it("says when a new chat would start with less and lets the person change it", async () => {
  await page.viewport(1280, 800);
  using _environment = installFakeEnvironment([], { settings: LIMITED });
  await using _app = await openDraft("draft-limited");
  await userEvent.click(supervised);
  await userEvent.click(fullAccess);
  await expect.element(permissions).not.toBeInTheDocument();
});

it.each([
  { default: "full access", settings: {}, shown: false },
  { default: "less", settings: LIMITED, shown: true },
])("shows the default in Settings and its search only when it is less: $default", async (row) => {
  await page.viewport(1280, 800);
  using _environment = installFakeEnvironment([], { settings: row.settings });
  await using _app = await openApp("/settings/threads");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect.element(settings.getByText("Fallback model", { exact: true })).toBeVisible();
  const choice = settings.getByRole("combobox", { name: "Default permissions" });
  if (row.shown) await expect.element(choice).toBeVisible();
  else await expect.element(choice).not.toBeInTheDocument();

  await userEvent.fill(settings.getByRole("combobox", { name: "Search settings" }), "new thread");
  await expect.element(page.getByRole("option", { name: /^Default model/ })).toBeVisible();
  const found = page.getByRole("option", { name: /^Permissions/ });
  if (row.shown) await expect.element(found).toBeVisible();
  else await expect.element(found).not.toBeInTheDocument();
});
