// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { useComposerDraftStore } from "~/composerDraftStore";
import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("./shellScript", () => ({
  loadShell: async () => ({ subscribePanel: fakeShell.subscribePanel }),
}));
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const day = (date: number) => DateTime.makeUnsafe(Date.UTC(2026, 2, date));
const chat = (title: string, sent: number, shell: FakeThread["shell"] = {}): FakeThread => ({
  ...threadWithHistory(title.toLowerCase().replaceAll(" ", "-"), 1),
  title,
  shell: { latestUserMessageAt: day(sent), ...shell },
});
const CHATS = [
  chat("Older plan", 3),
  chat("Pinned price list", 1, { pinnedAt: day(2) }),
  chat("Newest offer", 9),
  chat("Snoozed order", 8, {
    snoozedAt: day(8),
    snoozedUntil: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
  }),
  chat("Settled invoice", 7, { settledOverride: "settled", settledAt: day(8) }),
];

async function openPhone(
  path = "/",
  shell: Parameters<typeof fakeShell.setShell>[0] = {},
  ...environment: Partial<Parameters<typeof installFakeEnvironment>>
) {
  const [chats = CHATS, options] = environment;
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  await page.viewport(390, 844);
  fakeShell.resetShell();
  fakeShell.setShell(shell);
  stack.use(fakeApprovals());
  stack.use(installFakeEnvironment(chats, options));
  const { router } = stack.use(await openApp(path));
  await vi.waitFor(() => expect(more.query()).not.toBeNull(), { timeout: 60_000 });
  return { app: stack.move(), router };
}

const more = page
  .getByRole("navigation", { name: "Bottom navigation" })
  .getByRole("button", { name: "More" });
const tiles = page.getByRole("region", { name: "More" });
const drawer = page.getByRole("dialog", { name: "Threads" });
const openDrawer = page.getByRole("button", { name: "Toggle main sidebar" });

