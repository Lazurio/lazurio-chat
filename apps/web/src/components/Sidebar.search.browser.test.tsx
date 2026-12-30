import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { useSearchQueryHistoryStore } from "~/searchQueryHistoryStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const first = threadWithHistory("search-first", 1);
const second = threadWithHistory("search-second", 1);
const storageKey = "t3code:thread-search-history:v1";

// Mounts the whole app on the second thread with `history` as the saved recent searches.
// Each test mounts its own app: one long flow overran the per-test timeout on slow CI runners.
async function openSearchApp(
  history: ReadonlyArray<string> = [],
  threads = [first, second],
  options?: Parameters<typeof installFakeEnvironment>[1],
) {
  await using stack = new AsyncDisposableStack();
  const searchHistory = useSearchQueryHistoryStore.getState();
  searchHistory.clear();
  for (const query of history) searchHistory.remember(query);
  stack.use(installFakeEnvironment(threads, options));
  stack.use(
    vi
      .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
      .mockResolvedValue({ status: "authenticated" }),
  );
  await page.viewport(1400, 900);
  const screen = stack.use(await openApp(`/${ENVIRONMENT_ID}/${second.id}`));
  await vi.waitFor(() => {
    expect(screen.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
  });
  return {
    app: stack.move(),
    router: screen.router,
    search: screen.getByRole("combobox", { name: "Search threads" }),
    results: screen.getByRole("listbox", { name: "Thread search results" }),
    recent: screen.getByRole("listbox", { name: "Recent searches" }),
    clearHistory: screen.getByRole("button", { name: "Clear search history" }),
    clearSearch: screen.getByRole("button", { name: "Clear thread search" }),
  };
}

it("keeps the search query and results after opening a result", async () => {
  const { app, router, search, results } = await openSearchApp();
  await using _app = app;
  await userEvent.fill(search, "search-");
  await expect.element(results.getByRole("option")).toHaveLength(2);

  await results.getByRole("option", { name: new RegExp(first.title) }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
  });
  await expect.element(search).toHaveValue("search-");
  await expect.element(results.getByRole("option")).toHaveLength(2);

  // The mounted second row moves up, and a click on it must use its new place and query.
  await userEvent.fill(search, "search-second");
  await expect.element(results.getByRole("option")).toHaveLength(1);
  await results.getByRole("option", { name: new RegExp(second.title) }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
  });
  expect(useSearchQueryHistoryStore.getState().queries[0]).toBe("search-second");
});

it("reopens and clears recent searches", async () => {
  const { app, search, results, recent, clearSearch, clearHistory } = await openSearchApp([
    "search-",
  ]);
  await using _app = app;
  await expect.element(recent).not.toBeInTheDocument();
  await search.click();
  const saved = recent.getByRole("option", { name: "search-", exact: true });
  await expect.element(saved).toBeVisible();
  await userEvent.fill(search, "no matching thread");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(recent.getByRole("option", { name: "no matching thread" })).toBeVisible();
  await saved.click();
  await expect.element(search).toHaveValue("search-");
  await expect.element(search).toHaveFocus();
  await expect.element(results.getByRole("option")).toHaveLength(2);
  await clearSearch.click();
  await expect.element(saved).toHaveLength(1);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.element(search).toHaveValue("search-");
  await userEvent.keyboard("{Escape}{Escape}");
  await expect.element(recent).not.toBeInTheDocument();
  await search.click();
  await clearHistory.click();
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("");
  await expect.element(recent).not.toBeInTheDocument();
});

it("shares recent searches across tabs and keeps them for the session when storage is full", async () => {
  const { app, router, search, results, recent, clearHistory } = await openSearchApp();
  await using _app = app;
  localStorage.setItem(
    storageKey,
    JSON.stringify({ state: { queries: ["other tab"] }, version: 0 }),
  );
  await userEvent.fill(search, "current tab");
  await userEvent.keyboard("{Escape}");
  await expect.element(recent.getByRole("option", { name: "other tab" })).toBeVisible();
  localStorage.removeItem(storageKey);
  window.dispatchEvent(new StorageEvent("storage", { key: storageKey, storageArea: localStorage }));
  await expect.element(recent).not.toBeInTheDocument();

  const setItem = Storage.prototype.setItem;
  using _quota = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === storageKey) throw new DOMException("Storage is full", "QuotaExceededError");
    setItem.call(this, key, value);
  });
  await userEvent.fill(search, "search-");
  await results.getByRole("option", { name: new RegExp(first.title) }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
  });
  await userEvent.fill(search, "session only");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(recent.getByRole("option", { name: "search-" })).toBeVisible();
  await expect.element(recent.getByRole("option", { name: "session only" })).toBeVisible();
  await clearHistory.click();
  await expect.element(recent).not.toBeInTheDocument();
});

