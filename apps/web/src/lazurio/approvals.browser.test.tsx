// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection, sign-in and the Platform script are fake, as in the other tests of the whole app.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ApprovalsError } from "@t3tools/contracts/lazurioApprovals";
import { sentBody } from "@t3tools/shared/lazurioApprovals";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { startWorkspaceFocus } from "~/lib/workspaceFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { EVA, fakeApprovals, JAN, PETRA } from "../../test/fakeApprovals";
import { ENVIRONMENT_ID, type FakeDriver, threadWithHistory } from "../../test/fakeEnvironment";
import * as fakeShell from "../../test/fakeShell";
import { openApp } from "../../test/openApp";
import { act } from "../../test/render";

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
const withoutShell = shell.load;
vi.mock("./shellScript", () => ({ loadShell: () => shell.load() }));

let github: ReturnType<typeof fakeApprovals>;
const start = async (...threads: NonNullable<Parameters<typeof fakeApprovals>[0]>) => {
  await using stack = new AsyncDisposableStack();
  // What one test read and decided is not there for the next.
  stack.defer(() => appAtomRegistry.reset());
  // The panel of Lazurio has its own entry, so a test that turns it on keeps it to itself.
  stack.defer(() => void (shell.load = withoutShell));
  await page.viewport(1440, 900);
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  github = stack.use(fakeApprovals(threads));
  return stack.move();
};

/** Moves the clock on. The app remembers when it last read an item, also from one test to the next. */
let later = 0;
const now = Date.now.bind(Date);
const wait = (ms: number) => {
  later += ms;
  vi.spyOn(Date, "now").mockImplementation(() => now() + later);
};

const ME = { login: "me", name: "Me", avatarUrl: null };
const REQUEST = "/approvals?item=request/acme/web/38";
const REVIEW = "/approvals?item=review/acme/web/42";
const WORK_CHANGED = "This work has changed on GitHub meanwhile. Check it and decide again.";
const REQUEST_CHANGED =
  "This request may have changed on GitHub meanwhile. Check it and decide again.";
const NO_ANSWER =
  "The answer did not come, so it is not known what was written. Trying again is safe.";
