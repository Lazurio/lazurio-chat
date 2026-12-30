// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
// The route loads it lazily; importing it here keeps its first transform out of the timeout.
import "~/routes/_chat.settings.about";

import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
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

const dialog = page.getByRole("dialog", { name: "Settings" });
const row = (name: string) => dialog.getByRole("heading", { name, exact: true });
const search = dialog.getByRole("combobox", { name: "Search settings" });
const found = (name: RegExp) => dialog.getByRole("option", { name });

/** About in the whole app, in a Lazurio Environment or outside it. */
async function openAbout(panel: boolean) {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  await page.viewport(1440, 900);
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  stack.use(fakeApprovals());
  stack.use(installFakeEnvironment([threadWithHistory("thread-one", 1)]));
  fakeShell.resetShell();
  fakeShell.defineScreen();
  shell.load = panel
    ? async () => ({ subscribePanel: fakeShell.subscribePanel })
    : () => Promise.reject(new Error("No shell"));
  stack.use(await openApp("/settings/about"));
  await expect.element(row("Open source licenses")).toBeVisible();
  return stack.move();
}

it("leaves T3's phone app, Welcome page and privacy policy out in a Lazurio Environment", async () => {
  await using _app = await openAbout(true);
  await expect.element(dialog.getByRole("button", { name: "Vault", exact: true })).toBeVisible();
  await expect.element(row("Mobile app")).not.toBeInTheDocument();
  await expect.element(row("Welcome page")).not.toBeInTheDocument();
  await expect.element(row("Privacy policy")).not.toBeInTheDocument();
  await search.fill("onboarding");
  await expect.element(found(/^Getting started/)).toBeVisible();
  await expect.element(found(/^Welcome page/)).not.toBeInTheDocument();
  await search.fill("phone");
  await expect.element(found(/^Phone and computer/)).toBeVisible();
  await expect.element(found(/^Mobile app/)).not.toBeInTheDocument();
  await search.fill("legal");
  await expect.element(found(/^Open source licenses/)).toBeVisible();
  await expect.element(found(/^Privacy policy/)).not.toBeInTheDocument();
});

it("leaves them in place outside Lazurio", async () => {
  await using _app = await openAbout(false);
  await expect.element(row("Mobile app")).toBeVisible();
  await expect.element(row("Welcome page")).toBeVisible();
  await expect.element(row("Privacy policy")).toBeVisible();
  await search.fill("phone");
  await expect.element(found(/^Mobile app/)).toBeVisible();
});
