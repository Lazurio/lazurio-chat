// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection and sign-in are fake, as in the other tests of the whole app.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ApprovalsError } from "@t3tools/contracts/lazurioApprovals";
import {
  OrchestrationV2DispatchCommandError,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { usePendingUserInputAnswers } from "~/questionAttachments";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  updateThread,
} from "../../test/fakeEnvironment";
import { option, threadThatWaits, type Waits } from "../../test/fakeQuestions";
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
vi.mock("./shellScript", () => ({ loadShell: () => Promise.reject(new Error("No shell")) }));

const STORNO = {
  id: "storno",
  questions: [
    {
      question: "Počítat do exportu i storna?",
      options: [option("Ne, storna vynechat", "stejně jako minule"), option("Ano, i storna")],
    },
  ],
} satisfies Waits;
const MONTH = { id: "month", questions: [{ question: "Za který měsíc?" }] } satisfies Waits;

let github: ReturnType<typeof fakeApprovals>;
let answers: Array<Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>>;
/** What the server says to the next answer, instead of taking it. */
let refuse: string | null;

/** Chats that wait, and a server that takes an answer and then no longer waits for it. */
const start = async (chats: Record<string, ReadonlyArray<Waits>>) => {
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void usePendingUserInputAnswers.setState({}, true));
  stack.defer(() => void useRightPanelStore.setState(useRightPanelStore.getInitialState()));
  await page.viewport(1280, 844);
  stack.defer(() => void vi.restoreAllMocks());
  vi.spyOn(primaryAuth, "resolveInitialServerAuthGateState").mockResolvedValue({
    status: "authenticated",
  });
  const waits = new Map(Object.entries(chats));
  const threads = new Map<string, FakeThread>();
  for (const [name, all] of waits) threads.set(name, threadThatWaits(name, all));
  github = stack.use(fakeApprovals([...threads.values()]));
  answers = [];
  refuse = null;
  const settle = (name: string, id: string) => {
    waits.set(
      name,
      waits.get(name)!.filter((wait) => wait.id !== id),
    );
    updateThread(threadThatWaits(name, waits.get(name)!));
  };
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, (command: OrchestrationV2Command) =>
      Effect.suspend(() => {
        if (command.type !== "runtime-request.respond") return Effect.succeed({ sequence: 1 });
        if (refuse !== null) {
          const message = refuse;
          refuse = null;
          return Effect.fail(
            new OrchestrationV2DispatchCommandError({
              commandId: command.commandId,
              commandType: command.type,
              message,
            }),
          );
        }
        answers.push(command);
        settle(command.threadId, command.requestId);
        return Effect.succeed({ sequence: 1 });
      }),
    ),
  );
  return Object.assign(stack.move(), { settle });
};

const row = (name: string) =>
  page.getByRole("link", { name: new RegExp(`Thread ${name}.*Question · Chat`) });
const detail = (name: string) => page.getByRole("region", { name: `Thread ${name}` });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const entry = (name: string) => expect.element(button(name)).toBeInTheDocument();
const ownAnswer = () => page.getByRole("textbox", { name: "My own answer" });
const keys = () =>
  [...document.querySelectorAll("[data-approval-row]")].map((element) =>
    element.getAttribute("data-approval-row")!,
  );
const chatItem = (name: string) => `chat/${ENVIRONMENT_ID}/${name}`;
const open = async (where: "page" | "panel", beside: string) => {
  const screen = await openApp(where === "page" ? "/approvals" : `/${ENVIRONMENT_ID}/${beside}`);
  if (where === "panel") {
    const ref = scopeThreadRef(ENVIRONMENT_ID, threadThatWaits(beside, []).id);
    await act(() => useRightPanelStore.getState().openScreen(ref, "approvals"));
  }
  return screen;
};