it("keeps New Chat and search above the scrolling project scope during search", async () => {
  // With one project there is nothing to choose, so its row stays away.
  const { app, search, results } = await openSearchApp([], undefined, {
    extraProjects: [{ id: ProjectId.make("project-other"), title: "Other" }],
  });
  await using _app = app;
  const newChat = page.getByRole("button", { name: "New Chat", exact: true });
  const projects = page.getByRole("combobox", { name: "Projects" });
  await expect.element(newChat).toBeVisible();
  newChat.element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(search).toHaveFocus();
  await userEvent.fill(search, "search-");
  await expect.element(results.getByRole("option")).toHaveLength(2);
  await expect.element(projects).toBeVisible();
  const viewport = projects.element().closest('[data-slot="scroll-area-viewport"]');
  expect(viewport).not.toBeNull();
  expect(viewport).not.toContainElement(newChat.element());
  expect(viewport).not.toContainElement(search.element());
  await projects.click();
  await expect.element(projects).toHaveAttribute("aria-expanded", "true");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("search-");
});

it("keeps a single New Chat and search toggle at the bottom of the phone drawer", async () => {
  const touch = async (enabled: boolean) => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 1 });
  };
  await touch(true);
  await using _touch = { [Symbol.asyncDispose]: () => touch(false) };
  const threads = Array.from({ length: 12 }, (_, i) => threadWithHistory(`topic-${i}`, 1));
  const { app, router } = await openSearchApp([], [first, second, ...threads]);
  await using _app = app;
  await page.viewport(390, 844);
  await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  const projects = page.getByRole("combobox", { name: "Projects" });
  const newChat = page.getByRole("button", { name: "New Chat", exact: true });
  const toggle = page.getByRole("button", { name: "Search threads" });
  const search = page.getByRole("combobox", { name: "Search threads" });
  await expect.element(projects).toBeVisible();
  await expect.element(newChat).toHaveLength(1);
  await expect.element(toggle).toHaveLength(1);
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();

  for (const [width, height] of [
    [390, 844],
    [320, 420],
  ] as const) {
    await page.viewport(width, height);
    await vi.waitFor(() => {
      const chat = newChat.element().getBoundingClientRect();
      const button = toggle.element().getBoundingClientRect();
      expect(chat.bottom).toBeGreaterThan(height - 32);
      expect(chat.right).toBeLessThanOrEqual(button.left);
      expect(button.right).toBeLessThanOrEqual(width);
      for (const control of [projects, newChat, toggle]) {
        const element = control.element();
        const box = element.getBoundingClientRect();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        const hit = document.elementFromPoint(box.left + 2, box.top + box.height / 2);
        expect(hit?.closest("button")).toBe(element);
      }
    });
  }

  const last = Array.from(document.querySelectorAll("[data-sidebar-row]")).at(-1)!;
  const viewport = last.closest('[data-slot="scroll-area-viewport"]')!;
  const top = newChat.element().getBoundingClientRect().top;
  viewport.scrollTop = viewport.scrollHeight;
  expect(viewport.scrollTop).toBeGreaterThan(0);
  const bottom = viewport.getBoundingClientRect().bottom;
  expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(bottom);
  expect(bottom).toBeLessThanOrEqual(top);
  expect(newChat.element().getBoundingClientRect().top).toBe(top);

  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
  expect(viewport.scrollTop).toBe(0);
  await expect.element(search).toHaveFocus();
  await userEvent.fill(search, "search-");
  const results = page.getByRole("listbox", { name: "Thread search results" });
  await expect.element(results.getByRole("option")).toHaveLength(2);
  await expect.element(projects).toBeVisible();
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.element(search).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(toggle).toHaveFocus();

  const drafts: string[] = [];
  const unsubscribe = router.history.subscribe(({ location }) => {
    if (location.pathname.startsWith("/draft/")) drafts.push(location.pathname);
  });
  try {
    await newChat.click();
    await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
    expect(drafts).toHaveLength(1);
  } finally {
    unsubscribe();
  }
});
