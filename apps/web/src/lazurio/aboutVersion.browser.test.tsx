import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";

it("shows the T3 Code version beside the release and copies only the release", async () => {
  // What a release build sets. The modules read it when they load.
  vi.stubEnv("APP_VERSION", "1.0.0");
  vi.stubEnv("T3_CODE_VERSION", "0.1.18");
  const { AboutVersionTitle } = await import("~/components/settings/AboutVersionTitle");
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await using _screen = await render(<AboutVersionTitle />);
  await expect.element(page.getByText("T3 Code 0.1.18", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Copy version 1.0.0", exact: true }).click();
  await vi.waitFor(() => expect(copy.mock.calls).toEqual([["1.0.0"]]));
});
