import type { LegendListRef } from "@legendapp/list/react";
import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { createRef, type ComponentProps } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { MessagesTimeline } from "~/components/chat/MessagesTimeline";
import { render } from "../../test/render";
import { StepsLabel } from "./StepsLabel";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

const AT = "2026-03-17T10:24:00.000Z";
const runId = RunId.make("run-1");

const message = (id: string, role: "user" | "assistant", text: string): Entry => ({
  id,
  kind: "message",
  createdAt: AT,
  message: {
    id: MessageId.make(id),
    role,
    text,
    runId,
    createdAt: AT,
    updatedAt: AT,
    streaming: false,
  },
});
const step = (id: string, label: string): Entry => ({
  id,
  kind: "work",
  createdAt: AT,
  entry: { id, createdAt: AT, runId, label, tone: "tool", itemType: "dynamic_tool" },
});

const timelineProps = (timelineEntries: Entry[]): TimelineProps => ({
  timelineEntries,
  isWorking: false,
  listRef: createRef<LegendListRef | null>(),
  latestRun: null,
  turnDiffSummaries: [],
  runs: [],
  routeThreadKey: "environment-local:thread-conversation",
  onOpenThread: () => {},
  onForkFromRun: async () => {},
  supportsConversationRollback: false,
  onRevertToTurnCount: () => {},
  isRevertingCheckpoint: false,
  onImageExpand: () => {},
  activeThreadEnvironmentId: EnvironmentId.make("environment-local"),
  markdownCwd: undefined,
  resolvedTheme: "light",
  timestampFormat: "locale",
  workspaceRoot: undefined,
  anchorMessageId: null,
  onAnchorReady: () => {},
  onAnchorSizeChanged: () => {},
  contentInsetEndAdjustment: 0,
  emptyPlaceholderInset: 0,
  liveFollowEnabled: true,
  onIsAtEndChange: () => {},
});

it.each([
  [1, "Postup · 1 krok"],
  [2, "Postup · 2 kroky"],
  [5, "Postup · 5 kroků"],
])("counts %i steps in Czech", async (steps, words) => {
  await using screen = await render(<StepsLabel steps={steps} stopped={null} />, { locale: "cs" });
  await expect.poll(() => screen.container.textContent).toBe(words);
});

it("names who answers once per reply and folds its steps under one row", async () => {
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
  await using screen = await render(
    <MessagesTimeline
      {...timelineProps([
        message("question", "user", "What changed in the offer?"),
        step("read", "Read the offer"),
        message("note", "assistant", "I am comparing both versions."),
        step("compare", "Compared the totals"),
        message("answer", "assistant", "Delivery was counted twice."),
      ])}
    />,
    { container },
  );
  const steps = page.getByRole("button", { name: "Steps · 3 steps" });
  await expect.element(steps).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText("Delivery was counted twice.")).toBeVisible();
  await expect.element(page.getByText("I am comparing both versions.")).not.toBeInTheDocument();

  await steps.click();
  await expect.element(page.getByText("I am comparing both versions.")).toBeVisible();
  expect(screen.container.querySelectorAll("[data-lazurio-mark]")).toHaveLength(1);
});
