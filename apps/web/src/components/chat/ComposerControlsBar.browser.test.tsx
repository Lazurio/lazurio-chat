import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";

import "../../index.css";
import { render } from "../../../test/render";
import { ComposerProviderUnavailableControl } from "./ComposerControlsBar";

it("narrows the provider setup action instead of covering its neighbor", async () => {
  const onOpenProviderSetup = vi.fn();
  const codex = ProviderInstanceId.make("codex");
  await using screen = await render(
    <div className="flex w-40 items-center">
      <button type="button" className="size-8 shrink-0">
        Attach
      </button>
      <div className="flex min-w-0 flex-1 justify-end">
        <ComposerProviderUnavailableControl
          providerInstanceId={codex}
          onOpenProviderSetup={onOpenProviderSetup}
        />
      </div>
    </div>,
    { router: false }, // no routes involved
  );
  const attach = screen.getByRole("button", { name: "Attach" });
  const setup = screen.getByRole("button", { name: "Open provider settings" });
  await expect.element(setup).toBeVisible();
  expect(setup.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
    attach.element().getBoundingClientRect().right,
  );
  await setup.click();
  expect(onOpenProviderSetup).toHaveBeenCalledWith(codex);
});
