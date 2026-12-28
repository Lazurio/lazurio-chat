// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import { ApprovalsError } from "@t3tools/contracts/lazurioApprovals";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { startWorkspaceFocus } from "~/lib/workspaceFocus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { fakeApprovals, JAN } from "../../test/fakeApprovals";
import type { FakeDriver } from "../../test/fakeEnvironment";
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

let github: ReturnType<typeof fakeApprovals>;
const start = async () => {
  await using stack = new AsyncDisposableStack();
  // What one test read and decided is not there for the next.
  stack.defer(() => appAtomRegistry.reset());
  await page.viewport(1440, 900);
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  github = stack.use(fakeApprovals());
  return stack.move();
};

/** Moves the clock on. The app remembers when it last read an item, also from one test to the next. */
let later = 0;
const now = Date.now.bind(Date);
const wait = (ms: number) => {
  later += ms;
  vi.spyOn(Date, "now").mockImplementation(() => now() + later);
};
/** Longer than GitHub's search needs to notice a write. */
const SEARCH_CAUGHT_UP = 3 * 60_000;

const ME = { login: "me", name: "Me", avatarUrl: null };
const REQUEST = "/approvals?item=request/acme/web/38";
const REVIEW = "/approvals?item=review/acme/web/42";
const WORK_CHANGED =
  "This work has changed on GitHub meanwhile. Nothing was written. Check it and decide again.";
const MAYBE_WRITTEN =
  "The answer did not come, so it may already be on GitHub. Check it there before you try again.";
const REQUEST_CHANGED =
  "This request may have changed on GitHub meanwhile. Nothing was written. Check it and decide again.";
const button = (name: string) => page.getByRole("button", { name, exact: true });

// Loading the whole app takes most of a test's time on a busy computer, so no test pays for it.
{
  await using _github = await start();
  await using _screen = await openApp(REVIEW);
  await vi.waitFor(() => expect(button("Approve").query()).not.toBeNull(), { timeout: 60_000 });
}

const click = (name: string) => userEvent.click(button(name));
const type = (name: string, text: string) =>
  userEvent.fill(page.getByRole("textbox", { name, exact: true }), text);
const says = (text: string | RegExp) =>
  expect.element(detail().getByRole("status").getByText(text)).toBeVisible();
const refused = (text: string | RegExp) =>
  expect.element(page.getByRole("alert").getByText(text)).toBeVisible();
const see = (text: string | RegExp) => expect.element(page.getByText(text).first()).toBeVisible();
const row = (name: RegExp) => page.getByRole("link", { name });
const detail = () => page.getByRole("region", { name: /Doprava v nabídce|Počítat pouze/ });
const rows = () =>
  [...document.querySelectorAll("[data-approval-row]")].map((element) =>
    element.getAttribute("data-approval-row")!,
  );
const entry = (name: string) => expect.element(button(name)).toBeInTheDocument();