const NOT_ASKED = "GitHub no longer asks you for this check. You can still decide about it.";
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
const message = () => page.getByRole("textbox", { name: "Message (optional)" });
/** The open item is about to go to Jan. Only sending it is left. */
const prepareForJan = async () => {
  await click("Hand over");
  await click("Jan Horák jan");
  await type("Message (optional)", "Prosím o ověření.");
};
/** Who has the open item changes on GitHub, without the person. */
const nowWith = (...people: typeof github.request.assignees) => {
  github.request = { ...github.request, assignees: people };
  github.asked = people.map(({ login }) => login);
};
/** Tries to write, which fails, and lets the screen read the list and the item again after it. */
const fail = async (name: string, text: string | RegExp) => {
  const { listReads } = github;
  await click(name);
  await refused(text);
  await vi.waitFor(() => {
    expect(github.listReads).toBeGreaterThan(listReads);
    expect(github.itemReads).toBeGreaterThan(0);
  });
};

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
    const waiting = (count: number) =>
      expect
        .element(page.getByRole("heading", { name: `Waiting on you · ${count}` }))
        .toBeVisible();
    await waiting(4);
    const color = (title: RegExp, initials: string) =>
      getComputedStyle(row(title).getByText(initials, { exact: true }).element()).backgroundColor;
    const petra = color(/Doprava v nabídce/, "PM");
    expect(color(/Počítat pouze/, "PM")).toBe(petra);
    expect(color(/Termín montáže/, "JH")).not.toBe(petra);

    // Numbers belong to the details.
    expect(document.body.textContent).not.toContain("#38");

    await click("To check");
    await vi.waitFor(() => expect(rows()).toEqual(["review/acme/web/42", "review/acme/web/40"]));
    expect(screen.router.state.location.search).toEqual({ filter: "reviews" });

    await waiting(2);
    await userEvent.fill(page.getByRole("searchbox"), "horak");
    await vi.waitFor(() => expect(rows()).toEqual(["review/acme/web/40"]));
    await waiting(1);
    await userEvent.fill(page.getByRole("searchbox"), "nobody");
    await see("No match. Try another title or name.");
  });

  it("says its name over the list and leads back to Chat from its header", async () => {
    await using _github = await start();
    await using screen = await openApp("/approvals");
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Approvals", exact: true }))
      .toBeVisible();
    expect(page.getByRole("heading", { level: 1 }).elements()).toHaveLength(1);
    await click("Back to Chat");
    await vi.waitFor(() => expect(screen.router.state.location.pathname).not.toBe("/approvals"));
    await expect.element(row(/Doprava v nabídce/)).not.toBeInTheDocument();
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

  it("keeps a hand-over one account could not finish while another decides about the same", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    github.refuse = { write: "message", says: "Comments are locked" };
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    await click("Return to author");
    await refused(/Petra Malá already has it, but GitHub did not confirm the text\./);
    const { account } = github.list;
    github.list = { ...github.list, account: { id: "2", login: "me-too" } };
    github.request = { ...github.request, assignees: [{ ...ME, login: "me-too" }] };
    await click("Refresh approvals");
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    github.list = { ...github.list, account };
    github.request = { ...github.request, assignees: [ME, PETRA] };
    await click("Refresh approvals");
    await expect
      .element(page.getByRole("textbox", { name: "Reason" }))
      .toHaveValue("Chybí číslo zakázky.");
    expect(page.getByText("Handed over to Jan Horák").query()).toBeNull();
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
    expect(github.listReads).toBe(1);
    await click("Approve");
    await click("Approve");
    // The search still returns it. The row stays with what became of it until the person leaves.
    await expect.element(row(/Počítat pouze.*Approved/)).toBeVisible();
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 3 waiting");
    await click("Approvals, 3 waiting");
    await expect.element(row(/Doprava v nabídce/)).toBeVisible();
    expect(rows()).not.toContain("review/acme/web/42");
    // GitHub keeps what was decided, so the list was read again right after.
    expect(github.listReads).toBe(2);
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

describe("the open item beside the list", () => {
  const pane = () =>
    document
      .querySelector("[data-approval-detail]")!
      .closest<HTMLElement>("[style*='--resizable-width']")!;
  const edge = () => page.getByRole("separator", { name: "Resize the open item" });
  const drag = async (by: number) => {
    const { left, top } = pane().getBoundingClientRect();
    const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number) =>
      cdp().send("Input.dispatchMouseEvent", {
        type,
        x,
        y: top + 200,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      });
    await mouse("mousePressed", left + 3);
    await mouse("mouseMoved", left + 3 + by / 2);
    await mouse("mouseMoved", left + 3 + by);
    await mouse("mouseReleased", left + 3 + by);
  };

  it("is as wide as the person drags it, also the next time", async () => {
    await using stack = await start();
    stack.defer(() => localStorage.removeItem("lazurio.approvals.itemWidth"));
    {
      await using _screen = await openApp(REQUEST);
      await expect.element(detail()).toBeVisible();
      expect(pane().offsetWidth).toBe(452);
      await drag(-200);
      await vi.waitFor(() => expect(pane().offsetWidth).toBe(652));
    }
    await using _screen = await openApp(REVIEW);
    await expect.element(detail()).toBeVisible();
    expect(pane().offsetWidth).toBe(652);
    // The list keeps enough to be read, and the item what it needs for its buttons.
    await drag(-2000);
    const list = pane().parentElement!.firstElementChild as HTMLElement;
    await vi.waitFor(() => expect(list.offsetWidth).toBeGreaterThanOrEqual(359));
    expect(list.offsetWidth).toBeLessThanOrEqual(361);
    await drag(2000);
    await vi.waitFor(() => expect(pane().offsetWidth).toBe(360));
  });

  it("goes by the keyboard too, and leaves nothing of it in a narrow view", async () => {
    await using stack = await start();
    stack.defer(() => localStorage.removeItem("lazurio.approvals.itemWidth"));
    await using _screen = await openApp(REQUEST);
    await expect.element(detail()).toBeVisible();
    (edge().element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await vi.waitFor(() => expect(pane().offsetWidth).toBe(484));
    await expect.element(edge()).toHaveAttribute("aria-valuenow", "484");
    await userEvent.keyboard("{ArrowRight}");
    await vi.waitFor(() => expect(pane().offsetWidth).toBe(468));
    await page.viewport(390, 844);
    await expect.element(edge()).not.toBeInTheDocument();
    await vi.waitFor(() => expect(pane().offsetWidth).toBe(window.innerWidth));
  });
});

describe("beside a Chat", () => {
  const chat = threadWithHistory("beside", 1);
  const ref = scopeThreadRef(ENVIRONMENT_ID, chat.id);
  const openBeside = async (at?: string) => {
    const screen = await openApp(`/${ref.environmentId}/${ref.threadId}`);
    await act(() => useRightPanelStore.getState().openScreen(ref, "approvals", at));
    return screen;
  };
  const startBeside = async () => {
    await using stack = new AsyncDisposableStack();
    stack.use(await start(chat));
    stack.defer(() => void useRightPanelStore.setState(useRightPanelStore.getInitialState()));
    return stack.move();
  };

  it.each([
    ["the page", 1280, "beside"],
    ["the page", 390, "instead"],
    ["the panel", 1280, "instead"],
    ["the panel", 390, "instead"],
  ])("keeps the place in the list of %s, %i px", async (where, width, opens) => {
    await using _github = await startBeside();
    await page.viewport(width, 844);
    const [first] = github.list.issues.items;
    github.list = {
      ...github.list,
      issues: {
        ...github.list.issues,
        items: Array.from({ length: 30 }, (_, index) => ({
          ...first!,
          number: 100 + index,
          title: `Otázka ${index}`,
        })),
      },
    };
    await using screen = await (where === "the page" ? openApp("/approvals") : openBeside());
    const before = screen.router.state.location.pathname;
    const item = row(/Otázka 20/);
    await expect.element(item).toBeInTheDocument();
    item.element().scrollIntoView({ block: "center" });
    const top = () => Math.round(item.element().getBoundingClientRect().top);
    const place = top();
    await userEvent.click(item);
    await expect.element(page.getByRole("region", { name: "Otázka 20" })).toBeVisible();
    expect(screen.router.state.location.pathname).toBe(before);
    // The item takes the place of the list only where there is no room for both.
    expect(item.query()?.checkVisibility() ?? false).toBe(opens === "beside");
    if (opens === "instead") await click("Back to the list");
    await expect.element(item).toBeVisible();
    await expect.element(item).toHaveFocus();
    // Beside the item the list is narrower, so its rows move a little.
    expect(Math.abs(top() - place)).toBeLessThanOrEqual(opens === "beside" ? 40 : 0);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("decides there too, in a tab that keeps its place, and everything else follows", async () => {
    await using _github = await startBeside();
    await page.viewport(1440, 900);
    await using _screen = await openBeside("filter=reviews");
    await vi.waitFor(() => expect(rows()).toEqual(["review/acme/web/42", "review/acme/web/40"]));
    await entry("Approvals, 4 waiting");
    await userEvent.click(row(/Počítat pouze/));
    await expect.element(detail()).toBeVisible();
    const tab = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).surfaces[0];
    expect(tab()).toMatchObject({ at: "filter=reviews&item=review%2Facme%2Fweb%2F42" });
    await click("Approve");
    await see("Approve this version?");
    await click("Approve");
    await entry("Approvals, 3 waiting");
  });
});

describe("on a phone with the Lazurio panel", () => {
  it("is a tile with the count under More", async () => {
    await using _github = await start();
    await page.viewport(390, 844);
    fakeShell.resetShell();
    shell.load = async () => ({ subscribePanel: fakeShell.subscribePanel });
    await using screen = await openApp("/");
    await click("More");
    const tile = page.getByRole("link", { name: "Approvals, 4 waiting" });
    await expect.element(tile).toBeVisible();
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
    await expect.element(page.getByRole("heading", { name: "Waiting on you · 3" })).toBeVisible();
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

  it.each(["Send back for changes", "Hand over"])(
    "goes no further once its author took it back, and leaves the text to copy: %s",
    async (name) => {
      await using _github = await start();
      await using _screen = await openApp(REVIEW);
      if (name === "Hand over") await prepareForJan();
      else {
        await click(name);
        await type("Note", "Prosím o ověření.");
      }
      github.detail = { ...github.detail, isDraft: true };
      await click(name);
      await refused(WORK_CHANGED);
      await see("The author has taken this work back to finish it.");
      await see("Prosím o ověření.");
      for (const other of ["Approve", "Send back for changes", "Hand over"])
        expect(button(other).query()).toBeNull();
      expect(github.writes).toEqual([]);
    },
  );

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
    github.refuse = { write: "request-changes", says: "Not accessible" };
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

  it("asks to decide again when the same work is to go elsewhere", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Details");
    await see("jedna-cesta → main");
    await click("Approve");
    await see("Approve this version?");
    github.detail = { ...github.detail, baseBranch: "vydani" };
    await click("Approve");
    await see("There is a new version meanwhile. Load it and decide again.");
    await see("jedna-cesta → main");
    expect(github.writes).toEqual([]);
    await click("Load the new version");
    await see("jedna-cesta → vydani");
    await click("Approve");
    await click("Approve");
    await says("It is waiting to be merged.");
    expect(github.writes).toEqual(["approve: sha-1"]);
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

  it.each(
    ["Approve", "Send back for changes"].flatMap((name) =>
      ["nothing", "a refusal", "a lost answer"].flatMap((before) =>
        ["nobody", "somebody else too"].map((asked) => ({ name, before, asked })),
      ),
    ),
  )(
    "is decided only once the person knows that GitHub asks $asked: $name after $before",
    async ({ name, before, asked }) => {
      const write =
        name === "Approve" ? "approve: sha-1" : "request-changes: sha-1 Opravte součet.";
      await using _github = await start();
      await using _screen = await openApp(REVIEW);
      await click(name);
      if (name === "Approve") await see("Approve this version?");
      else await type("Note", "Opravte součet.");
      if (before === "a refusal") {
        github.refuse = { write, says: "Server error" };
        await fail(name, /Server error/);
      }
      if (before === "a lost answer") {
        github.lose = { write, when: "before", by: "app" };
        await fail(name, NO_ANSWER);
      }
      nowWith(...(asked === "nobody" ? [] : [ME, EVA]));
      await click(name);
      await refused(WORK_CHANGED);
      if (asked === "nobody") await refused(NOT_ASKED);
      else await see("Also with eva");
      expect(github.writes).toEqual([]);
      await click(name);
      await says(name === "Approve" ? "Approved" : "Sent back for changes");
      expect(github.writes).toEqual([write]);
      expect(page.getByText(NOT_ASKED).query()).toBeNull();
    },
  );

  it("is decided at once while GitHub asks the person's team", async () => {
    await using _github = await start();
    github.asked = [];
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await see("Approve this version?");
    await click("Approve");
    await says("It is waiting to be merged.");
    expect(github.writes).toEqual(["approve: sha-1"]);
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
    await see("Everyone who can see acme/web will see the text.");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual(["ask: jan", "message: Mrkneš na to?", "unask: me"]);
    expect(page.getByText(/keeps it too/).query()).toBeNull();
    await click("Take back");
    await expect.element(button("Approve")).toBeVisible();
    expect(github.writes.slice(3)).toEqual(["ask: me", "unask: jan"]);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
  });

  it("is not handed over from an old window when a colleague got it too", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Eva Tichá eva");
    nowWith(ME, JAN);
    await click("Hand over");
    await refused(WORK_CHANGED);
    await see("Also with jan");
    expect(github.writes).toEqual([]);
    // Now they know, so it is theirs to decide. The form is as they left it.
    await click("Hand over");
    await says("Handed over to Eva Tichá");
    expect(github.writes).toEqual(["ask: eva", "unask: me"]);
  });

  it.each([
    ["the person", "to nobody", [], []],
    ["the person", "to a colleague", [], [EVA]],
    ["a team", "to nobody", ["team"], []],
    ["a team", "to a colleague", ["team"], [EVA]],
  ] as const)(
    "is no longer handed over once it went from %s %s",
    async (_from, _to, [team], people) => {
      await using _github = await start();
      if (team !== undefined) {
        github.asked = [];
        github.teamAsked = true;
      }
      await using _screen = await openApp(REVIEW);
      await prepareForJan();
      github.teamAsked = false;
      nowWith(...people);
      await click("Hand over");
      await refused(WORK_CHANGED);
      await refused(NOT_ASKED);
      // They have nothing to hand over any more, but still may decide, with the text at hand.
      await expect.element(button("Approve")).toBeVisible();
      expect(button("Hand over").query()).toBeNull();
      await see("Prosím o ověření.");
      expect(github.writes).toEqual([]);
    },
  );

  it("is not taken back from a colleague who no longer has it", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    github.asked = ["eva"];
    await click("Take back");
    await refused(WORK_CHANGED);
    await says("Handed over to Jan Horák");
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
    // They never had it themselves, so nothing says that they have it again.
    github.refuse = { write: "unask: jan", says: "Server error" };
    await click("Take back");
    await refused(/^GitHub refused it: Server error$/);
    await click("Take back");
    await expect.element(button("Approve")).toBeVisible();
    expect(github.writes).toEqual(["ask: jan", "unask: jan"]);
  });

  it("stays with the colleague once GitHub no longer asks the team it came from", async () => {
    await using _github = await start();
    github.asked = [];
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await prepareForJan();
    await click("Hand over");
    await says("Handed over to Jan Horák");
    github.teamAsked = false;
    await click("Take back");
    await refused(WORK_CHANGED);
    await says("Handed over to Jan Horák");
    expect(github.asked).toEqual(["jan"]);
    expect(github.writes).toEqual(["ask: jan", "message: Prosím o ověření."]);
  });

  it("is taken off the person who got it themselves after their team", async () => {
    await using _github = await start();
    github.asked = [];
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await prepareForJan();
    github.lose = { write: "ask", when: "before", by: "app" };
    await fail("Hand over", NO_ANSWER);
    github.teamAsked = false;
    nowWith(ME);
    await fail("Hand over", WORK_CHANGED);
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual(["ask: jan", "message: Prosím o ověření.", "unask: me"]);
  });

  it("is given back to the team alone when only the team had it at the end", async () => {
    await using _github = await start();
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await prepareForJan();
    github.lose = { write: "ask", when: "before", by: "app" };
    await fail("Hand over", NO_ANSWER);
    nowWith();
    // Without a word it would now go to Jan as something that was only the team's all along.
    await click("Hand over");
    await refused(WORK_CHANGED);
    await see("Also with Checks");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    await click("Take back");
    await expect.element(button("Hand over")).toBeVisible();
    expect(github.writes).toEqual(["ask: jan", "message: Prosím o ověření.", "unask: jan"]);
  });

  it.each([
    ["still has it", true],
    ["had it", false],
  ])("offers nothing to take back when the team %s beside the colleague", async (_, teamAsked) => {
    await using _github = await start();
    github.asked = ["jan"];
    github.teamAsked = true;
    await using _screen = await openApp(REVIEW);
    await prepareForJan();
    github.teamAsked = teamAsked;
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(button("Take back").query()).toBeNull();
    expect(github.writes).toEqual(["message: Prosím o ověření."]);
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
    // Nor does it say that they may once GitHub no longer asks them.
    nowWith(EVA);
    github.forgetDetails();
    const before = github.itemReads;
    wait(60_000);
    await userEvent.click(row(/Doprava v nabídce/));
    await see(/A request for you/);
    await userEvent.click(row(/Počítat pouze/));
    await vi.waitFor(() => expect(github.itemReads).toBeGreaterThan(before + 1));
    await see("Your GitHub account may not decide about this work.");
    expect(page.getByText(NOT_ASKED).query()).toBeNull();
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
    for (const text of ["acme/web", "#42", "jedna-cesta → main"]) await see(text);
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
    await see("Everyone who can see acme/web will see the text.");
    await type("Reason", "Chybí číslo zakázky.");
    await click("Return to author");
    await says("Handed over to Petra Malá");
    expect(github.writes).toEqual([
      "assign: petra",
      "message: Chybí číslo zakázky.",
      "unassign: me",
    ]);
    // GitHub keeps a line with the text that nobody needs to see.
    await click("Comments · 2");
    const comment = page.getByRole("article").filter({ hasText: "Chybí číslo zakázky." });
    await expect.element(comment).toBeVisible();
    expect(document.body.textContent).not.toContain("lazurio:sent");
    await click("Take back");
    await expect.element(button("Return to author")).toBeVisible();
    expect(github.writes.slice(3)).toEqual(["assign: me", "unassign: petra"]);
  });

  it("leaves it with a colleague who had it too when it is taken back", async () => {
    await using _github = await start();
    github.request = { ...github.request, assignees: [ME, JAN] };
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    await see("If you take it back, Jan Horák keeps it too.");
    await click("Take back");
    await see("Also with Jan Horák");
    await expect.element(button("Hand over")).toBeVisible();
    expect(github.writes).toEqual(["unassign: me", "assign: me"]);
  });

  it("is the person's again the moment they take it back", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Hand over");
    await click("Jan Horák jan");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    // What was read before says that it is with Jan, and the next read takes its time.
    const { promise, resolve } = Promise.withResolvers<void>();
    github.reads = () => promise;
    await click("Take back");
    await expect.element(button("Return to author")).toBeVisible();
    expect(page.getByText(/somebody else has it now|Also with/).query()).toBeNull();
    resolve();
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
    await says("Handed over to Eva Tichá");
    expect(github.writes).toEqual(["assign: eva", "unassign: me"]);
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

  it("goes only to a colleague when its author cannot take it", async () => {
    await using _github = await start();
    github.request = { ...github.request, canReturnToAuthor: false };
    await using _screen = await openApp(REQUEST);
    await expect.element(button("Hand over")).toBeVisible();
    expect(button("Return to author").query()).toBeNull();
  });

  it.each([
    [
      "somebody else has it",
      { assignees: [] },
      "This request is closed or somebody else has it now.",
    ],
    [
      "the account has no right to it",
      { canFinish: false, canReassign: false, canReturnToAuthor: false },
      "Your GitHub account may not hand this request over. You can answer it on GitHub.",
    ],
  ])("offers no decision when %s", async (_when, change, text) => {
    await using _github = await start();
    github.request = { ...github.request, ...change };
    await using _screen = await openApp(REQUEST);
    await see(text);
    expect(button("Done").query()).toBeNull();
    expect(button("Hand over").query()).toBeNull();
    expect(button("Return to author").query()).toBeNull();
  });
});

describe("a request that is done", () => {
  const TEXT = "Doprava je v nabídce jednou.";
  const STEPS = [`message: ${TEXT}`, "close"];
  const finish = async () => {
    await click("Done");
    await type("Message (optional)", TEXT);
    await click("Done");
  };

  it("closes with a message, says so in its row, and opens again when it is taken back", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Done");
    await see("Is the request done?");
    await type("Message (optional)", TEXT);
    expect(github.writes).toEqual([]);
    await click("Done");
    await says("The request is closed.");
    await says(TEXT);
    await expect.element(row(/Doprava v nabídce.*Done/)).toBeVisible();
    expect(github.writes).toEqual(STEPS);
    expect(button("Hand over").query()).toBeNull();

    // What was read before says that it is closed, and the next read takes its time.
    const { promise, resolve } = Promise.withResolvers<void>();
    github.reads = () => promise;
    await click("Take back");
    await expect.element(button("Hand over")).toBeVisible();
    expect(page.getByText(/is closed/).query()).toBeNull();
    resolve();
    expect(github.writes.slice(2)).toEqual(["reopen"]);
  });

  it("closes without a word, and nothing waits for the person any more", async () => {
    await using _github = await start();
    await using screen = await openApp(REQUEST);
    await click("Done");
    await click("Done");
    await says("The request is closed.");
    expect(github.writes).toEqual(["close"]);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 3 waiting");
  });

  it("writes nothing when somebody else closed it meanwhile", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Done");
    await type("Message (optional)", TEXT);
    github.request = { ...github.request, open: false };
    await click("Done");
    await refused(REQUEST_CHANGED);
    await see("This request is closed or somebody else has it now.");
    // It can only be read and copied.
    await see(TEXT);
    expect(button("Done").query()).toBeNull();
    expect(github.writes).toEqual([]);
  });

  it("leaves it alone when somebody else closed it after an attempt that wrote nothing", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    github.lose = { write: STEPS[0]!, when: "before", by: "server" };
    await finish();
    await refused(/GitHub did not answer as expected\. Try again\./);
    github.request = { ...github.request, open: false };
    github.closedBy = "eva";
    await click("Done");
    await refused(REQUEST_CHANGED);
    expect(page.getByText("The request is closed.").query()).toBeNull();
    expect(github.writes).toEqual([]);
  });

  it("is not offered where GitHub does not let the account close it", async () => {
    await using _github = await start();
    github.request = { ...github.request, canFinish: false };
    await using _screen = await openApp(REQUEST);
    await expect.element(button("Hand over")).toBeVisible();
    expect(button("Done").query()).toBeNull();
  });

  it.each(
    STEPS.flatMap((write) =>
      (["before", "after"] as const).flatMap((when) =>
        (["app", "server"] as const).map((by) => ({ write, when, by })),
      ),
    ),
  )(
    "closes once although an answer got lost: $write, $when it, by the $by",
    async ({ write, when, by }) => {
      await using _github = await start();
      await using _screen = await openApp(REQUEST);
      github.lose = { write, when, by };
      await finish();
      await refused(by === "app" ? NO_ANSWER : /GitHub did not answer as expected\. Try again\./);
      await click("Done");
      await says("The request is closed.");
      expect(github.writes).toEqual(STEPS);
    },
  );

  it("keeps the words and the request when GitHub refuses to close it", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    github.refuse = { write: "close", says: "Server error" };
    await finish();
    await refused(/Server error/);
    await expect.element(message()).toHaveValue(TEXT);
    await click("Done");
    await says("The request is closed.");
    expect(github.writes).toEqual(STEPS);
  });
});

/** Both kinds of items pass to a colleague in the same steps, each in GitHub's own words. */
const PASSING = {
  request: {
    address: REQUEST,
    steps: ["assign: jan", "message: Prosím o ověření.", "unassign: me"],
    back: ["assign: me", "unassign: jan"],
    withJan: "Also with Jan Horák",
    changed: REQUEST_CHANGED,
  },
  review: {
    address: REVIEW,
    steps: ["ask: jan", "message: Prosím o ověření.", "unask: me"],
    back: ["ask: me", "unask: jan"],
    withJan: "Also with jan",
    changed: WORK_CHANGED,
  },
} as const;
const KINDS = ["request", "review"] as const;
const LOST = KINDS.flatMap((kind) =>
  (["before", "after"] as const).flatMap((when) =>
    (["app", "server"] as const).flatMap((by) =>
      [0, 1, 2].map((step) => ({ kind, step, when, by })),
    ),
  ),
);
/** What the person reads. The server tells more about a request, which it moves itself. */
const nobodyKnows = (kind: (typeof KINDS)[number], by: "app" | "server") =>
  kind === "review" || by === "app" ? NO_ANSWER : /GitHub did not answer as expected\. Try again\./;

/** The account wrote the same words before: with nothing to tell them by, and as another sending. */
const sayElsewhere = (text: string) => {
  const same = [text, sentBody(text, "another-sending")].map((body, index) => ({
    id: `same-${index}`,
    author: ME,
    body,
    createdAt: github.comments[0]!.createdAt,
    url: "https://github.com/acme/web",
  }));
  const { request } = github;
  github.request = { ...request, comments: [...request.comments, ...same] };
  github.comments = [
    ...github.comments,
    ...same.map((one) => ({
      ...one,
      kind: "review" as const,
      path: null,
      reviewState: "CHANGES_REQUESTED",
    })),
  ];
};

describe("a hand-over that did not get through", () => {
  it.each(LOST)(
    "writes only what is missing the next time: $kind, step $step lost $when it, by the $by",
    async ({ kind, step, when, by }) => {
      const { address, steps, back } = PASSING[kind];
      await using _github = await start();
      sayElsewhere("Prosím o ověření.");
      await using _screen = await openApp(address);
      await prepareForJan();
      github.lose = { write: steps[step]!, when, by };
      await click("Hand over");
      await refused(nobodyKnows(kind, by));
      // Nothing is decided here until GitHub has confirmed all of it.
      await expect.element(message()).toHaveValue("Prosím o ověření.");
      expect(page.getByText("Handed over to Jan Horák").query()).toBeNull();
      await click("Hand over");
      await says("Handed over to Jan Horák");
      expect(github.writes).toEqual(steps);

      // Jan loses it again only if the attempt that finished it also gave it to him. Between two
      // attempts somebody else may have done so.
      const isSure = step === 0 && when === "before";
      expect(page.getByText("If you take it back, Jan Horák keeps it too.").query() === null).toBe(
        isSure,
      );
      await click("Take back");
      await expect.element(button("Hand over")).toBeVisible();
      expect(github.writes.slice(3)).toEqual(isSure ? back : back.slice(0, 1));
    },
  );

  it.each(LOST.filter(({ step }) => step < 2))(
    "takes back only what is missing the next time: $kind, step $step lost $when it, by the $by",
    async ({ kind, step, when, by }) => {
      const { address, back } = PASSING[kind];
      await using _github = await start();
      await using _screen = await openApp(address);
      await prepareForJan();
      await click("Hand over");
      await says("Handed over to Jan Horák");
      github.lose = { write: back[step]!, when, by };
      await click("Take back");
      await refused(nobodyKnows(kind, by));
      await says("Handed over to Jan Horák");
      await click("Take back");
      await expect.element(button("Hand over")).toBeVisible();
      expect(github.writes.slice(3)).toEqual(back);
    },
  );

  it.each(KINDS)("is finished without a text GitHub refuses: %s", async (kind) => {
    const { address, steps } = PASSING[kind];
    await using _github = await start();
    await using screen = await openApp(address);
    await prepareForJan();
    github.refuse = { write: "message", says: "Comments are locked" };
    await click("Hand over");
    await refused(/^Jan Horák already has it, but GitHub did not confirm the text\./);
    await refused(/Comments are locked/);
    await refused(/You can delete the text and hand it over without it\.$/);
    expect(github.writes).toEqual([steps[0]]);
    // It is still theirs too.
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
    screen.router.history.back();
    await expect.element(message()).toHaveValue("Prosím o ověření.");
    await type("Message (optional)", "");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual([steps[0], steps[2]]);
  });

  it.each(KINDS)("ends when GitHub leaves somebody out without a word: %s", async (kind) => {
    const { address, steps, back } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.leavesOut = "jan";
    await fail("Hand over", /^GitHub did not change who has it\./);
    // It is the person's as before, and nobody was told anything.
    await expect.element(message()).toHaveValue("Prosím o ověření.");
    github.leavesOut = null;
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual([steps[0], ...steps]);
    github.leavesOut = "me";
    await fail("Take back", /^GitHub did not change who has it\./);
    await says("Handed over to Jan Horák");
    expect(github.writes.slice(4)).toEqual([back[0]]);
  });

  it("does not return a request to its author without the reason GitHub refuses", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await click("Return to author");
    await type("Reason", "Chybí číslo zakázky.");
    for (const _attempt of [1, 2]) {
      github.refuse = { write: "message", says: "Comments are locked" };
      await click("Return to author");
      await vi.waitFor(() => expect(github.refuse).toBeNull());
      await refused(
        /^Petra Malá already has it, but GitHub did not confirm the text\..*Comments are locked$/,
      );
    }
    expect(github.writes).toEqual(["assign: petra"]);
    expect(github.request.assignees).toEqual([ME, PETRA]);
    await type("Reason", " ");
    await expect.element(button("Return to author")).toBeDisabled();
  });

  it.each(KINDS)("still counts when it could not be taken off the person: %s", async (kind) => {
    const { address, steps } = PASSING[kind];
    await using _github = await start();
    await using screen = await openApp(address);
    await prepareForJan();
    github.refuse = { write: steps[2], says: "Server error" };
    await click("Hand over");
    await refused(/but GitHub did not confirm that it was taken off you\..*Server error$/);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 4 waiting");
    // What failed then may be long over.
    screen.router.history.back();
    await expect.element(message()).toHaveValue("Prosím o ověření.");
    expect(page.getByText(/Server error/).query()).toBeNull();
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual(steps);
    await screen.router.navigate({ to: "/" });
    await entry("Approvals, 3 waiting");
  });

  it.each(KINDS)(
    "ends with what the person wrote last, also when they wrote it before: %s",
    async (kind) => {
      const { address, steps } = PASSING[kind];
      await using _github = await start();
      await using _screen = await openApp(address);
      await prepareForJan();
      github.lose = { write: "message", when: "after", by: "app" };
      await fail("Hand over", NO_ANSWER);
      await type("Message (optional)", "Prosím o ověření do pátku.");
      github.lose = { write: steps[2], when: "before", by: "app" };
      await fail("Hand over", NO_ANSWER);
      const written = [steps[0], steps[1], "message: Prosím o ověření do pátku."];
      expect(github.writes).toEqual(written);
      await type("Message (optional)", "Prosím o ověření.");
      await click("Hand over");
      await says("Handed over to Jan Horák");
      expect(github.writes).toEqual([...written, steps[1], steps[2]]);
    },
  );

  it.each(KINDS)(
    "tells whom the person chose instead, who got it from others: %s",
    async (kind) => {
      const { address, steps } = PASSING[kind];
      await using _github = await start();
      await using _screen = await openApp(address);
      await prepareForJan();
      github.lose = { write: steps[2], when: "before", by: "app" };
      await fail("Hand over", NO_ANSWER);
      nowWith(ME, JAN, EVA);
      await click("Eva Tichá eva");
      await click("Hand over");
      await says("Handed over to Eva Tichá");
      // What Jan was told is no word to Eva.
      expect(github.writes).toEqual([steps[0], steps[1], steps[1], steps[2]]);
    },
  );

  it.each(KINDS)("goes to nobody else once only the colleague has it: %s", async (kind) => {
    const { address, steps, changed } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.lose = { write: steps[2], when: "after", by: "app" };
    await fail("Hand over", NO_ANSWER);
    await click("Eva Tichá eva");
    await click("Hand over");
    await refused(changed);
    expect(github.writes).toEqual(steps);
  });

  it.each(KINDS)("goes to whom the person chose instead since: %s", async (kind) => {
    const { address, steps, back, withJan } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.lose = { write: steps[0], when: "after", by: "server" };
    await click("Hand over");
    // Jan has it now, which the person can see.
    await see(withJan);
    await click("Eva Tichá eva");
    await click("Hand over");
    await says("Handed over to Eva Tichá");
    const toEva = steps[0].replace("jan", "eva");
    expect(github.writes).toEqual([steps[0], toEva, steps[1], steps[2]]);
    await click("Take back");
    await see(withJan);
    expect(github.writes.slice(4)).toEqual([back[0], back[1].replace("jan", "eva")]);
  });

  it.each(KINDS)("is a new one once the person closed it: %s", async (kind) => {
    const { address, steps } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.lose = { write: "message", when: "after", by: "app" };
    await click("Hand over");
    await refused(NO_ANSWER);
    await click("Cancel");
    await click("Hand over");
    await expect.element(message()).toHaveValue("Prosím o ověření.");
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual([steps[0], steps[1], steps[1], steps[2]]);
    const { comments } = kind === "request" ? github.request : github;
    const texts = comments.map(({ body }) => body).filter((body) => body.startsWith("Prosím"));
    expect(new Set(texts).size).toBe(2);
  });

  it.each(KINDS)("does not go past somebody the person has not seen: %s", async (kind) => {
    const { address, steps, withJan, changed } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.lose = { write: steps[2], when: "before", by: "app" };
    await fail("Hand over", NO_ANSWER);
    await see(withJan);
    nowWith(ME, JAN, EVA);
    await click("Hand over");
    await refused(changed);
    expect(github.writes).toEqual(steps.slice(0, 2));
    await see(/^Also with .*, (eva|Eva Tichá)$/);
    await click("Hand over");
    await says("Handed over to Jan Horák");
    expect(github.writes).toEqual(steps);
  });

  it.each(["request", "review", "author"] as const)(
    "tells the colleague again when they gave it back meanwhile: %s",
    async (to) => {
      const { address, steps } = PASSING[to === "author" ? "request" : to];
      const [send, words] =
        to === "author" ? ["Return to author", "Prosím o ověření."] : ["Hand over", null];
      const written = to === "author" ? ["assign: petra", ...steps.slice(1)] : steps;
      await using _github = await start();
      await using _screen = await openApp(address);
      if (words === null) await prepareForJan();
      else {
        await click(send);
        await type("Reason", words);
      }
      github.lose = { write: written[2]!, when: "before", by: "app" };
      await fail(send, NO_ANSWER);
      nowWith(ME);
      // They get it again, but not the message. The first one was about what they gave back.
      github.refuse = { write: "message", says: "Comments are locked" };
      await click(send);
      await refused(/Comments are locked/);
      expect(github.writes).toEqual([...written.slice(0, 2), written[0]]);
      await click(send);
      await says(/^Handed over to/);
      expect(github.writes).toEqual([...written.slice(0, 2), ...written]);
    },
  );

  it("leaves only the text to copy once a request is with somebody else", async () => {
    await using _github = await start();
    await using _screen = await openApp(REQUEST);
    await prepareForJan();
    github.lose = { write: "unassign", when: "before", by: "app" };
    await fail("Hand over", NO_ANSWER);
    await see("Also with Jan Horák");
    nowWith(EVA);
    await click("Hand over");
    await refused(REQUEST_CHANGED);
    await see("This request is closed or somebody else has it now.");
    await see("Prosím o ověření.");
    expect(message().query()).toBeNull();
    expect(github.writes).toEqual(["assign: jan", "message: Prosím o ověření."]);
  });

  it("is not taken for a verdict with the same words", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await prepareForJan();
    github.lose = { write: "unask", when: "before", by: "app" };
    await fail("Hand over", NO_ANSWER);
    nowWith(EVA);
    await click("Hand over");
    await refused(WORK_CHANGED);
    await click("Send back for changes");
    await expect
      .element(page.getByRole("textbox", { name: "Note" }))
      .toHaveValue("Prosím o ověření.");
    await click("Send back for changes");
    await says("Sent back for changes");
    expect(github.writes).toEqual([
      "ask: jan",
      "message: Prosím o ověření.",
      "request-changes: sha-1 Prosím o ověření.",
    ]);
  });

  it.each(KINDS)("is not taken back past somebody the person has not seen: %s", async (kind) => {
    const { address, back, changed } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    await click("Hand over");
    await says("Handed over to Jan Horák");
    nowWith(JAN, EVA);
    // Whoever has it is the same for the version that came with them.
    github.detail = { ...github.detail, headSha: "sha-2" };
    await click("Take back");
    await refused(changed);
    await see(/^Also with (eva|Eva Tichá)$/);
    expect(github.writes).toHaveLength(3);
    await click("Take back");
    await expect.element(button("Take back")).not.toBeInTheDocument();
    expect(github.writes.slice(3)).toEqual(back);
  });

  it.each(
    KINDS.flatMap((kind) =>
      ["the account may not do it", "it is closed"].map((when) => ({ kind, when })),
    ),
  )("is not offered back once $when: $kind", async ({ kind, when }) => {
    const { address, steps, back } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    await click("Hand over");
    await says("Handed over to Jan Horák");
    await expect.element(button("Take back")).toBeVisible();
    // It goes on without the person, who still reads what it is like now.
    github.request = { ...github.request, body: "Druhá verze." };
    github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
    if (when === "it is closed") {
      github.request = { ...github.request, open: false };
      github.detail = { ...github.detail, state: "closed" };
    } else {
      github.refuse = { write: back[0], says: "Must have write access" };
      github.request = { ...github.request, canReassign: false, canReturnToAuthor: false };
      const { viewerPermissions } = github.detail;
      github.detail = {
        ...github.detail,
        viewerPermissions: { ...viewerPermissions!, requestReviewers: false },
      };
    }
    await click("Take back");
    await expect.element(button("Take back")).not.toBeInTheDocument();
    await says("Handed over to Jan Horák");
    await see("Druhá verze.");
    expect(github.writes).toEqual(steps);
  });

  it.each(KINDS)("can still be confirmed after the list dropped it: %s", async (kind) => {
    const { address, steps } = PASSING[kind];
    await using _github = await start();
    await using _screen = await openApp(address);
    await prepareForJan();
    github.lose = { write: steps[2], when: "after", by: "app" };
    const { issues, pullRequests } = github.list;
    const without = (list: typeof issues) => ({
      ...list,
      items: list.items.filter(({ number }) => number !== 38 && number !== 42),
    });
    github.list = {
      ...github.list,
      issues: without(issues),
      pullRequests: without(pullRequests),
    };
    // GitHub has all of it, which the screen learns from the list alone.
    await click("Hand over");
    await refused(NO_ANSWER);
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await click("Hand over");
    await says("Handed over to Jan Horák");
    await expect.element(row(/Handed over to Jan Horák/)).toBeVisible();
    expect(github.writes).toEqual(steps);
  });
});

