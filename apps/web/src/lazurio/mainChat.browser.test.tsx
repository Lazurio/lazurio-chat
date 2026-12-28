// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingsConfig,
} from "@t3tools/shared/keybindings";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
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
const aside = {
  ...threadWithHistory("aside", 1),
  sideChatOf: main.id,
  shell: { projectId: COORDINATOR },
};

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
  group,
  at = plain,
}: {
  managed?: boolean;
  folders?: boolean;
  /** The group of the main Chat and the first one. */
  group?: ThreadGroup;
  at?: { id: string };
} = {}) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => {
    useThreadSelectionStore.getState().clearSelection();
    localStorage.clear();
  });
  const grouped = (thread: typeof main) => ({
    ...thread,
    shell: { ...thread.shell, ...(group ? { group } : {}) },
  });
  appAtomRegistry.reset();
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  await page.viewport(1280, 900);
  stack.use(
    installFakeEnvironment([grouped(main), grouped(first), second, plain, aside], {
      settings: { threadGroupsEnabled: group !== undefined },
      acceptCommands: true,
      capabilities: { threadWorkspaceMoves: true },
      // In the browser the numbers belong to its own tabs.
      keybindings: [
        ...DEFAULT_RESOLVED_KEYBINDINGS,
        ...compileResolvedKeybindingsConfig([
          { key: "mod+1", command: "thread.jump.1" },
          { key: "mod+2", command: "thread.regenerateTitle" },
        ]),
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
    // Out of Pinned, which would unpin it.
    await drag(main, plain);
    expect(listed()).toEqual([main, first, second, plain].map(keyOf));
    expect(writes()).toEqual([]);
  });

  it.each([{ managed: true }, { managed: false }])(
    "moves to another project's folder only as an ordinary chat: managed $managed",
    async ({ managed }) => {
      await using _app = await open({ managed });
      const folder = [...document.querySelectorAll<HTMLElement>("[data-project-folder]")].find(
        ({ textContent }) => textContent.includes("render"),
      )!;
      await userEvent.dragAndDrop(rowOf(main), folder, { steps: 12 });
      if (managed) expect(page.getByRole("dialog").elements()).toEqual([]);
      else await expect.element(page.getByRole("dialog")).toBeVisible();
    },
  );

  it("offers no action that it refuses", async () => {
    await using _app = await open();
    expect(await menuOf(main)).toEqual(["Mark unread", "Rename…", "Copy link", "Copy other"]);
    expect(await menuOf(first)).toEqual(
      expect.arrayContaining(["Unpin", "Snooze", "Settle", "Regenerate title"]),
    );
    const buttons = (thread: { id: string }) =>
      [...rowOf(thread).querySelectorAll("button[aria-label]")].map((button) =>
        button.getAttribute("aria-label"),
      );
    expect(buttons(main)).toEqual([]);
    expect(buttons(first)).toContain("Unpin thread");
  });

  it("joins no group, so a new Chat in one never opens in its project", async () => {
    await using _app = await open({ group: { id: "desk", name: "Desk" } });
    // The submenu with its group entries, or the one entry left of it.
    expect((await menuOf(main)).join()).not.toMatch(/Organize|group/);
    expect(await menuOf(first)).toContain("Organize");
    // Another client put it in this group. Here it still stands alone at the top.
    expect(rowOf(main).dataset.testid).toBe("sidebar-row-card");
    expect(rowOf(first).dataset.testid).toBe("sidebar-row-outline");
    await userEvent.click(page.getByRole("button", { name: "Group actions for Desk" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New thread in group" }));
    await vi.waitFor(() => {
      const drafts = Object.values(useComposerDraftStore.getState().draftThreadsByThreadKey);
      expect(drafts.map(({ projectId }) => projectId)).toEqual([PROJECT_ID]);
    });
  });

  it("leaves the shortcuts for settling, unpinning and a new title without effect", async () => {
    await using _app = await open({ at: main });
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}s{/Shift}{/ControlOrMeta}");
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}p{/Shift}{/ControlOrMeta}");
    await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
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

  it("stays out when Settle is dragged over more rows", async () => {
    await using _app = await open({ folders: false });
    const settle = (thread: { id: string }) =>
      rowOf(thread).querySelector<HTMLElement>('button[aria-label="Settle thread"]')!;
    await userEvent.hover(rowOf(second));
    await userEvent.dragAndDrop(settle(second), rowOf(main), { steps: 12 });
    await vi.waitFor(() =>
      expect(writes().map((command) => "threadId" in command && command.threadId)).toEqual(
        expect.arrayContaining([first.id, second.id]),
      ),
    );
    expect(writes()).toHaveLength(2);
  });

  it("offers in the header what its row does", async () => {
    await using _app = await open({ at: main });
    await userEvent.click(
      page.getByRole("button", { name: "Thread actions for Chat Coordinator" }),
    );
    await expect.element(page.getByRole("menuitem", { name: "Rename thread" })).toBeVisible();
    const items = page.getByRole("menuitem").elements();
    const refused = /pin|settle|snooze|group|archive|delete|move|continue/i;
    expect(items.filter(({ textContent }) => refused.test(textContent!))).toEqual([]);
  });

  it.each([
    { place: "the main Chat", at: main, name: "Chat Coordinator" },
    { place: "its side chat", at: aside, name: "Chat Coordinator" },
    { place: "another Chat", at: plain, name: "Lazurio" },
  ])("signs the answers in $place as $name", async ({ at, name }) => {
    await using _app = await open({ at });
    const answer = page.elementLocator(
      await vi.waitFor(() => {
        const row = document.querySelector('[data-message-role="assistant"]');
        expect(row).not.toBeNull();
        return row!;
      }),
    );
    await expect.element(answer.getByText(name, { exact: true })).toBeVisible();
    const mark = answer.element().querySelector('[data-slot="main-chat-icon"]');
    expect(mark !== null).toBe(name !== "Lazurio");
  });

  it("offers a side chat and no fork", async () => {
    await using _app = await open({ at: main });
    const editor = page.getByTestId("composer-editor");
    await userEvent.click(editor);
    await userEvent.keyboard("/");
    await expect.element(page.getByText("/side", { exact: true })).toBeVisible();
    await expect.element(page.getByText("/fork", { exact: true })).not.toBeInTheDocument();
  });

  it("keeps its project out of the lists, also while it is open", async () => {
    await using app = await open({ at: main });
    // Its own mark and project stand on its card, above the title.
    expect(rowOf(main).querySelector('[data-slot="main-chat-icon"]')).not.toBeNull();
    expect(rowOf(main).textContent).toMatch(/^Coordinator.*Chat Coordinator/);
    const starts = () => page.getByRole("button", { name: /^New thread in / }).elements();
    // The folder of the Lazurio project in the sidebar.
    expect(starts().map((button) => button.ariaLabel)).toEqual(["New thread in render"]);
    await userEvent.keyboard("{ControlOrMeta>}k{/ControlOrMeta}");
    const found = async (query: string) => {
      await userEvent.fill(page.getByRole("dialog").getByRole("combobox"), query);
      await expect.element(page.getByRole("option").first()).toBeVisible();
      return page
        .getByRole("option")
        .elements()
        .map(({ textContent }) => textContent);
    };
    // Finds the Chat, which names its project, and no entry for the project itself.
    await vi.waitFor(async () => {
      const options = await found("Coordinator");
      expect(options).toHaveLength(1);
      expect(options[0]).toMatch(/^Chat Coordinator/);
    });
    await userEvent.keyboard("{ControlOrMeta>}k{/ControlOrMeta}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}o{/Shift}{/ControlOrMeta}");
    await vi.waitFor(() => expect(app.path()).toMatch(/^\/draft\//));
    const drafts = Object.values(useComposerDraftStore.getState().draftThreadsByThreadKey);
    expect(drafts.map(({ projectId }) => projectId)).toEqual([PROJECT_ID]);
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
    // In the header and over the answer.
    await vi.waitFor(() =>
      expect(
        page.getByRole("main").getByText("Koordinátor Chatu", { exact: true }).elements(),
      ).toHaveLength(2),
    );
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
