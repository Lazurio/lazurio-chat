// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The routes load it lazily; importing it here keeps the first transform out of the timeout.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { readNewThreadProjectRef } from "~/lib/newThreadProject";
import {
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock("~/lib/newThreadProject", { spy: true });

it("waits on the home page for the Folder's project beside the main Chat's", async () => {
  await page.viewport(1280, 800);
  const main = threadWithHistory("main", 1);
  const managed = {
    lazurioManagedFolder: "/workspace/Lazurio",
    lazurioMainChat: { threadId: main.id, projectId: PROJECT_ID },
  };
  using _without = installFakeEnvironment([main], { managed });
  await using app = await openApp("/");
  await expect.element(page.getByText(main.title).first()).toBeVisible();

  expect(app.router.state.location.pathname).toBe("/");

  const folder = ProjectId.make("project-folder");
  using _with = installFakeEnvironment([main], {
    managed,
    extraProjects: [{ id: folder, title: "Lazurio" }],
  });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const drafts = Object.values(useComposerDraftStore.getState().draftThreadsByThreadKey);
  expect(drafts.map((draft) => draft.projectId)).toEqual([folder]);
  // It never tried before there was a project to open.
  expect(readNewThreadProjectRef).toHaveBeenCalledOnce();
});