describe("a verdict whose answer got lost", () => {
  const VERDICTS = LOST.filter(({ kind, step }) => kind === "review" && step === 0);

  it.each(VERDICTS)(
    "sends a note back once although the same words are there: lost $when it, by the $by",
    async ({ when, by }) => {
      await using _github = await start();
      sayElsewhere("Opravte součet.");
      await using _screen = await openApp(REVIEW);
      await click("Send back for changes");
      await type("Note", "Opravte součet.");
      github.lose = { write: "request-changes", when, by };
      await click("Send back for changes");
      await refused(nobodyKnows("review", by));
      await expect
        .element(page.getByRole("textbox", { name: "Note" }))
        .toHaveValue("Opravte součet.");
      await click("Send back for changes");
      await says("Sent back for changes");
      expect(github.writes).toEqual(["request-changes: sha-1 Opravte součet."]);
    },
  );

  it.each(VERDICTS)(
    "approves the same version the next time: lost $when it, by the $by",
    async ({ when, by }) => {
      await using _github = await start();
      await using _screen = await openApp(REVIEW);
      await click("Approve");
      await see("Approve this version?");
      github.lose = { write: "approve", when, by };
      await click("Approve");
      await refused(nobodyKnows("review", by));
      await click("Approve");
      await says("It is waiting to be merged.");
      // An approval has no text to be found by. A second one changes nothing about the first.
      expect(github.writes).toEqual(Array(when === "after" ? 2 : 1).fill("approve: sha-1"));
    },
  );

  it("is not taken for one about the version that came right after it", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Send back for changes");
    await type("Note", "Opravte součet.");
    github.lose = { write: "request-changes", when: "after", by: "app" };
    const { promise, resolve } = Promise.withResolvers<void>();
    github.reads = () => (github.lose === null ? promise : Promise.resolve());
    await click("Send back for changes");
    await refused(NO_ANSWER);
    github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
    resolve();
    await click("Load the new version");
    await see("Druhá verze.");
    await click("Send back for changes");
    await says("Sent back for changes");
    expect(github.writes).toEqual([
      "request-changes: sha-1 Opravte součet.",
      "request-changes: sha-2 Opravte součet.",
    ]);
  });

  it("is given again once the screen has caught up with what it did", async () => {
    await using _github = await start();
    await using _screen = await openApp(REVIEW);
    await click("Approve");
    await see("Approve this version?");
    github.lose = { write: "approve", when: "after", by: "app" };
    // What the screen reads after the attempt is still on its way.
    github.reads = () => (github.lose === null ? new Promise(() => {}) : Promise.resolve());
    await click("Approve");
    await refused(NO_ANSWER);
    github.reads = () => Promise.resolve();
    // The approval ended the request, which the person learns first.
    await click("Approve");
    await refused(WORK_CHANGED);
    await refused(NOT_ASKED);
    await click("Approve");
    await says("It is waiting to be merged.");
  });

  it.each([
    ["Approve", null, "before"],
    ["Approve", null, "after"],
    ["Send back for changes", "Opravte součet.", "before"],
    ["Send back for changes", "Opravte součet.", "after"],
  ] as const)(
    "is not carried over to a version that came meanwhile: %s, %s Lost %s it",
    async (name, note, when) => {
      const write = (version: string) =>
        note === null ? `approve: ${version}` : `request-changes: ${version} ${note}`;
      await using _github = await start();
      await using _screen = await openApp(REVIEW);
      await click(name);
      if (note !== null) await type("Note", note);
      github.lose = { write: write("sha-1"), when, by: "app" };
      await click(name);
      await refused(NO_ANSWER);
      github.detail = { ...github.detail, headSha: "sha-2", body: "Druhá verze." };
      await click(name);
      // A note that got there is found and done with. Nothing on GitHub tells so of an approval.
      const isFound = note !== null && when === "after";
      if (isFound) await says("Sent back for changes");
      await see("There is a new version meanwhile. Load it and decide again.");
      const written = when === "after" ? [write("sha-1")] : [];
      expect(github.writes).toEqual(written);
      await click("Load the new version");
      await see("Druhá verze.");
      if (note === null || isFound) await click(name);
      if (isFound) await type("Note", note);
      if (note !== null)
        await expect.element(page.getByRole("textbox", { name: "Note" })).toHaveValue(note);
      await click(name);
      await vi.waitFor(() => expect(github.writes).toEqual([...written, write("sha-2")]));
    },
  );
});