describe("questions of Chats", () => {
  it("wait in the list with what GitHub has, and have a filter", async () => {
    await using _start = await start({ export: [STORNO], quiet: [] });
    await using screen = await openApp("/approvals");
    await expect.element(row("export")).toBeVisible();
    await vi.waitFor(() => expect(keys()).toHaveLength(5));
    expect(keys()).toContain(chatItem("export"));
    await entry("Approvals, 5 waiting");
    await userEvent.click(button("Questions"));
    await vi.waitFor(() => expect(keys()).toEqual([chatItem("export")]));
    expect(screen.router.state.location.search).toEqual({ filter: "questions" });
    await userEvent.click(button("Requests"));
    await vi.waitFor(() => expect(keys()).not.toContain(chatItem("export")));
  });

  it.each([
    ["page", 1280],
    ["page", 390],
    ["panel", 1280],
    ["panel", 390],
  ] as const)("are answered on the %s, %i px, and go everywhere", async (where, width) => {
    await using _start = await start({ export: [STORNO], beside: [] });
    await page.viewport(width, 844);
    await using _screen = await open(where, "beside");
    await userEvent.click(row("export"));
    await expect.element(detail("export").getByText("Počítat do exportu i storna?")).toBeVisible();
    await expect.element(button("Submit answer")).toBeDisabled();
    await userEvent.click(page.getByRole("radio", { name: /Ne, storna vynechat/ }));
    await userEvent.click(button("Submit answer"));
    const result = page.getByText("Your answer is in the Chat, which goes on with it.");
    await expect.element(result).toBeVisible();
    expect(answers).toMatchObject([
      { threadId: "export", requestId: "storno", answers: { q0: "Ne, storna vynechat" } },
    ]);
    expect(document.activeElement?.textContent).toContain("Your answer is in the Chat");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(keys()).not.toContain(chatItem("export"));
  });

  it("go from the list when they are answered in the Chat itself", async () => {
    await using started = await start({ export: [STORNO] });
    await using _screen = await open("panel", "export");
    await entry("Approvals, 5 waiting");
    await userEvent.click(row("export"));
    await expect.element(detail("export").getByText("Počítat do exportu i storna?")).toBeVisible();
    await act(() => started.settle("export", "storno"));
    await expect
      .element(page.getByText("This Chat no longer waits for your answer."))
      .toBeVisible();
    await entry("Approvals, 4 waiting");
    await vi.waitFor(() => expect(keys()).not.toContain(chatItem("export")));
  });

  it("are all there when one Chat asks more, and each is answered by itself", async () => {
    await using _start = await start({ export: [STORNO, MONTH] });
    await using _screen = await openApp(`/approvals?item=${chatItem("export")}`);
    const first = detail("export").getByText("Počítat do exportu i storna?");
    await expect.element(first).toBeVisible();
    await expect.element(detail("export").getByText("Za který měsíc?")).toBeVisible();
    await userEvent.fill(ownAnswer(), "Listopad");
    await userEvent.click(button("Submit answer").last());
    await expect.element(page.getByText("Za který měsíc?")).not.toBeInTheDocument();
    expect(answers).toMatchObject([{ requestId: "month", answers: { q0: "Listopad" } }]);
    await expect.element(first).toBeVisible();
    await entry("Approvals, 5 waiting");
  });

  it("are found behind a permission and a card for a secret, which are not listed", async () => {
    await using _start = await start({
      permission: [{ id: "run", needs: "permission" }],
      secret: [{ id: "token", needs: "secret" }],
      both: [STORNO, { id: "run-too", needs: "permission" }],
      login: [MONTH, { id: "token-too", needs: "secret" }],
    });
    await using _screen = await openApp("/approvals?filter=questions");
    await vi.waitFor(() =>
      expect(keys().toSorted()).toEqual([chatItem("both"), chatItem("login")]),
    );
    await entry("Approvals, 6 waiting");
    await userEvent.click(row("both"));
    await expect.element(detail("both").getByText("Počítat do exportu i storna?")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/token/);
  });

  it("keep the person's own words when they look at a choice, and send only what is chosen", async () => {
    await using _start = await start({ export: [STORNO] });
    await using _screen = await openApp(`/approvals?item=${chatItem("export")}`);
    await userEvent.click(page.getByRole("radio", { name: "My own answer" }));
    await userEvent.fill(ownAnswer(), "Storna zvlášť na druhý list");
    await userEvent.click(page.getByRole("radio", { name: /Ano, i storna/ }));
    await expect.element(ownAnswer()).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("radio", { name: "My own answer" }));
    await expect.element(ownAnswer()).toHaveValue("Storna zvlášť na druhý list");
    await userEvent.click(button("Submit answer"));
    await vi.waitFor(() =>
      expect(answers).toMatchObject([{ answers: { q0: "Storna zvlášť na druhý list" } }]),
    );
  });

  it("take several choices at once", async () => {
    await using _start = await start({
      export: [{ id: "many", questions: [{ ...STORNO.questions[0]!, multiSelect: true }] }],
    });
    await using _screen = await openApp(`/approvals?item=${chatItem("export")}`);
    // An own answer without words is not "none of these".
    await userEvent.click(page.getByRole("checkbox", { name: "My own answer" }));
    await expect.element(button("Submit answer")).toBeDisabled();
    await userEvent.click(page.getByRole("checkbox", { name: /Ne, storna/ }));
    await userEvent.click(page.getByRole("checkbox", { name: /Ano, i storna/ }));
    await userEvent.click(button("Submit answer"));
    await vi.waitFor(() =>
      expect(answers).toMatchObject([
        { answers: { q0: ["Ne, storna vynechat", "Ano, i storna"] } },
      ]),
    );
  });

  it("stay with the answer when the Chat refuses it", async () => {
    await using _start = await start({ export: [STORNO] });
    await using _screen = await openApp(`/approvals?item=${chatItem("export")}`);
    await userEvent.click(page.getByRole("radio", { name: /Ano, i storna/ }));
    refuse = "The question has been answered.";
    await userEvent.click(button("Submit answer"));
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(answers).toEqual([]);
    await expect.element(page.getByRole("radio", { name: /Ano, i storna/ })).toBeChecked();
    await userEvent.click(button("Submit answer"));
    await vi.waitFor(() => expect(answers).toHaveLength(1));
  });

  it("cannot be answered here once the agent stopped listening", async () => {
    await using _start = await start({ export: [{ ...STORNO, live: false }] });
    await using _screen = await openApp(`/approvals?item=${chatItem("export")}`);
    await expect.element(page.getByText(/The agent no longer listens/)).toBeVisible();
    await expect.element(button("Submit answer")).not.toBeInTheDocument();
    await expect.element(page.getByRole("link", { name: "Open chat" })).toBeVisible();
  });

  it("wait also while GitHub does not answer, which the list says", async () => {
    await using _start = await start({ export: [STORNO] });
    github.listFailure = new ApprovalsError({ reason: "signed-out", detail: "Signed out." });
    await using _screen = await openApp("/approvals");
    await expect.element(row("export")).toBeVisible();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await entry("Approvals, 1+ waiting");
    expect(document.body.textContent).not.toContain("You are all done");
  });

  it("share what is written with the Chat beside them", async () => {
    await using _start = await start({ export: [STORNO] });
    await using _screen = await open("panel", "export");
    await userEvent.click(row("export"));
    await userEvent.click(page.getByRole("radio", { name: /Ano, i storna/ }));
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-pending-user-input-options] [aria-pressed="true"]')
          ?.textContent,
      ).toContain("Ano, i storna"),
    );
    await userEvent.click(page.getByRole("radio", { name: "My own answer" }));
    await userEvent.fill(ownAnswer(), "Jen leden");
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="composer-editor"]')?.textContent).toBe(
        "Jen leden",
      ),
    );
    await expect.element(ownAnswer()).toHaveFocus();
  });
});
