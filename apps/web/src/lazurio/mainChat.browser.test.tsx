// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingsConfig,
} from "@t3tools/shared/keybindings";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

// The routes load it lazily; importing it here keeps the first transform out of the timeout.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { persistClientSettingsPatch } from "~/hooks/useSettings";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { readNewThreadProjectRef } from "~/lib/newThreadProject";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import mainChatStyles from "./mainChat.module.css";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  dispatchedCommands,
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

vi.mock("~/lib/newThreadProject", { spy: true });

const pinned = (name: string, pinOrderKey: string, shell = {}) => ({
  ...threadWithHistory(name, 1),
  shell: { pinnedAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"), pinOrderKey, ...shell },
});

it("waits on the home page for the Folder's project beside the main Chat's", async () => {
  await page.viewport(1280, 800);
  const main = pinned("main", "f");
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

const COORDINATOR = ProjectId.make("project-coordinator");
const main = {
  ...pinned("main", "z", { title: "Chat Coordinator", projectId: COORDINATOR }),
  title: "Chat Coordinator",
};
const first = pinned("first", "f");
const second = pinned("second", "m");
const plain = threadWithHistory("plain", 1);

const keyOf = ({ id }: { id: string }) => `${ENVIRONMENT_ID}:${id}`;
const rowOf = (thread: { id: string }) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${keyOf(thread)}"]`)!;
const listed = () =>
  [...document.querySelectorAll<HTMLElement>("[data-thread-item]")].map(
    (row) => row.dataset.threadItem,
  );

/** The whole app over a main Chat and three others, or over the same threads without one. */
async function open({
  managed = true,
  folders = true,
  at = plain as { id: string },
}: { managed?: boolean; folders?: boolean; at?: { id: string } } = {}) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => {
    useThreadSelectionStore.getState().clearSelection();
    localStorage.clear();
  });
  appAtomRegistry.reset();
  await page.viewport(1280, 900);
  stack.use(
    installFakeEnvironment([main, first, second, plain], {
      acceptCommands: true,
      // In the browser the numbers belong to its own tabs.
      keybindings: [
        ...DEFAULT_RESOLVED_KEYBINDINGS,
        ...compileResolvedKeybindingsConfig([{ key: "mod+1", command: "thread.jump.1" }]),
      ],
      extraProjects: [{ id: COORDINATOR, title: "Coordinator" }],
      ...(managed
        ? {
            managed: {
              lazurioManagedFolder: "/workspace/render",
              lazurioMainChat: { threadId: main.id, projectId: COORDINATOR },
            },
          }
        : {}),
    }),
  );
  const { router } = stack.use(await openApp(`/${ENVIRONMENT_ID}/${at.id}`));
  // The list with a folder for each project is the default. Only the other one sorts by dragging.
  await act(() => persistClientSettingsPatch({ boringSidebarEnabled: folders }, async () => {}));
  await vi.waitFor(() => expect(listed()).toHaveLength(4));
  await vi.waitFor(() => expect(listed()[0]).toBe(keyOf(managed ? main : first)));
  const owned = stack.move();
  return {
    path: () => router.state.location.pathname,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

const menuOf = async (thread: { id: string }) => {
  await userEvent.click(rowOf(thread), { button: "right" });
  await expect.element(page.getByRole("menuitem").first()).toBeVisible();
  const items = page
    .getByRole("menuitem")
    .elements()
    .map((item) => item.textContent);
  await userEvent.keyboard("{Escape}");
  return items;
};

/** Drags a row with the mouse and drops it on the upper edge of another one. */
async function drag(thread: { id: string }, over: { id: string }) {
  await userEvent.dragAndDrop(rowOf(thread), rowOf(over), {
    steps: 12,
    targetPosition: { x: 60, y: 3 },
  });
}

const writes = () =>
  dispatchedCommands().filter(({ type }) => type.startsWith("thread.") && !type.includes("visit"));

describe("the main Chat in the app", () => {
  it.each([
    { folders: true, list: "with project folders" },
    { folders: false, list: "of cards" },
  ])("stands first in the list $list, and the shortcuts count it first", async ({ folders }) => {
    await using app = await open({ folders });
    expect(listed()).toEqual([main, first, second, plain].map(keyOf));
    expect(rowOf(main).classList).toContain(mainChatStyles.row);
    expect(rowOf(first).classList).not.toContain(mainChatStyles.row);
    await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
    await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/${main.id}`));
  });

  it("lets others move only below it, and keeps out of their order", async () => {
    await using _app = await open({ folders: false });
    await drag(second, main);
    await vi.waitFor(() => expect(listed()).toEqual([main, second, first, plain].map(keyOf)));
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    const [command] = writes();
    expect(command).toMatchObject({ threadId: second.id });
    expect((command as { orderKey?: string }).orderKey! < "f").toBe(true);
  });

  it("does not move itself", async () => {
    await using _app = await open({ folders: false });
    await drag(main, second);
    expect(listed()).toEqual([main, first, second, plain].map(keyOf));
    expect(writes()).toEqual([]);
  });

  it("offers no action that it refuses", async () => {
    await using _app = await open();
    expect(await menuOf(main)).toEqual([
      "Mark unread",
      "Rename…",
      "Regenerate title",
      "Copy link",
      "Copy other",
    ]);
    expect(await menuOf(first)).toEqual(expect.arrayContaining(["Unpin", "Snooze", "Settle"]));
    const buttons = (thread: { id: string }) =>
      [...rowOf(thread).querySelectorAll("button[aria-label]")].map((button) =>
        button.getAttribute("aria-label"),
      );
    expect(buttons(main)).toEqual([]);
    expect(buttons(first)).toContain("Unpin thread");
  });

  it("leaves the shortcuts for settling and unpinning without effect", async () => {
    await using _app = await open({ at: main });
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}s{/Shift}{/ControlOrMeta}");
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}p{/Shift}{/ControlOrMeta}");
    expect(writes()).toEqual([]);
  });

  it("stays out of a selection", async () => {
    await using app = await open({ at: main });
    await userEvent.click(rowOf(first), { modifiers: ["Shift"] });
    const selected = () => [...useThreadSelectionStore.getState().selectedThreadKeys];
    expect(selected()).toEqual([keyOf(first)]);
    await userEvent.click(rowOf(main), { modifiers: ["ControlOrMeta"] });
    await userEvent.click(rowOf(main), { modifiers: ["Shift"] });
    expect(selected()).toEqual([keyOf(first)]);
    expect(app.path()).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
  });

  it("offers a side chat and no fork", async () => {
    await using _app = await open({ at: main });
    const editor = page.getByTestId("composer-editor");
    await userEvent.click(editor);
    await userEvent.keyboard("/");
    await expect.element(page.getByText("/side", { exact: true })).toBeVisible();
    await expect.element(page.getByText("/fork", { exact: true })).not.toBeInTheDocument();
  });

  it("keeps its project out of the lists and its name on the row", async () => {
    await using _app = await open();
    expect(rowOf(main).textContent).toContain("Coordinator");
    await userEvent.keyboard("{ControlOrMeta>}k{/ControlOrMeta}");
    await userEvent.keyboard("Coordinator");
    await expect
      .element(page.getByRole("dialog").getByText("Chat Coordinator").first())
      .toBeVisible();
    const options = page.getByRole("option").elements();
    expect(options.filter(({ textContent }) => textContent?.startsWith("Coordinator"))).toEqual([]);
  });

  it("shows its default name in the user's language", async () => {
    await using _app = await open({ at: main });
    await vi.waitFor(() => expect(rowOf(main).textContent).toContain("Chat Coordinator"));
    await act(async () => {
      startI18n();
      await persistClientSettingsPatch({ language: "cs" }, async () => {});
      await whenLocaleReady();
    });
    await vi.waitFor(() => expect(rowOf(main).textContent).toContain("Koordinátor Chatu"));
    await expect.element(page.getByRole("main").getByText("Koordinátor Chatu")).toBeVisible();
    expect(writes()).toEqual([]);
    await act(async () => {
      await persistClientSettingsPatch({ language: "system" }, async () => {});
      await whenLocaleReady();
    });
  });

  it("is an ordinary Chat on a host that has none", async () => {
    await using _app = await open({ managed: false, folders: false });
    expect(listed()).toEqual([first, second, main, plain].map(keyOf));
    expect(await menuOf(main)).toEqual(expect.arrayContaining(["Unpin", "Snooze", "Settle"]));
    expect(rowOf(main).classList).not.toContain(mainChatStyles.row);
    await drag(main, first);
    await vi.waitFor(() => expect(listed()).toEqual([main, first, second, plain].map(keyOf)));
  });
});