describe("the list", () => {
  it("shows everything that waits in one list, newest first, filters it and searches it", async () => {
    await using _github = await start();
    await using screen = await openApp("/approvals");
    await expect.element(row(/Doprava v nabídce.*Request · Petra Malá · today/)).toBeVisible();
    expect(rows()).toEqual([
      "request/acme/web/38",
      "review/acme/web/42",
      "request/acme/web/35",
      "review/acme/web/40",
    ]);
    // Numbers belong to the details.
    expect(document.body.textContent).not.toContain("#38");

    await click("To check");
    await vi.waitFor(() => expect(rows()).toEqual(["review/acme/web/42", "review/acme/web/40"]));
    expect(screen.router.state.location.search).toEqual({ filter: "reviews" });

    await userEvent.fill(page.getByRole("searchbox"), "horak");
    await vi.waitFor(() => expect(rows()).toEqual(["review/acme/web/40"]));
    await userEvent.fill(page.getByRole("searchbox"), "nobody");
    await see("No match. Try another title or name.");
  });

  it("keeps the open item and the filter in the address, so Back and a reload find them", async () => {
    await using _github = await start();
    await using screen = await openApp("/approvals?filter=requests");
    await userEvent.click(row(/Doprava v nabídce/));
    await expect.element(detail()).toBeVisible();
    expect(screen.router.state.location.search).toEqual({
      filter: "requests",
      item: "request/acme/web/38",
    });
    screen.router.history.back();
    await vi.waitFor(() => expect(detail().query()).toBeNull());
    screen.router.history.forward();
    await expect.element(detail()).toBeVisible();
    // An item the new filter leaves out does not stay open.
    await click("To check");
    await vi.waitFor(() => expect(detail().query()).toBeNull());
  });

  it.each(["/approvals?item=nonsense&filter=nonsense", "/approvals?item=request/acme/web/999"])(
    "shows the list for %s",
    async (address) => {
      await using _github = await start();
      await using _screen = await openApp(address);
      await expect.element(row(/Doprava v nabídce/)).toBeVisible();
      expect(detail().query()).toBeNull();
      await expect.element(button("All")).toHaveAttribute("aria-pressed", "true");
    },
  );

  it("moves through the list with the arrows and opens with Enter", async () => {
    await using _github = await start();
    await using screen = await openApp("/approvals");
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    (page.getByRole("searchbox").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(row(/Počítat pouze/)).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.element(detail()).toBeVisible();
    expect(screen.router.state.location.search).toMatchObject({ item: "request/acme/web/38" });
    await expect.element(row(/Doprava v nabídce/)).toHaveFocus();
  });

  it("shows either the list or the detail where there is no room for both", async () => {
    await using _github = await start();
    await page.viewport(390, 844);
    await using _screen = await openApp("/approvals");
    const item = row(/Doprava v nabídce/);
    await userEvent.click(item);
    await expect.element(detail()).toBeVisible();
    await expect.element(detail()).toHaveFocus();
    expect(document.querySelector("[data-approval-row]")!.checkVisibility()).toBe(false);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await click("Back to the list");
    await expect.element(item).toBeVisible();
    await expect.element(item).toHaveFocus();
  });

  it("says that nothing waits only when GitHub returned everything", async () => {
    await using _github = await start();
    const nothing = { items: [], hasMore: false, url: "https://github.com/search?q=none" };
    github.list = { ...github.list, issues: nothing, pullRequests: nothing };
    await using _screen = await openApp("/approvals");
    await see("You are all done");
  });

  it("does not say that nothing waits after a read that failed", async () => {
    await using _github = await start();
    const nothing = { items: [], hasMore: false, url: "https://github.com/search?q=none" };
    github.list = { ...github.list, issues: nothing, pullRequests: nothing };
    await using _screen = await openApp("/approvals");
    await see("You are all done");
    github.listFailure = new ApprovalsError({ reason: "failed" });
    await click("Refresh approvals");
    await refused(/Showing what loaded last\./);
    expect(page.getByText(/You are all done|Nothing is waiting/).query()).toBeNull();
  });

  it("keeps what one account wrote and decided from the next one", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await click("Approve");
    await expect.element(row(/Počítat pouze.*Approved/)).toBeVisible();
    await userEvent.click(row(/Doprava v nabídce/));
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    const { account } = github.list;
    github.list = { ...github.list, account: { id: "2", login: "me-too" } };
    await click("Refresh approvals");
    await vi.waitFor(() => expect(page.getByText("Approved").query()).toBeNull());
    expect(page.getByRole("textbox", { name: "Reason" }).query()).toBeNull();
    // The first one finds both again.
    github.list = { ...github.list, account };
    await click("Refresh approvals");
    await expect
      .element(page.getByRole("textbox", { name: "Reason" }))
      .toHaveValue("Chybí číslo zakázky.");
    await expect.element(row(/Počítat pouze.*Approved/)).toBeVisible();
  });

  it("keeps a message one account could not send while another decides about the same", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    github.refuse = { write: "message", says: "Comments are locked" };
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    await click("Return to author");
    await see("Petra Malá already has it, but the message could not be added.");
    const { account } = github.list;
    github.list = { ...github.list, account: { id: "2", login: "me-too" } };
    github.request = { ...github.request, assignees: [{ ...ME, login: "me-too" }] };
    await click("Refresh approvals");
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Jan Horák has it now");
    github.list = { ...github.list, account };
    await click("Refresh approvals");
    await expect.element(row(/Doprava v nabídce.*Message not added/)).toBeVisible();
    await says("Chybí číslo zakázky.");
  });

  it("says when GitHub has more, and does not call a cut-short list empty", async () => {
    await using _github = await start();
    const more = { items: [], hasMore: true, url: "https://github.com/search?q=more" };
    github.list = { ...github.list, issues: { ...more, hasMore: false }, pullRequests: more };
    await using _screen = await openApp("/approvals");
    await see("More work to check is waiting on GitHub than this list shows.");
    await expect
      .element(page.getByRole("link", { name: "Show all on GitHub" }))
      .toHaveAttribute("href", more.url);
    expect(page.getByText("You are all done").query()).toBeNull();
    await click("Requests");
    await see("Nothing is waiting in this selection.");
    expect(page.getByText("You are all done").query()).toBeNull();
  });

  it("leads a signed-out server to its sign-in settings and shows no count", async () => {
    await using _github = await start();
    github.listFailure = new ApprovalsError({ reason: "signed-out" });
    await using screen = await openApp("/approvals");
    await expect
      .element(page.getByRole("alert").getByText(/has no GitHub account to read with/))
      .toBeVisible();
    await expect.element(page.getByRole("link", { name: "Open settings" })).toBeVisible();
    await screen.router.navigate({ to: "/" });
    await entry("Approvals");
  });

  it("keeps the last list under an error that came after it", async () => {
    await using _github = await start();
    await using screen = await openApp("/approvals");
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    github.listFailure = new ApprovalsError({ reason: "failed" });
    await click("Refresh approvals");
    await refused("GitHub did not answer as expected. Try again. Showing what loaded last.");
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    // An old count would be a guess.
    await screen.router.navigate({ to: "/" });
    await entry("Approvals");
  });

  it.each([1440, 390])("fits long titles and names at %ipx", async (width) => {
    await using _github = await start();
    await page.viewport(width, 844);
    const long = "An unusually long title that keeps going well past the edge of any phone ".repeat(
      3,
    );
    const [first] = github.list.issues.items;
    const items = [{ ...first!, title: long, repository: `${"o".repeat(39)}/${"r".repeat(80)}` }];
    github.list = { ...github.list, issues: { ...github.list.issues, items } };
    await using _screen = await openApp("/approvals");
    const link = row(/An unusually long title/);
    await expect.element(link).toBeVisible();
    expect(link.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
    await userEvent.click(link);
    await see(/A request for you/);
    await click("Details");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});

describe("the count at the entry", () => {
  it("comes from the reading the page uses, and falls with a decision", async () => {
    await using _github = await start();
    await using screen = await openApp("/");
    await entry("Approvals, 4 waiting");
    await click("Approvals, 4 waiting");
    await userEvent.click(row(/Počítat pouze/));
    await click("Approve");
    await click("Approve");
    // The search still returns it. The row stays with what became of it until the person leaves.
    await expect.element(row(/Počítat pouze.*Approved/)).toBeVisible();
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 3 waiting");
    await click("Approvals, 3 waiting");
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    expect(rows()).not.toContain("review/acme/web/42");
    expect(github.listReads).toBe(1);
  });

  it("does not claim to be whole when GitHub has more", async () => {
    await using _github = await start();
    github.list = { ...github.list, issues: { ...github.list.issues, hasMore: true } };
    await using _screen = await openApp("/");
    await entry("Approvals, 4+ waiting");
  });
});

describe("the entries of T3 Code it stands in for", () => {
  it.each([
    ["hidden until the person chooses", null, false],
    ["kept when the person chose to show them", "[]", true],
  ])("are %s", async (_when, stored, shown) => {
    await using _github = await start();
    const KEY = "t3code.hiddenNavigationEntries";
    if (stored === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, stored);
    await using _screen = await openApp("/");
    await entry("Approvals, 4 waiting");
    expect(button("Pull requests").query() !== null).toBe(shown);
    localStorage.removeItem(KEY);
  });
});

describe("on a phone with the Lazurio panel", () => {
  it("is a tile with the count under More, which the drawer does not repeat", async () => {
    await using _github = await start();
    await page.viewport(390, 844);
    fakeShell.resetShell();
    shell.load = async () => ({ subscribePanel: fakeShell.subscribePanel });
    await using screen = await openApp("/");
    await click("More");
    const tile = button("Approvals, 4 waiting");
    await expect.element(tile).toBeVisible();
    const tools = document.querySelector("lazurio-tools")!.getBoundingClientRect();
    const box = tile.element().getBoundingClientRect();
    expect(box.left).toBe(tools.left);
    expect(box.bottom).toBeLessThanOrEqual(tools.top);
    await userEvent.click(tile);
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    expect(screen.router.state.location.pathname).toBe("/approvals");
    expect(github.listReads).toBe(1);
  });
});

describe("finished work", () => {
  it("is approved as the version on screen, after saying what cannot be undone", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await see("The automatic checks passed.");
    const visible = detail().element() as HTMLElement;
    expect(visible.innerText).not.toMatch(/#42|issue|pull request|review|merge|acme/i);
    await click("Approve");
    await see("Approve this version?");
    await see(/It cannot be taken back from here/);
    await see(/This does not merge the work yet\./);
    expect(github.writes).toEqual([]);
    await click("Approve");
    const result = detail().getByRole("status").getByText("It is waiting to be merged.");
    await expect.element(result).toBeVisible();
    expect(github.writes).toEqual(["approve: sha-1"]);
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toContain("It is waiting to be merged."),
    );
    expect(button("Approve").query()).toBeNull();
  });

  it("says that an approval may merge it when auto-merge is on", async () => {
    await using _github = await start();
    github.detail = { ...github.detail, autoMergeEnabled: true };
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await see(/Auto-merge is on, so the work may be merged right away\./);
    expect(page.getByText(/This does not merge the work yet/).query()).toBeNull();
  });

  it("says it again when auto-merge was turned on while the form was open", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await see(/This does not merge the work yet\./);
    github.detail = { ...github.detail, autoMergeEnabled: true };
    await click("Approve");
    await refused(WORK_CHANGED);
    await see(/Auto-merge is on, so the work may be merged right away\./);
    expect(github.writes).toEqual([]);
    await click("Approve");
    await says("Auto-merge is on, so the work may be merged right away.");
    expect(github.writes).toEqual(["approve: sha-1"]);
  });

  it("is not decided once its author took it back, and leaves the note to copy", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Send back for changes");
    await type("Note", "Opravte součet.");
    github.detail = { ...github.detail, isDraft: true };
    await click("Send back for changes");
    await refused(WORK_CHANGED);
    await see("The author has taken this work back to finish it.");
    await see("Opravte součet.");
    for (const name of ["Approve", "Send back for changes", "Hand over"])
      expect(button(name).query()).toBeNull();
    expect(github.writes).toEqual([]);
  });

  it("asks to look at GitHub before a note is sent again when its answer got lost", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Send back for changes");
    await type("Note", "Opravte součet.");
    github.lose = { write: "request-changes", when: "after" };
    await click("Send back for changes");
    await refused(MAYBE_WRITTEN);
    await expect
      .element(page.getByRole("textbox", { name: "Note" }))
      .toHaveValue("Opravte součet.");
    expect(github.writes).toEqual(["request-changes: sha-1 Opravte součet."]);
  });

  it("is sent once although the person leaves the page and returns meanwhile", async () => {
    await using _github = await start();
    await using screen = await openApp(REVIEW);
    await click("Send back for changes");
    await type("Note", "Opravte součet.");
    github.answersAfterMs = 1_500;
    await click("Send back for changes");
    await vi.waitFor(() => expect(github.writes).toHaveLength(1));
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
    screen.router.history.back();
    await expect.element(page.getByRole("textbox", { name: "Note" })).toBeDisabled();
    await expect.element(button("Send back for changes")).toBeDisabled();
    await says("Sent back for changes");
    expect(github.writes).toEqual(["request-changes: sha-1 Opravte součet."]);
  });

  it("says before and after that an approval without write access does not count", async () => {
    await using _github = await start();
    const { viewerPermissions } = github.detail;
    github.detail = {
      ...github.detail,
      autoMergeEnabled: true,
      viewerPermissions: { ...viewerPermissions!, approvalAdvisory: true },
    };
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await see(/doesn't count toward required/);
    await click("Approve");
    const result = detail().getByRole("status");
    await expect.element(result.getByText(/doesn't count toward required/)).toBeVisible();
    expect(page.getByText(/waiting to be merged|Auto-merge/).query()).toBeNull();
  });

  it("goes back for changes with a note, which survives a refusal and another item", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Send back for changes");
    await expect.element(page.getByRole("textbox", { name: "Note" })).toHaveFocus();
    await expect.element(button("Send back for changes")).toBeDisabled();
    await see(
      "Everyone who can see acme/web will see the text. It cannot be taken back from here.",
    );
    await type("Note", "Opravte součet.");
    github.refuse = { write: "request-changes", says: "GitHub returned an error: Not accessible" };
    await click("Send back for changes");
    await refused("GitHub refused it: Not accessible");
    await userEvent.click(row(/Doprava v nabídce/));
    await see(/A request for you/);
    await userEvent.click(row(/Počítat pouze/));
    await expect
      .element(page.getByRole("textbox", { name: "Note" }))
      .toHaveValue("Opravte součet.");
    await click("Send back for changes");
    await says("Opravte součet.");
    expect(github.writes).toEqual(["request-changes: sha-1 Opravte součet."]);
  });

  it("asks to decide again when a new version came meanwhile", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await see(/jen jedna cesta/);
    github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
    await click("Approve");
    await click("Approve");
    await see("There is a new version meanwhile. Load it and decide again.");
    // The one on screen stays the one that was read.
    await see(/jen jedna cesta/);
    expect(button("Approve").query()).toBeNull();
    expect(github.writes).toEqual([]);
    github.detail = { ...github.detail, headSha: "sha-3", body: "Třetí verze." };
    await click("Load the new version");
    // What GitHub has now, not what the server remembered from the refusal.
    await see("Třetí verze.");
    await click("Approve");
    await see("Approve this version?");
    await click("Approve");
    await see("It is waiting to be merged.");
    expect(github.writes).toEqual(["approve: sha-3"]);
  });

  it.each([
    ["Approve", null, "approve: sha-2"],
    ["Send back for changes", "Opravte součet.", "request-changes: sha-2 Opravte součet."],
  ])(
    "does not turn a form left open into a decision on a newer version: %s",
    async (name, note, write) => {
      await using _github = await start();
      await using _screen = await openApp(REVIEW);
      await click(name);
      if (note !== null) await type("Note", note);
      await userEvent.click(row(/Doprava v nabídce/));
      await see(/A request for you/);
      github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
      github.forgetDetails();
      wait(60_000);
      await userEvent.click(row(/Počítat pouze/));
      await see("There is a new version meanwhile. Load it and decide again.");
      // The next time the new version is the first one to show, with the form still open.
      await userEvent.click(row(/Doprava v nabídce/));
      await see(/A request for you/);
      await userEvent.click(row(/Počítat pouze/));
      await see("There is a new version meanwhile. Load it and decide again.");
      expect(button(name).query()).toBeNull();
      await click("Load the new version");
      await see("Druhá verze.");
      if (note === null) await click(name);
      else await expect.element(page.getByRole("textbox", { name: "Note" })).toHaveValue(note);
      await click(name);
      await vi.waitFor(() => expect(github.writes).toEqual([write]));
    },
  );

  it.each([
    ["Approve", null, "approve: "],
    ["Send back for changes", "Opravte součet.", "request-changes: "],
  ])("does not keep a decision for a version that came after it: %s", async (name, note, write) => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click(name);
    if (note !== null) await type("Note", note);
    await click(name);
    const result = detail().getByRole("status");
    await expect.element(result).toBeVisible();
    github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
    github.forgetDetails();
    await userEvent.click(row(/Doprava v nabídce/));
    await see(/A request for you/);
    wait(60_000);
    await userEvent.click(row(/Počítat pouze/));
    await see("There is a new version meanwhile. Load it and decide again.");
    await expect.element(result).toBeVisible();
    await click("Load the new version");
    await see("Druhá verze.");
    await click(name);
    if (note !== null) await type("Note", note);
    await click(name);
    await vi.waitFor(() =>
      expect(github.writes).toEqual([
        `${write}sha-1 ${note ?? ""}`.trim(),
        `${write}sha-2 ${note ?? ""}`.trim(),
      ]),
    );
    expect(page.getByText(/There is a new version meanwhile/).query()).toBeNull();
  });

  it("puts the focus on the result after a click, not into the page's header", async () => {
    await using stack = await start();
    await using screen = await openApp(REVIEW);
    stack.defer(startWorkspaceFocus(screen.router));
    github.answersAfterMs = 100;
    await click("Approve");
    await expect
      .element(page.getByRole("heading", { name: "Approve this version?" }))
      .toHaveFocus();
    await click("Approve");
    await says("It is waiting to be merged.");
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toContain("It is waiting to be merged."),
    );
  });

  it("is handed over by asking the colleague first, and can be taken back", async () => {
    await using _github = await start();
    await using screen = await openApp(REVIEW);
    await click("Hand over");
    await expect.element(button("Jan Horák jan")).toBeVisible();
    // Neither the person nor the author can take it.
    expect(page.getByRole("button", { name: /Petra Malá petra|^Me/ }).query()).toBeNull();
    await userEvent.fill(page.getByRole("searchbox", { name: "Search colleagues" }), "zzz");
    await see("There is nobody like that here.");
    await userEvent.fill(page.getByRole("searchbox", { name: "Search colleagues" }), "jan");
    await click("Jan Horák jan");
    await type("Message (optional)", "Mrkneš na to?");
    await click("Hand over");
    await says("Jan Horák has it now");
    expect(github.writes).toEqual(["ask: jan", "unask: me", "message: Mrkneš na to?"]);
    await click("Take back");
    await expect.element(button("Approve")).toBeVisible();
    expect(github.writes.slice(3)).toEqual(["ask: me", "unask: jan"]);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
  });

  it.each([
    [
      "it went to a colleague",
      ["jan"],
      "This check is no longer asked of you. Nothing was written.",
      ["ask: eva"],
    ],
    ["a colleague got it too", ["me", "jan"], WORK_CHANGED, ["ask: eva", "unask: me"]],
  ])("is not handed over from an old window when %s", async (_when, asked, text, writes) => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Eva Tichá eva");
    await type("Message (optional)", "Mrkneš na to?");
    github.asked = asked;
    await click("Hand over");
    await refused(text);
    await see("Also with jan");
    expect(github.writes).toEqual([]);
    // Now they know, so it is theirs to decide. The form is as they left it.
    await click("Hand over");
    await says("Eva Tichá has it now");
    expect(github.writes).toEqual([...writes, "message: Mrkneš na to?"]);
  });

  it("asks to look at GitHub before a message is sent again when its answer got lost", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Jan Horák jan");
    await type("Message (optional)", "Mrkneš na to?");
    github.lose = { write: "message", when: "after" };
    await click("Hand over");
    await says("Jan Horák has it now");
    await says(MAYBE_WRITTEN);
    await says("Mrkneš na to?");
    await click("Discard the message");
    expect(github.writes).toEqual(["ask: jan", "unask: me", "message: Mrkneš na to?"]);
  });

  it("is not taken back from a colleague who no longer has it", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Jan Horák has it now");
    github.asked = ["eva"];
    await click("Take back");
    await refused(WORK_CHANGED);
    expect(github.writes).toEqual(["ask: jan", "unask: me"]);
  });

  it("leaves a request for the person's team alone and says so", async () => {
    await using _github = await start();
    github.asked = [];
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await see("The request for a team stays, so it may stay in your list.");
    expect(github.writes).toEqual(["ask: jan"]);
  });

  it("offers only what the account may do", async () => {
    await using _github = await start();
    const { viewerPermissions } = github.detail;
    github.detail = {
      ...github.detail,
      viewerPermissions: { ...viewerPermissions!, verdicts: ["comment"], requestReviewers: false },
    };
    await using _screen = await openApp(REVIEW);
    await see("Your GitHub account may not decide about this work.");
    for (const name of ["Approve", "Send back for changes", "Hand over"])
      expect(button(name).query()).toBeNull();
  });

  it("is not decided with another account than the list was read with", async () => {
    await using _github = await start();
    github.detail = { ...github.detail, viewer: "somebody-else" };
    await using _screen = await openApp(REVIEW);
    await see(/signed in to GitHub with another account/);
    expect(button("Approve").query()).toBeNull();
  });

  it("keeps the technical facts under Details", async () => {
    await using _github = await start();
    await using screen = await openApp(REVIEW);
    await click("Comments");
    await see("Součet sedí.");
    await click("Details");
    for (const text of ["acme/web", "#42", "jedna-cesta"]) await see(text);
    await expect
      .element(page.getByRole("link", { name: "Open on GitHub" }))
      .toHaveAttribute("href", "https://github.com/acme/web/pull/42");
    await userEvent.click(page.getByText("Open everything about it"));
    await vi.waitFor(() => expect(screen.router.state.location.pathname).toBe("/pull-requests"));
  });
});

