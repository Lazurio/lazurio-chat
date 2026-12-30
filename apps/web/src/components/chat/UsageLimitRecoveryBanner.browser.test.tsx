import { RunId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useUsageLimitRecoveryBannerItem } from "./UsageLimitRecoveryBanner";

function Banner({ canSnooze }: { canSnooze: boolean }) {
  const item = useUsageLimitRecoveryBannerItem({
    runId: RunId.make("run"),
    errorCode: null,
    resetAt: "2126-03-17T20:00:00.000Z",
    isRetry: false,
    stoppedAt: "2026-03-17T19:00:00.000Z",
    settled: false,
    requestPending: false,
    recovery: null,
    snoozedUntil: null,
    canSnooze,
    timestampFormat: "24-hour",
    onChange: async () => {},
  });
  return item?.actions;
}

it.each([true, false])("offers Snooze only where it can work: %s", async (canSnooze) => {
  await using screen = await render(<Banner canSnooze={canSnooze} />);
  await expect.element(screen.getByRole("button", { name: "Resume at reset" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Snooze until reset" }).elements()).toHaveLength(
    canSnooze ? 1 : 0,
  );
});
