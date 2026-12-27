import { ApprovalsError, type ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { SidebarProvider } from "~/components/ui/sidebar";
import { act, fakeTimers, render } from "../../test/render";
import { ApprovalsView } from "./ApprovalsPage";
import { ApprovalsSidebarItem } from "./ApprovalsSidebarItem";

const environmentId = EnvironmentId.make("env-1");
const nothing = { items: [], hasMore: false, url: "https://github.com/search?q=none" };
const waiting: ApprovalsResult = {
  pullRequests: {
    items: [
      {
        number: 12,
        title: "Make the sample faster",
        url: "https://github.com/acme/web/pull/12",
        repository: "acme/web",
        author: { login: "octo", name: "Octo Cat", avatarUrl: null },
        createdAt: "2026-10-02T12:00:00.000Z",
      },
    ],
    hasMore: false,
    url: "https://github.com/search?q=reviews",
  },
  issues: {
    items: [
      {
        number: 34,
        title: "Sample is slow",
        url: "https://github.com/acme/api/issues/34",
        repository: "acme/api",
        author: null,
        createdAt: "2026-10-04T12:00:00.000Z",
      },
    ],
    hasMore: true,
    url: "https://github.com/search?q=issues",
  },
};
const answered = (data: ApprovalsResult, isPending = false) => ({
  data,
  error: null,
  failure: null,
  isPending,
});
const failed = (
  input: ConstructorParameters<typeof ApprovalsError>[0],
  data: ApprovalsResult | null = null,
) => {
  const failure = new ApprovalsError(input);
  return { data, error: failure.message, failure, isPending: false };
};

const view = (
  answer: ReturnType<typeof answered> | ReturnType<typeof failed> | null,
  refresh = () => {},
  environment = environmentId,
) => (
  <SidebarProvider>
    <ApprovalsView
      query={{
        ...(answer ?? { data: null, error: null, failure: null, isPending: true }),
        refresh,
      }}
      environmentId={environment}
    />
  </SidebarProvider>
);
const open = (...input: Parameters<typeof view>) => render(view(...input));

describe("ApprovalsView", () => {
  it("lists what waits, opens it on GitHub, and says when GitHub has more", async () => {
    vi.setSystemTime("2026-10-05T12:00:00.000Z");
    onTestFinished(() => void vi.useRealTimers());
    await using screen = await open(answered(waiting));
    const pullRequest = screen.getByRole("link", { name: /Make the sample faster/ });
    for (const text of ["#12", "octo", "acme/web", "3d ago"]) {
      await expect.element(pullRequest.getByText(text, { exact: true })).toBeVisible();
    }
    await expect.element(pullRequest).toHaveAttribute("href", waiting.pullRequests.items[0]!.url);
    await expect.element(pullRequest).toHaveAttribute("target", "_blank");
    await expect
      .element(screen.getByRole("link", { name: /Sample is slow/ }))
      .toHaveAttribute("href", waiting.issues.items[0]!.url);

    // Only the list GitHub cut short links to the rest of it.
    await expect
      .element(screen.getByRole("link", { name: "Show all on GitHub" }))
      .toHaveAttribute("href", waiting.issues.url);
  });

  it("claims nothing is waiting only when GitHub returned everything", async () => {
    await using screen = await open(answered({ pullRequests: nothing, issues: nothing }));
    await expect.element(screen.getByText("Nothing is waiting for you")).toBeVisible();
  });

  it("does not call a cut-short list of approved pull requests empty", async () => {
    await using screen = await open(
      answered({ pullRequests: { ...nothing, hasMore: true }, issues: nothing }),
    );
    await expect.element(screen.getByText("GitHub has more than this list shows.")).toBeVisible();
    await expect.element(screen.getByText("No open issues are assigned to you.")).toBeVisible();
    expect(screen.getByText("Nothing is waiting for you").query()).toBeNull();
    expect(screen.getByText("No pull requests are waiting for your review.").query()).toBeNull();
  });

  it("shows that it is asking before the first answer", async () => {
    await using screen = await open(null);
    await expect.element(screen.getByText("Asking GitHub what is waiting for you")).toBeVisible();
  });

  it("leads a signed-out server to its sign-in settings", async () => {
    await using screen = await open(failed({ reason: "signed-out" }));
    await expect
      .element(screen.getByRole("alert").getByText(/has no GitHub account to read with/))
      .toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Open settings" }))
      .toHaveAttribute("href", "/settings/source-control?machine=env-1");
  });

  it("says until when GitHub limits requests, and tries again on request", async () => {
    const retryAt = new Date(2026, 9, 5, 15, 42).getTime();
    const refresh = vi.fn();
    await using screen = await open(failed({ reason: "rate-limited", retryAt }), refresh);
    await expect
      .element(screen.getByText(/GitHub is limiting requests until (3:42|15:42)/))
      .toBeVisible();
    expect(screen.getByRole("link", { name: "Open settings" }).query()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the last list under an error that came after it", async () => {
    await using screen = await open(failed({ reason: "failed" }, waiting));
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("GitHub could not be read. Try again. Showing what loaded last.Retry");
    await expect.element(screen.getByText("Make the sample faster")).toBeVisible();
  });

  it.each([1440, 390])(
    "shows a failed refresh at the end of a long list at %ipx",
    async (width) => {
      await page.viewport(width, 844);
      const long: ApprovalsResult = {
        ...waiting,
        pullRequests: {
          ...nothing,
          items: Array.from({ length: 100 }, (_, index) => ({
            ...waiting.pullRequests.items[0]!,
            url: `https://github.com/acme/web/pull/${index}`,
          })),
        },
      };
      await using screen = await open(answered(long));
      const last = screen.getByRole("link", { name: /Sample is slow/ });
      last.element().scrollIntoView();
      await expect.element(last).toBeInViewport();

      await screen.rerender(view(failed({ reason: "failed" }, long)));
      await expect.element(screen.getByRole("alert")).toBeInViewport({ ratio: 1 });
    },
  );

  it.each([
    ["within seconds", false],
    ["during a slow read, which may predate the approval", true],
  ])("reads again once when the person is back %s", async (_when, isPending) => {
    const refresh = vi.fn();
    using _timers = fakeTimers({ now: 1_000_000 });
    // Reads are remembered per environment, so this one shares none with the tests above.
    await using _screen = await open(
      answered(waiting, isPending),
      refresh,
      EnvironmentId.make(`return-${isPending}`),
    );
    await act(() => vi.advanceTimersByTime(3_000));
    expect(refresh).not.toHaveBeenCalled();

    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([1440, 390])("fits long titles and names at %ipx", async (width) => {
    await page.viewport(width, 844);
    const item = {
      ...waiting.pullRequests.items[0]!,
      title: "An unusually long title that keeps going well past the edge of any phone ".repeat(3),
      repository: "an-organization-with-a-long-name/a-repository-with-an-even-longer-name",
    };
    await using screen = await open(
      answered({ ...waiting, pullRequests: { ...nothing, items: [item] } }),
    );
    const row = screen.getByRole("link", { name: /An unusually long title/ });
    await expect.element(row).toBeVisible();
    expect(row.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});

it("opens from the sidebar with the keyboard", async () => {
  await using screen = await render(
    <SidebarProvider>
      <ApprovalsSidebarItem />
    </SidebarProvider>,
  );
  (screen.getByRole("button", { name: "Approvals" }).element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/approvals"));
});
