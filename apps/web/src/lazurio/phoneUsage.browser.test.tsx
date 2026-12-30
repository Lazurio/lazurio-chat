// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import {
  USAGE_CONTRACT_VERSION,
  UsageDay,
  UsageReadError,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

// The routes load these lazily; importing them here keeps their first transform out of the timeout.
import "~/components/ChatView";
import "~/components/usage/UsagePage";
import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  answerRpc,
  CODEX_PROVIDER,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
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

const HOUR = 3_600_000;
// Chat keeps the last answer about a period, so each test has a day of its own.
let now = Date.parse("2026-03-17T12:00:00.000Z");
const inHours = (hours: number) => new Date(now + hours * HOUR).toISOString();
/** 30% of the week is used, and it starts again in 50 hours. */
const limitedProvider = () => ({
  ...CODEX_PROVIDER,
  usageLimits: {
    checkedAt: inHours(0),
    windows: [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 30,
        resetsAt: inHours(50),
        windowDurationMins: 7 * 24 * 60,
      },
    ],
  },
});

/** 12,000 tokens a day of the period for a quarter of a dollar, all on the last day. */
function summary(input: UsageSummaryInput): UsageSummary {
  const days =
    1 + Math.round((Date.parse(input.untilDay) - Date.parse(input.sinceDay)) / (24 * HOUR));
  return {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: inHours(0),
    timeZone: input.timeZone,
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    buckets: [
      {
        day: UsageDay.make(input.untilDay),
        provider: "codex",
        model: "gpt-5.4",
        totals: {
          uncachedInputTokens: 10_000 * days,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 2_000 * days,
          reasoningTokens: 0,
        },
        costUsd: days / 4,
        cacheSavingsUsd: 0,
        costSource: "modelPriced",
        records: 1,
        unpricedRecords: 0,
        sessions: 1,
      },
    ],
    sources: [
      {
        fingerprint: {
          hostId: "host",
          provider: "codex",
          resolvedHomePath: "/home/person/.codex",
          volumeId: "1",
        },
        status: "ok",
        scannedFiles: 1,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 1,
        message: null,
      },
    ],
    pricing: { status: "fresh", source: "test", fetchedAt: null, knownModels: 1 },
    scanDurationMs: 1,
  };
}

async function openUsage(
  width: number,
  answer: (input: UsageSummaryInput) => Effect.Effect<UsageSummary, UsageReadError> = (input) =>
    Effect.succeed(summary(input)),
) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  await page.viewport(width, 844);
  now += 24 * HOUR;
  vi.setSystemTime(now);
  stack.defer(() => void vi.useRealTimers());
  fakeShell.resetShell();
  fakeShell.setShell({});
  stack.use(answerRpc(WS_METHODS.serverGetUsageSummary, answer));
  stack.use(
    installFakeEnvironment([threadWithHistory("one", 1)], { providers: [limitedProvider()] }),
  );
  stack.use(await openApp("/usage"));
  const dialog = page.getByRole("dialog", { name: "Usage" });
  await expect.element(dialog, { timeout: 60_000 }).toBeVisible();
  return { app: stack.move(), dialog };
}

it("shows a phone what is left, when it comes back, and what was spent, without filters", async () => {
  const { app, dialog } = await openUsage(390);
  await using _app = app;

  await expect.element(dialog.getByRole("heading", { name: "Usage", exact: true })).toBeVisible();
  await expect.element(dialog.getByText(/70%/).first()).toBeVisible();
  await expect.element(dialog.getByText(/resets in 2d/).first()).toBeVisible();

  const spend = dialog.getByRole("region", { name: "Tokens and cost" });
  for (const [period, cost, tokens] of [
    ["7 days", "$1.75", "84K"],
    ["30 days", "$7.50", "360K"],
  ] as const) {
    await spend.getByRole("button", { name: period }).click();
    // Each stands in the totals and in the row of the only model.
    for (const text of [cost, tokens]) {
      await vi.waitFor(() =>
        expect(spend.getByText(text, { exact: true }).elements()).toHaveLength(2),
      );
    }
  }
  await expect.element(spend.getByText("gpt-5.4")).toBeVisible();

  // The choice of environments and providers is a computer's.
  expect(dialog.getByRole("navigation", { name: "Usage breadcrumb" }).query()).toBeNull();
  expect(dialog.getByRole("combobox").query()).toBeNull();
  // Nothing reaches past the side of the phone.
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  for (const button of spend.element().querySelectorAll("button")) {
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
  }
});

it("says on a phone what the numbers leave out", async () => {
  const { app, dialog } = await openUsage(390, (input) => {
    const { buckets, sources, ...rest } = summary(input);
    return Effect.succeed({
      ...rest,
      buckets: buckets.map((bucket) => ({ ...bucket, records: 2, unpricedRecords: 1 })),
      sources: sources.map((source) => ({ ...source, status: "partial", malformedRecords: 3 })),
    });
  });
  await using _app = app;
  const spend = dialog.getByRole("region", { name: "Tokens and cost" });
  await expect.element(spend.getByText(/excludes 50\.0% unpriced records/)).toBeVisible();
  await expect.element(spend.getByText(/^3 malformed .* may be incomplete/)).toBeVisible();
});

it("shows a phone the reason instead of zeros when usage cannot be read", async () => {
  const { app, dialog } = await openUsage(390, () =>
    Effect.fail(new UsageReadError({ reason: "scanFailed", detail: "No access" })),
  );
  await using _app = app;
  const spend = dialog.getByRole("region", { name: "Tokens and cost" });
  await expect.element(spend.getByText(/could not report usage/)).toBeVisible();
  expect(spend.getByRole("button", { name: "7 days" }).query()).toBeNull();
  expect(spend.element().textContent).not.toContain("$");
});

it("shows everything once a window with a choice of environments is as narrow as a phone", async () => {
  const { app, dialog } = await openUsage(1280);
  await using _app = app;
  const filters = dialog.getByRole("navigation", { name: "Usage breadcrumb" });
  await userEvent.click(filters.getByRole("button", { name: /environments/ }));
  await userEvent.click(page.getByRole("menuitemcheckbox", { name: /^Render scenarios/ }));
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog.getByText(/^Select an environment/)).toBeVisible();

  await page.viewport(390, 844);
  await expect.element(dialog.getByText(/70%/).first()).toBeVisible();
  const spend = dialog.getByRole("region", { name: "Tokens and cost" });
  await expect.element(spend.getByText("gpt-5.4")).toBeVisible();
});

it("leaves the page of a computer as T3 Code has it", async () => {
  const { app, dialog } = await openUsage(1280);
  await using _app = app;
  await expect.element(dialog.getByRole("navigation", { name: "Usage breadcrumb" })).toBeVisible();
  await expect.element(dialog.getByRole("group", { name: "Usage metric" })).toBeVisible();
  expect(dialog.getByRole("region", { name: "Tokens and cost" }).query()).toBeNull();
});