describe("a request", () => {
  it("shows its text and comments, and returns to its author with a reason", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await expect.element(page.getByText("dvakrát", { exact: true })).toBeVisible();
    await click("Comments · 1");
    await see("Instalace i předání jsou ve čtvrtek.");
    expect(button("Approve").query()).toBeNull();
    await click("Return to author");
    await expect.element(button("Return to author")).toBeDisabled();
    await type("Reason", "Chybí číslo zakázky.");
    await click("Return to author");
    await says("Petra Malá has it now");
    expect(github.writes).toEqual([
      "assign: petra",
      "unassign: me",
      "message: Chybí číslo zakázky.",
    ]);
    await click("Take back");
    await expect.element(button("Return to author")).toBeVisible();
    expect(github.writes.slice(3)).toEqual(["assign: me", "unassign: petra"]);
  });

  it("leaves it with a colleague who had it too when it is taken back", async () => {
    await using _github = await start();
    const jan = { login: "jan", name: "Jan Horák", avatarUrl: null };
    github.request = { ...github.request, assignees: [...github.request.assignees, jan] };
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Jan Horák has it now");
    await click("Take back");
    await expect.element(button("Hand over")).toBeVisible();
    expect(github.writes).toEqual(["unassign: me", "assign: me"]);
  });

  it("still counts as waiting when it could not be taken off the person", async () => {
    await using _github = await start();
    await using screen = await openApp(REQUEST);
    github.refuse = { write: "unassign", says: "Server error" };
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await see("Jan Horák already has it, but it could not be taken off you.");
    await screen.router.navigate({ to: "/" });
    await click("Approvals, 4 waiting");
    await userEvent.click(row(/Doprava v nabídce/));
    await click("Try the rest again");
    await vi.waitFor(() => expect(github.writes).toEqual(["assign: jan", "unassign: me"]));
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 3 waiting");
  });

  it("offers the decision again when a move cannot be finished any more", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    github.refuse = { write: "unassign", says: "Server error" };
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await see("Jan Horák already has it, but it could not be taken off you.");
    // The colleague gives it up meanwhile.
    const me = { login: "me", name: "Me", avatarUrl: null };
    github.request = { ...github.request, assignees: [me] };
    await click("Try the rest again");
    await refused(REQUEST_CHANGED);
    expect(button("Try the rest again").query()).toBeNull();
    expect(github.writes).toEqual(["assign: jan"]);
    // The form is as it was before the first attempt.
    await see("Jan Horák will take it over.");
    await click("Hand over");
    await says("Jan Horák has it now");
    expect(github.writes).toEqual(["assign: jan", "assign: jan", "unassign: me"]);
  });

  it("is not handed over from an old window when a colleague got it meanwhile", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Eva Tichá eva");
    // Another window gave it to Jan and could not take it off the person.
    github.request = { ...github.request, assignees: [ME, JAN] };
    await click("Hand over");
    await refused(REQUEST_CHANGED);
    await see("Also with Jan Horák");
    expect(github.writes).toEqual([]);
    await click("Hand over");
    await says("Eva Tichá has it now");
    expect(github.writes).toEqual(["assign: eva", "unassign: me"]);
  });

  it("finds out what was written when the answer got lost, and writes only the rest", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    github.lose = { write: "assign", when: "after" };
    await click("Return to author");
    await says("Petra Malá may have it now");
    await says("Chybí číslo zakázky.");
    await click("Try the rest again");
    await says("Petra Malá has it now");
    const writes = ["assign: petra", "unassign: me", "message: Chybí číslo zakázky."];
    expect(github.writes).toEqual(writes);
    // It was this move that gave it to her, so she does not keep it.
    await click("Take back");
    await expect.element(button("Return to author")).toBeVisible();
    expect(github.writes).toEqual([...writes, "assign: me", "unassign: petra"]);
  });

  it("gives the form back when the answer got lost before anything was written", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    github.lose = { write: "assign", when: "before" };
    await click("Return to author");
    await says("Petra Malá may have it now");
    await click("Try the rest again");
    await refused(REQUEST_CHANGED);
    await expect
      .element(page.getByRole("textbox", { name: "Reason" }))
      .toHaveValue("Chybí číslo zakázky.");
    expect(github.writes).toEqual([]);
    await click("Return to author");
    await says("Petra Malá has it now");
    expect(github.writes).toHaveLength(3);
  });

  it("gives the text back in the form when the item returns before the message was sent", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    github.refuse = { write: "message", says: "Comments are locked" };
    await click("Return to author");
    await see("Petra Malá already has it, but the message could not be added.");
    // She gave it back, so it waits for a new decision.
    github.request = { ...github.request, assignees: [ME] };
    wait(SEARCH_CAUGHT_UP);
    await click("Refresh approvals");
    await expect
      .element(page.getByRole("textbox", { name: "Reason" }))
      .toHaveValue("Chybí číslo zakázky.");
    await click("Return to author");
    await says("Petra Malá has it now");
    const moved = ["assign: petra", "unassign: me"];
    expect(github.writes).toEqual([...moved, ...moved, "message: Chybí číslo zakázky."]);
  });

  it("keeps the message of a hand-over that somebody else finished", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await type("Message (optional)", "Prosím o ověření.");
    github.refuse = { write: "unassign", says: "Server error" };
    await click("Hand over");
    await see("Jan Horák already has it, but it could not be taken off you.");
    const { issues } = github.list;
    const items = issues.items.filter(({ number }) => number !== 38);
    github.list = { ...github.list, issues: { ...issues, items } };
    github.request = { ...github.request, assignees: [JAN] };
    wait(SEARCH_CAUGHT_UP);
    await click("Refresh approvals");
    await expect.element(row(/Doprava v nabídce.*Message not added/)).toBeVisible();
    await says("Prosím o ověření.");
    await click("Add the message again");
    await says("Jan Horák has it now");
    expect(github.writes).toEqual(["assign: jan", "message: Prosím o ověření."]);
  });

  it("keeps what the person wrote through another page and when somebody else takes it", async () => {
    await using _github = await start();
    await using screen = await openApp(REQUEST);
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    github.refuse = { write: "assign", says: "Server error" };
    await click("Return to author");
    await refused(/Server error/);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
    screen.router.history.back();
    await expect
      .element(page.getByRole("textbox", { name: "Reason" }))
      .toHaveValue("Chybí číslo zakázky.");
    expect(page.getByText(/Server error/).query()).toBeNull();
    github.request = { ...github.request, assignees: [JAN] };
    await click("Return to author");
    await refused(REQUEST_CHANGED);
    await see("This request is closed or somebody else has it now.");
    // There is nobody to send it to, so it can only be read and copied.
    await see("Chybí číslo zakázky.");
    expect(page.getByRole("textbox", { name: "Reason" }).query()).toBeNull();
    expect(github.writes).toEqual([]);
  });

  it.each([
    ["Add the message again", ["message: Chybí číslo zakázky."]],
    ["Discard the message", []],
  ])("stays in the list until its message is dealt with: %s", async (name, written) => {
    await using _github = await start();
    await using screen = await openApp(REQUEST);
    github.refuse = { write: "message", says: "Comments are locked" };
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    await click("Return to author");
    await see("Petra Malá already has it, but the message could not be added.");
    await screen.router.navigate({ to: "/" });
    await click("Approvals, 3 waiting");
    await userEvent.click(row(/Doprava v nabídce.*Message not added/));
    await says("Chybí číslo zakázky.");
    await click(name);
    await expect.element(row(/Doprava v nabídce.*Petra Malá has it now/)).toBeVisible();
    expect(button(name).query()).toBeNull();
    expect(github.writes.slice(2)).toEqual(written);
    await screen.router.navigate({ to: "/" });
    await click("Approvals, 3 waiting");
    await expect.element(row(/Počítat pouze/)).toBeVisible();
    expect(rows()).not.toContain("request/acme/web/38");
  });

  it("says who will get it wherever the search is, and Enter there sends nothing", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    const search = page.getByRole("searchbox", { name: "Search colleagues" });
    await userEvent.fill(search, "eva");
    await expect.element(button("Eva Tichá eva")).toHaveAttribute("aria-pressed", "false");
    await see("Jan Horák will take it over.");
    await userEvent.fill(search, "zzz");
    await see("There is nobody like that here.");
    await see("Jan Horák will take it over.");
    await userEvent.click(search);
    await userEvent.keyboard("{Enter}");
    await expect.element(button("Hand over")).toBeEnabled();
    expect(github.writes).toEqual([]);
    await userEvent.fill(search, "eva");
    await click("Eva Tichá eva");
    await expect.element(button("Eva Tichá eva")).toHaveAttribute("aria-pressed", "true");
    await see("Eva Tichá will take it over.");
    expect(page.getByText("Jan Horák will take it over.").query()).toBeNull();
  });

  it("says what did not get through and repeats only that", async () => {
    await using _github = await start();
    github.refuse = { write: "message", says: "Comments are locked" };
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await type("Message (optional)", "Prosím o ověření.");
    await click("Hand over");
    await see("Jan Horák already has it, but the message could not be added.");
    await see(/Comments are locked/);
    // The colleague gives it back meanwhile, which repeating the message must not undo.
    const me = { login: "me", name: "Me", avatarUrl: null };
    github.request = { ...github.request, assignees: [...github.request.assignees, me] };
    await click("Add the message again");
    await vi.waitFor(() => expect(button("Add the message again").query()).toBeNull());
    expect(github.writes).toEqual(["assign: jan", "unassign: me", "message: Prosím o ověření."]);
  });

  it("keeps the text and the person when GitHub refuses", async () => {
    await using _github = await start();
    github.refuse = { write: "assign", says: "Must have triage access" };
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await type("Message (optional)", "Prosím o ověření.");
    await click("Hand over");
    await refused("Your GitHub account may not do this. GitHub says: Must have triage access");
    await expect
      .element(page.getByRole("textbox", { name: "Message (optional)" }))
      .toHaveValue("Prosím o ověření.");
    await expect.element(button("Jan Horák jan")).toHaveAttribute("aria-pressed", "true");
    expect(github.writes).toEqual([]);
  });

  it.each([
    [
      "somebody else has it",
      { assignees: [] },
      "This request is closed or somebody else has it now.",
    ],
    [
      "the account has no right to it",
      { canReassign: false, canReturnToAuthor: false },
      "Your GitHub account may not hand this request over. You can answer it on GitHub.",
    ],
  ])("offers no decision when %s", async (_when, change, text) => {
    await using _github = await start();
    github.request = { ...github.request, ...change };
    await using _screen = await openApp(REQUEST);
    await see(text);
    expect(button("Hand over").query()).toBeNull();
    expect(button("Return to author").query()).toBeNull();
  });
});