it.each([
  ["an older shell, below its tiles", false],
  ["a newer shell, in its grid", true],
] as const)("draws Chat's tiles with %s and returns to each", async (_name, tileSlot) => {
  const { app, router } = await openPhone("/", { tileSlot });
  await using _app = app;
  await more.click();
  await expect.element(tiles.getByRole("link", { name: "Settings" })).toBeVisible();
  const names = ["Apps", "Files", "Integrations", "Usage", "Connections"];
  const all = [
    ...names.map((name) => tiles.getByRole("link", { name, exact: true })),
    tiles.getByRole("link", { name: "Approvals, 4 waiting" }),
    tiles.getByRole("button", { name: "Environment", exact: true }),
    tiles.getByRole("link", { name: "Settings", exact: true }),
  ];
  await expect.element(all[5]!).toBeVisible();
  // Two in a row, in this order, wherever each of them is drawn.
  const boxes = all.map((tile) => tile.element().getBoundingClientRect());
  for (const [index, box] of boxes.entries()) {
    expect(box.height).toBeGreaterThanOrEqual(116);
    const before = boxes[index - 1];
    if (before) expect(box.top > before.top || box.left >= before.right).toBe(true);
  }
  const tools = document.querySelector("lazurio-tools")!;
  expect(tools.contains(all[3]!.element())).toBe(tileSlot);
  if (tileSlot) expect(all[3]!.element().parentElement).toBe(tools);

  for (const [index, path] of [
    [3, "/usage"],
    [4, "/settings/connections"],
    [5, "/approvals"],
    [7, "/settings"],
  ] as const) {
    await all[index]!.click();
    await vi.waitFor(() => expect(router.state.location.pathname).toContain(path));
    router.history.back();
    await expect.element(tiles).toBeVisible();
    await expect.element(all[index]!).toHaveFocus();
  }
  await all[6]!.click();
  await expect.element(page.getByRole("dialog", { name: "Environments" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(all[6]!).toHaveFocus();
});

it("keeps what the header had under one button, less outside a chat", async () => {
  const { app } = await openPhone(`/${ENVIRONMENT_ID}/${CHATS[0]!.id}`);
  await using _app = app;
  const rows = (name: string) =>
    [
      ...page
        .getByRole("dialog", { name })
        .element()
        .querySelectorAll<HTMLElement>("button:not([aria-label])"),
    ].map((row) => {
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      return row.textContent;
    });
  const chatOptions = page.getByRole("button", { name: "Chat options" });
  await chatOptions.click();
  await expect.element(page.getByRole("dialog", { name: "Chat options" })).toBeVisible();
  const inChat = rows("Chat options");
  expect(inChat.slice(0, 4)).toEqual(["New Chat", "Thread details", "Terminal", "Right panel"]);
  expect(inChat.at(-1)).toBe("Profile");
  expect(inChat.some((row) => row!.includes("Thread actions"))).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(chatOptions).toHaveFocus();

  await more.click();
  await page.getByRole("button", { name: "Page options" }).click();
  await expect.element(page.getByRole("dialog", { name: "Page options" })).toBeVisible();
  expect(rows("Page options")).toEqual(["Back to Chat", "Profile"]);
});

it("lists the chats by name alone in the left panel", async () => {
  const { app, router } = await openPhone();
  await using _app = app;
  await openDrawer.click();
  await expect.element(drawer.getByRole("heading", { name: "Chats" })).toBeVisible();
  const rows = () =>
    [...drawer.element().querySelectorAll<HTMLElement>('[data-testid="sidebar-row-phone"]')].map(
      (row) => {
        expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        // Nothing but the name: no group, project, time or person.
        return row.textContent;
      },
    );
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  expect(rows()).toEqual(["Pinned price list", "Newest offer", "Older plan"]);
  await expect
    .element(drawer.getByRole("button", { name: /^Pinned price list.*Pinned$/ }))
    .toBeVisible();
  await expect
    .element(drawer.getByRole("button", { name: "More, Approvals, 4 waiting" }))
    .toBeVisible();

  for (const [shelf, title] of [
    ["Snoozed", "Snoozed order"],
    ["Settled", "Settled invoice"],
  ] as const) {
    const heading = drawer.getByRole("button", { name: new RegExp(`^${shelf}\\s*1$`) });
    if (heading.element().ariaExpanded === "false") await heading.click();
    await expect.element(heading).toHaveAttribute("aria-expanded", "true");
    await vi.waitFor(() => expect(rows()).toContain(title));
  }

  await userEvent.keyboard("{Escape}");
  await expect.element(drawer).not.toBeInTheDocument();
  await expect.element(openDrawer).toHaveFocus();
  await openDrawer.click();
  await drawer.getByRole("button", { name: /^Newest offer/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${CHATS[2]!.id}`),
  );
  await expect.element(drawer).not.toBeInTheDocument();
});

it("keeps the main Chat first, and starts a new chat beside it", async () => {
  const projectId = ProjectId.make("project-coordinator");
  const main = chat("Chat Coordinator", 2, { projectId, pinnedAt: day(1), pinOrderKey: "z" });
  const chats = [...CHATS.slice(0, 3), main];
  const { app, router } = await openPhone(`/${ENVIRONMENT_ID}/${main.id}`, {}, chats, {
    extraProjects: [{ id: projectId, title: "Coordinator" }],
    managed: {
      lazurioManagedFolder: "/workspace/render",
      lazurioMainChat: { threadId: main.id, projectId },
    },
  });
  await using _app = app;
  await openDrawer.click();
  const rows = drawer.getByTestId("sidebar-row-phone");
  await vi.waitFor(() =>
    expect(rows.elements().map((row) => row.textContent)).toEqual([
      "Chat Coordinator",
      "Pinned price list",
      "Newest offer",
      "Older plan",
    ]),
  );
  await userEvent.keyboard("{Escape}");
  await expect.element(drawer).not.toBeInTheDocument();

  // Its own project takes no other chat, so the new one opens in the Folder's.
  await page.getByRole("button", { name: "Chat options" }).click();
  await page
    .getByRole("dialog", { name: "Chat options" })
    .getByRole("button", { name: "New Chat" })
    .click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
  const drafts = Object.values(useComposerDraftStore.getState().draftThreadsByThreadKey);
  expect(drafts.map((draft) => draft.projectId)).toEqual([PROJECT_ID]);
});

it("opens the left panel from Usage, which it leaves", async () => {
  const { app, router } = await openPhone();
  await using _app = app;
  await more.click();
  await tiles.getByRole("link", { name: "Usage" }).click();
  const usage = page.getByRole("dialog", { name: "Usage" });
  await expect.element(usage.getByRole("button", { name: /Sample · Development/ })).toBeVisible();
  await usage.getByRole("button", { name: "Toggle main sidebar" }).click();
  await expect.element(usage).not.toBeInTheDocument();
  await expect.element(drawer.getByRole("heading", { name: "Chats" })).toBeVisible();
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe("/usage"));
  await vi.waitFor(() =>
    expect(drawer.element()).toContainElement(document.activeElement as HTMLElement),
  );
  await userEvent.keyboard("{Escape}");
  await expect.element(openDrawer).toHaveFocus();
});
