// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const { shell } = vi.hoisted(() => ({
  shell: { load: (): Promise<unknown> => Promise.reject(new Error("No shell")) },
}));
vi.mock("./shellScript", () => ({ loadShell: () => shell.load() }));

const THREAD = threadWithHistory("thread-one", 1);
const button = (name: string) => page.getByRole("button", { name, exact: true });
const link = (name: string) => page.getByRole("link", { name, exact: true });

const limited = (session: number, weekly: number) => {
  const checkedAt = "2026-03-17T19:12:28.000Z";
  const resetsAt = "2099-01-01T00:00:00.000Z";
  return {
    ...CODEX_PROVIDER,
    usageLimits: {
      checkedAt,
      windows: [
        { id: "primary", kind: "session", label: "5h", usedPercent: session, resetsAt },
        { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: weekly, resetsAt },
      ],
    },
  };
};

/** The whole app over one thread, with the panel of Lazurio or without it. */
async function open({ panel = true, provider = CODEX_PROVIDER as unknown } = {}) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  await page.viewport(1440, 900);
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  stack.use(fakeApprovals());
  stack.use(installFakeEnvironment([THREAD], { providers: [provider] }));
  fakeShell.resetShell();
  fakeShell.defineScreen();
  shell.load = panel
    ? async () => ({ subscribePanel: fakeShell.subscribePanel })
    : () => Promise.reject(new Error("No shell"));
  const { router } = stack.use(await openApp(`/${ENVIRONMENT_ID}/${THREAD.id}`));
  const owned = stack.move();
  return {
    path: () => router.state.location.pathname,
    go: (path: string) => router.history.push(path),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

// Loading the whole app takes most of a test's time on a busy computer, so no test pays for it.
{
  await using _app = await open();
  await vi.waitFor(() => expect(button("Profile").query()).not.toBeNull(), { timeout: 60_000 });
}

it("has the panel of Lazurio from the first render", async () => {
  let standalone = false;
  const drawn = new MutationObserver(() => {
    standalone ||= button("Settings").query() !== null;
  });
  drawn.observe(document.body, { childList: true, subtree: true });
  await using _app = await open();
  await expect.element(button("Profile")).toBeVisible();
  drawn.disconnect();
  expect(standalone).toBe(false);
});

it("ends with the profile and how much is left of the limit that comes first", async () => {
  await using app = await open({ provider: limited(20, 38) });
  const ring = button("Weekly limit · 62% left");
  await expect.element(ring).toBeVisible();
  const profile = button("Profile").element().getBoundingClientRect();
  const box = ring.element().getBoundingClientRect();
  expect(box.left).toBeGreaterThanOrEqual(profile.right);
  expect(Math.abs(box.top + box.height / 2 - (profile.top + profile.height / 2))).toBeLessThan(2);
  // The profile leads to Settings, and the palette to the rest.
  for (const name of ["Settings", "Usage", "Wrapped"]) {
    await expect.element(button(name)).not.toBeInTheDocument();
  }
  await ring.click();
  await vi.waitFor(() => expect(app.path()).toBe("/usage"));
});

it("keeps the ring empty without a reading", async () => {
  await using app = await open();
  await button("Usage").click();
  await vi.waitFor(() => expect(app.path()).toBe("/usage"));
});

it("keeps the ring in the account's row under a card that takes the whole width", async () => {
  await using _app = await open();
  const ring = button("Usage");
  await expect.element(ring).toBeVisible();
  const before = ring.element().getBoundingClientRect();
  fakeShell.setShell({ newer: "1.2.3" });
  const card = page.getByText("Newer: 1.2.3");
  await expect.element(card).toBeVisible();
  const over = card.element().getBoundingClientRect();
  const after = ring.element().getBoundingClientRect();
  const account = button("Profile").element().getBoundingClientRect();
  expect(after.toJSON()).toEqual(before.toJSON());
  expect(account.top).toBeGreaterThanOrEqual(over.bottom);
  expect(over.left).toBe(account.left);
  expect(over.right).toBe(after.right);
});

it("counts the approvals in a row under the tools of Lazurio", async () => {
  await using app = await open();
  const row = link("Approvals, 4 waiting");
  await expect.element(row).toBeVisible();
  await expect.element(row).toHaveTextContent("Approvals4");
  expect(row.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
    link("Integrations").element().getBoundingClientRect().bottom - 1,
  );
  await row.click();
  await vi.waitFor(() => expect(app.path()).toBe("/approvals"));
  await expect.element(row).toHaveAttribute("aria-current", "page");
});

it("leaves the way back to the header of Lazurio's pages", async () => {
  await using app = await open();
  await expect.element(button("Profile")).toBeVisible();
  const footerTop = () =>
    document.querySelector("[data-sidebar=footer]")!.getBoundingClientRect().top;
  const inChat = footerTop();
  for (const path of ["/lazurio/files", "/approvals"]) {
    app.go(path);
    await expect.element(button("Back to Chat")).toBeVisible();
    await expect.element(button("Back")).not.toBeInTheDocument();
    // So the list of threads keeps its height too.
    expect(footerTop()).toBe(inChat);
  }
  // A page of T3 Code has no other way back.
  app.go("/workflows");
  await expect.element(button("Back")).toBeVisible();
  await expect.element(button("Back to Chat")).not.toBeInTheDocument();
  expect(footerTop()).toBeLessThan(inChat);
});

it("keeps the footer of T3 Code without the panel", async () => {
  await using _app = await open({ panel: false, provider: limited(20, 38) });
  for (const name of ["Settings", "Usage", "Approvals, 4 waiting"]) {
    await expect.element(button(name)).toBeVisible();
  }
  await expect.element(button("Weekly limit · 62% left")).not.toBeInTheDocument();
  await expect.element(button("Profile")).not.toBeInTheDocument();
});
