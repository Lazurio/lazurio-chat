import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const persisted = vi.hoisted(() => ({ title: "" }));
const openMenu = vi.hoisted(() => vi.fn());
const thread = vi.hoisted((): { rename: (() => void) | undefined } => ({ rename: undefined }));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: ({ onStartRename, threadRef }) => {
    if (onStartRename) thread.rename = onStartRename;
    return {
      openMenu: (position) => openMenu(threadRef?.threadId, position),
      closeMenu: () => {},
      readMenu: () => null,
    };
  },
}));

import "~/index.css";

import "../../../test/fakeShell";
import { showContextMenuFallback } from "~/contextMenuFallback";
import { ShellPanel } from "~/lazurio/shellPanelState";
import { act, render } from "../../../test/render";
import { ChatHeader } from "./ChatHeader";
import type { PanelLayoutControlsProps } from "./PanelLayoutControls";

function header(title: string) {
  return (
    <>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={title}
        isServerThread
        activeProject={null}
        originTitle={null}
        originDescription={null}
        onOpenOrigin={() => {}}
        rightPanelOpen={false}
        panelControls={panelControls}
        onNewThreadInProject={() => {}}
      />
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

const panelControls: PanelLayoutControlsProps = {
  terminalAvailable: true,
  terminalOpen: true,
  terminalShortcutLabel: null,
  threadPanelOpen: false,
  threadPanelPresentation: "inline",
  threadPanelShortcutLabel: null,
  rightPanelAvailable: false,
  rightPanelOpen: false,
  rightPanelShortcutLabel: null,
  onToggleTerminal: () => {},
  onToggleThreadPanel: () => {},
  onToggleRightPanel: () => {},
};

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    persisted.title = "New thread";
    await using screen = await render(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue("New thread");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    openMenu.mockClear();
    const outside = screen.getByText("Outside rename");
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await outside.click();

    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(
        finish === "Enter"
          ? screen.getByRole("button", { name: "Thread actions for Fix login redirect" })
          : outside,
      )
      .toHaveFocus();
    expect(openMenu).not.toHaveBeenCalled();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Thread actions for Another concurrent title" }))
      .toHaveFocus();
    expect(persisted.title).toBe("My edited title");
  },
);

it("moves the thread into the phone's menu while the shell names the Environment", async () => {
  openMenu.mockClear();
  const onOpenThread = vi.fn();
  const onToggleTerminal = vi.fn();
  const parent = { threadId: ThreadId.make("parent"), title: "Plan the release" };
  const phone = (panel: string | null) => (
    <ShellPanel value={panel}>
      <header className="flex h-(--workspace-topbar-height) items-center pr-(--workspace-gutter-end) pl-12">
        <ChatHeader
          activeThreadEnvironmentId={EnvironmentId.make("environment")}
          activeThreadId={ThreadId.make("thread")}
          activeThreadTitle="Fix login redirect"
          isServerThread
          activeProject={null}
          originThreadId={parent.threadId}
          originThreadEnvironmentId={EnvironmentId.make("environment")}
          originTitle={parent.title}
          originDescription="Open parent thread: Plan the release"
          onOpenOrigin={() => onOpenThread(parent.threadId)}
          rightPanelOpen={false}
          onNewThreadInProject={() => {}}
          panelControls={{ ...panelControls, onToggleTerminal }}
        />
      </header>
    </ShellPanel>
  );
  await page.viewport(390, 844);
  await using screen = await render(phone("mark"));
  const title = screen.getByRole("button", { name: "Thread actions for Fix login redirect" });
  await expect.element(screen.getByRole("button", { name: /Sample · Development/ })).toBeVisible();
  await expect.element(title).not.toBeInTheDocument();

  const options = screen.getByRole("button", { name: "Chat options" });
  const sheet = page.getByRole("dialog", { name: "Chat options" });
  const box = options.element().getBoundingClientRect();
  expect([box.width, box.height]).toEqual([44, 44]);

  await options.click();
  await sheet.getByRole("button", { name: "Open parent thread: Plan the release" }).click();
  // Runs once the sheet is gone and the focus is back on its button.
  await vi.waitFor(() => expect(onOpenThread).toHaveBeenCalledWith(parent.threadId));
  await options.click();
  await expect.element(sheet.getByRole("button", { name: "Right panel" })).not.toBeInTheDocument();
  const terminal = sheet.getByRole("button", { name: "Terminal" });
  await expect.element(terminal).toHaveAttribute("aria-pressed", "true");
  await terminal.click();
  await vi.waitFor(() => expect(onToggleTerminal).toHaveBeenCalledOnce());
  await options.click();
  // Opens the real menu a moment after the click, like the app.
  openMenu.mockImplementationOnce(async (_id, position) => {
    await Promise.resolve();
    await showContextMenuFallback([{ id: "rename", label: "Rename thread" }], position);
  });
  await sheet.getByRole("button", { name: "Thread actions for Fix login redirect" }).click();
  await expect.element(page.getByText("Rename thread")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Rename thread")).not.toBeInTheDocument();
  await expect.element(options).toHaveFocus();

  await act(() => thread.rename?.());
  await expect.element(screen.getByRole("textbox", { name: "Thread title" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(options).toHaveFocus();

  await screen.rerender(phone(null));
  await expect.element(title).toBeVisible();
  await expect.element(options).not.toBeInTheDocument();
});

it("does not open the current thread's menu when the parent is right-clicked", async () => {
  openMenu.mockClear();
  await using screen = await render(
    <ChatHeader
      activeThreadEnvironmentId={EnvironmentId.make("environment")}
      activeThreadId={ThreadId.make("thread")}
      activeThreadTitle="Child thread"
      isServerThread
      activeProject={null}
      originTitle="Parent thread"
      originDescription="Open parent thread: Parent thread"
      onOpenOrigin={() => {}}
      originThreadEnvironmentId={EnvironmentId.make("environment")}
      originThreadId={ThreadId.make("parent")}
      rightPanelOpen={false}
      panelControls={panelControls}
    />,
  );
  await screen
    .getByRole("button", { name: "Open parent thread: Parent thread" })
    .click({ button: "right" });
  expect(openMenu).not.toHaveBeenCalledWith("thread", expect.anything());
  expect(openMenu).toHaveBeenLastCalledWith("parent", expect.anything());

  await screen
    .getByRole("button", { name: "Thread actions for Child thread" })
    .click({ button: "right" });
  expect(openMenu).toHaveBeenLastCalledWith("thread", expect.anything());
});
