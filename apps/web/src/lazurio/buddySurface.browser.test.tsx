// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection and the page around it are fake, as in the other tests of the whole app.
import type * as Context from "effect/Context";
import {
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The routes load it lazily; importing it here keeps the first transform out of the timeout.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { setHostLocale } from "~/i18n/runtime";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { act, stubGlobal } from "../../test/render";
import { noteServerOrigins } from "./buddyOrigin";
import type * as Protocol from "./buddySurfaceProtocol";
import { __resetBuddyFrameForTests } from "./useBuddyFrame";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The test's own page is framed by the test runner. It stands in for a page of Lazurio here.
const around = vi.hoisted(() => ({ host: null as string | null }));
vi.mock("./buddySurfaceProtocol", async (importOriginal) => ({
  ...(await importOriginal<typeof Protocol>()),
  buddyHostOriginOf: () => around.host,
}));

const HOST = "https://launchpad.example-work.example.lazurio.io";
const CHAT = "https://t3code.example-person.lazurio.io";
const ITEM = {
  runId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  title: null,
} as const;

const buddy = threadWithHistory("buddy", 3);
const other = threadWithHistory("other", 1);

/** Buddy's thread while it waits for the person's answer or approval. */
function asking(kind: "question" | "approval"): FakeThread {
  const at = buddy.items.at(-1)!.updatedAt;
  const id = RuntimeRequestId.make(kind);
  const shared = {
    ...ITEM,
    id: TurnItemId.make(kind),
    threadId: buddy.id,
    nodeId: NodeId.make(kind),
    ordinal: 99,
    status: "waiting" as const,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    requestId: id,
  };
  const item: OrchestrationV2TurnItem =
    kind === "question"
      ? {
          ...shared,
          type: "user_input_request",
          questions: [
            {
              id: "when",
              header: "Termín",
              question: "Kdy to mám poslat?",
              options: [
                { label: "Dnes", description: "Ještě dnes večer" },
                { label: "Zítra", description: "Zítra ráno" },
              ],
              multiSelect: false,
            },
          ],
        }
      : {
          ...shared,
          type: "approval_request",
          requestKind: "command",
          prompt: "git push origin main",
        };
  const request: OrchestrationV2ThreadProjection["runtimeRequests"][number] = {
    id,
    nodeId: NodeId.make(kind),
    providerTurnId: null,
    nativeRequestRef: null,
    kind: kind === "question" ? "user_input" : "command",
    status: "pending",
    responseCapability:
      kind === "question"
        ? { type: "message" }
        : { type: "live", providerSessionId: ProviderSessionId.make("session") },
    createdAt: at,
    resolvedAt: null,
  };
  return { ...buddy, items: [...buddy.items, item], runtimeRequests: [request] };
}

const form = {
  schema: 1,
  title: "Ranní přehled",
  revision: "r1",
  sections: [
    {
      id: "ceka",
      title: "Čeká na vás",
      items: [
        {
          id: "k1",
          kind: "decision",
          title: "Poslat nabídku ještě dnes?",
          contentDigest: "k1-a",
          recommended: "a",
          options: [
            { id: "a", label: "Poslat dnes" },
            { id: "b", label: "Počkat do zítřka" },
          ],
        },
      ],
    },
  ],
};

/** The server's stream of Buddy's Control Plane, with one form. */
class ControlPlaneStream extends EventTarget {
  constructor(readonly url: string) {
    super();
    const data = JSON.stringify({
      threadId: buddy.id,
      attachmentId: "buddy-00000001-0000-4000-8000-000000000001-form",
      title: "Control Plane",
      revision: "r1",
      form,
      lang: "cs",
    });
    setTimeout(() => this.dispatchEvent(new MessageEvent("snapshot", { data })));
  }
  close() {}
}

interface World {
  readonly host?: string | null;
  readonly path?: string;
  readonly thread?: FakeThread;
  readonly controlPlane?: boolean;
  /** Where the page stands, as the server names its addresses. */
  readonly origins?: Parameters<typeof noteServerOrigins>[0];
}

const SMALL = [400, 640] as const;
const LARGE = [1440, 900] as const;
const PHONE = [390, 844] as const;

async function openWindow([width, height]: readonly [number, number], world: World = {}) {
  const { host = HOST, path = "/", thread = buddy, controlPlane = false } = world;
  const origins = world.origins ?? {
    externalOrigin: CHAT,
    lazurioBuddyOrigin: window.location.origin,
  };
  await using stack = new AsyncDisposableStack();
  stack.defer(() => {
    around.host = null;
    noteServerOrigins({});
    __resetBuddyFrameForTests();
    setHostLocale(null);
    useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
    localStorage.clear();
  });
  appAtomRegistry.reset();
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  __resetBuddyFrameForTests();
  around.host = host;
  const sent: Array<Record<string, unknown>> = [];
  // The runner talks to its page the same way.
  const passOn = window.parent.postMessage.bind(window.parent) as (...sent: Array<unknown>) => void;
  const post = vi.spyOn(window.parent, "postMessage").mockImplementation(((
    message: Record<string, unknown>,
    target: unknown,
    ...rest: Array<unknown>
  ) => {
    if (target === HOST) sent.push(message);
    else passOn(message, target, ...rest);
  }) as never);
  stack.defer(() => post.mockRestore());
  const streams: Array<string> = [];
  stack.use(
    stubGlobal("EventSource", function (url: string) {
      streams.push(url);
      return controlPlane
        ? new ControlPlaneStream(url)
        : Object.assign(new EventTarget(), { close() {} });
    } as never),
  );
  await page.viewport(width, height);
  stack.use(
    installFakeEnvironment([thread, other], {
      acceptCommands: true,
      origins,
      managed: {
        lazurioManagedFolder: "/workspace/render",
        lazurioMainChat: { threadId: buddy.id, projectId: PROJECT_ID, buddy: true },
      },
    }),
  );
  // A page asks for these once. Every test after the first would keep the first one's.
  noteServerOrigins(origins);
  const { router } = stack.use(await openApp(path));
  const receive = (message: object) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { v: 1, ...message },
          origin: HOST,
          source: window.parent,
        }),
      );
    });
  const owned = stack.move();
  return {
    router,
    receive,
    sent,
    streams,
    layouts: () =>
      sent.flatMap(({ type, mode }) => (type === "lazurio.buddy.layout" ? [mode] : [])),
    /** The page around the window answers as Lazurio does. */
    shows: async (mode: "panel" | "fullscreen", [w, h]: readonly [number, number]) => {
      await page.viewport(w, h);
      await receive({ type: "lazurio.buddy.layout", mode });
      await receive({ type: "lazurio.buddy.shown", shown: true });
    },
    context: (context: object = {}) =>
      receive({
        type: "lazurio.buddy.context",
        lang: "cs",
        theme: "light",
        environment: { id: "example-work.example", kind: "work", name: "Obchod" },
        organization: { slug: "example", name: "Example" },
        app: "apps",
        page: { path: "/files" },
        guide: null,
        ...context,
      }),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

const composer = page.getByTestId("composer-editor");
const settles = (check: () => void) => vi.waitFor(check, { timeout: 8000 });
const path = (thread: { id: string }) => `/${ENVIRONMENT_ID}/${thread.id}`;
const starts = () =>
  dispatchedCommands().filter(
    (command): command is Extract<OrchestrationV2Command, { type: "message.dispatch" }> =>
      command.type === "message.dispatch",
  );
const fitsWindow = () =>
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
const snapshot = (name: string) =>
  page.screenshot({ path: `__screenshots__/buddySurface/${name}.png` });

it.each([
  ["computer", SMALL, LARGE],
  ["phone", [390, 620], PHONE],
] as const)(
  "shows only Buddy's conversation, small and over the whole screen, on a %s",
  async (name, small, large) => {
    await using buddyWindow = await openWindow(small, { controlPlane: true });
    await expect.element(composer).toBeInTheDocument();
    expect(buddyWindow.router.state.location.pathname).toBe(path(buddy));
    expect(buddyWindow.sent[0]).toEqual({ type: "lazurio.buddy.ready", v: 1 });
    await buddyWindow.shows("panel", small);
    await buddyWindow.context();
    await expect.element(page.getByRole("button", { name: "Na celou obrazovku" })).toBeVisible();

    // No way out of his conversation: no list of Chats, no figure and no panels.
    expect(document.querySelector("[data-app-sidebar], [data-sidebar-control]")).toBeNull();
    expect(document.querySelector("lazurio-buddy, lazurio-tools")).toBeNull();
    expect(document.querySelector("[data-right-panel-toggle]")).toBeNull();
    fitsWindow();
    await snapshot(`${name}-small`);

    await page.getByRole("button", { name: "Na celou obrazovku" }).click();
    expect(buddyWindow.layouts()).toEqual(["fullscreen"]);
    await buddyWindow.shows("fullscreen", large);
    await expect.element(page.getByRole("button", { name: "Zpět do malého okna" })).toBeVisible();
    expect(document.querySelector("[data-right-panel-toggle]")).not.toBeNull();
    fitsWindow();
    await snapshot(`${name}-full`);

    await userEvent.keyboard("{Escape}");
    expect(buddyWindow.layouts()).toEqual(["fullscreen", "panel"]);
    await page.getByRole("button", { name: "Zavřít", exact: true }).click();
    expect(buddyWindow.layouts().at(-1)).toBe("closed");
  },
);

it.each([
  ["computer", SMALL, LARGE],
  ["phone", [390, 620], PHONE],
] as const)(
  "takes the small window to full screen for the Control Plane on a %s",
  async (name, small, large) => {
    await using buddyWindow = await openWindow(small, { controlPlane: true });
    await buddyWindow.shows("panel", small);
    await buddyWindow.context();
    const button = page.getByRole("button", { name: "Control Plane" });
    await expect.element(button).toBeVisible();
    // One button and one stream, though the header of Buddy's Chat has its own elsewhere.
    expect(button.elements()).toHaveLength(1);
    expect(buddyWindow.streams).toHaveLength(1);
    expect(window.innerWidth - button.element().getBoundingClientRect().right).toBeLessThan(24);

    await button.click();
    await settles(() => expect(buddyWindow.layouts()).toEqual(["fullscreen"]));
    await buddyWindow.shows("fullscreen", large);
    await expect.element(page.getByText("Poslat nabídku ještě dnes?").first()).toBeVisible();
    fitsWindow();
    await snapshot(`${name}-control-plane`);

    // Small again it hides the panel, and the button opens it once more.
    await buddyWindow.shows("panel", small);
    await expect.element(page.getByText("Poslat nabídku ještě dnes?")).not.toBeInTheDocument();
    await button.click();
    await settles(() => expect(buddyWindow.layouts()).toEqual(["fullscreen", "fullscreen"]));
  },
);

it("sends the page that the person asks from, until they leave it out", async () => {
  await using buddyWindow = await openWindow(SMALL);
  await buddyWindow.shows("panel", SMALL);
  await buddyWindow.context();
  const chip = page.getByText("Apps /files");
  await expect.element(chip).toBeVisible();

  // A window as narrow as a phone folds the composer until the person writes in it.
  await userEvent.click(document.querySelector("[data-chat-composer-transition-prompt]")!);
  await userEvent.keyboard("Co tu vidíte?{Enter}");
  await settles(() => expect(starts()).toHaveLength(1));
  const [message] = starts();
  expect(message!.text).toMatch(/^Co tu vidíte\?.*\(t3-context:\/\/v1\/lazurio-page\//s);
  expect(message!.context?.records).toEqual([
    expect.objectContaining({
      kind: "lazurio-page",
      label: "Apps /files",
      payload: {
        v: 1,
        environment: { id: "example-work.example", kind: "work", name: "Obchod" },
        organization: { slug: "example", name: "Example" },
        app: "apps",
        page: { path: "/files" },
        window: { kind: "lazurio" },
      },
    }),
  ]);
  // In the sent message it is a chip, not context that T3 cannot show.
  await settles(() => {
    const last = [...document.querySelectorAll("[data-user-message-bubble]")].at(-1);
    expect(last?.textContent).toMatch(/Co tu vidíte\? Apps \/files$/);
  });

  await page.getByRole("button", { name: "Neposílat stránku" }).click();
  await expect
    .element(page.getByRole("button", { name: "Neposílat stránku" }))
    .not.toBeInTheDocument();
  await buddyWindow.context({ page: { path: "/apps" } });
  await expect.element(page.getByText("Apps /apps")).toBeVisible();
});

it.each(["question", "approval"] as const)("lets the person answer his %s", async (kind) => {
  await using buddyWindow = await openWindow(SMALL, { thread: asking(kind) });
  await buddyWindow.shows("panel", SMALL);
  await buddyWindow.context();
  if (kind === "question") {
    await expect.element(page.getByText("Kdy to mám poslat?").first()).toBeVisible();
    await expect.element(page.getByText("Zítra ráno")).toBeVisible();
  } else {
    await expect.element(page.getByText("git push origin main").first()).toBeVisible();
  }
  // The answer carries no page.
  await expect.element(page.getByText("Apps /files")).not.toBeInTheDocument();
  fitsWindow();
  await snapshot(`computer-small-${kind}`);
  const answer =
    kind === "question"
      ? page.getByText("Zítra", { exact: true })
      : page.getByRole("button", { name: /Povolit|Schválit/ }).first();
  await answer.click();
  await settles(() =>
    expect(dispatchedCommands().map(({ type }) => type)).toContain("runtime-request.respond"),
  );
});

it("leads every other address to his conversation", async () => {
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  for (const address of [path(other), "/settings/general", "/usage"]) {
    await using buddyWindow = await openWindow(SMALL, { path: address });
    await expect.element(composer).toBeInTheDocument();
    await settles(() => expect(buddyWindow.router.state.location.pathname).toBe(path(buddy)));
    await expect.element(page.getByText("other: question 0")).not.toBeInTheDocument();
  }
  expect(open).not.toHaveBeenCalled();
});

it("opens in the whole Chat what the person picks outside his conversation", async () => {
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  await using buddyWindow = await openWindow(LARGE);
  await expect.element(composer).toBeInTheDocument();
  await act(() => buddyWindow.router.navigate({ to: "/settings/general" }));
  await settles(() => expect(buddyWindow.router.state.location.pathname).toBe(path(buddy)));
  expect(open).toHaveBeenCalledExactlyOnceWith(
    `${CHAT}/settings/general`,
    "_blank",
    "noopener,noreferrer",
  );
});

it("opens the links of his conversation in new tabs, those to other Chats in the whole Chat", async () => {
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  const text = `[Web](https://example.test/a) a [druhý Chat](${path(other)})`;
  const thread = {
    ...buddy,
    items: buddy.items.map((item) =>
      item === buddy.items.at(-1) && item.type === "assistant_message" ? { ...item, text } : item,
    ),
  };
  await using buddyWindow = await openWindow(LARGE, { thread });
  await page.getByRole("link", { name: "Web" }).click();
  expect(open).toHaveBeenLastCalledWith("https://example.test/a", "_blank", "noopener,noreferrer");
  await page.getByRole("link", { name: "druhý Chat" }).click();
  expect(open).toHaveBeenLastCalledWith(`${CHAT}${path(other)}`, "_blank", "noopener,noreferrer");
  expect(open).toHaveBeenCalledTimes(2);
  expect(buddyWindow.router.state.location.pathname).toBe(path(buddy));
});

it("wears the appearance and speaks the language of the page around it", async () => {
  await using buddyWindow = await openWindow(SMALL);
  const dark = () => document.documentElement.classList.contains("dark");
  await buddyWindow.context({ theme: "dark", lang: "en" });
  await settles(() => expect(dark()).toBe(true));
  await expect.element(page.getByRole("button", { name: "Full screen" })).toBeVisible();
  await buddyWindow.context({ theme: "light" });
  await settles(() => expect(dark()).toBe(false));
  await expect.element(page.getByRole("button", { name: "Na celou obrazovku" })).toBeVisible();
});

it("counts his answers as read only while the page around the window shows it", async () => {
  await using buddyWindow = await openWindow(SMALL);
  await expect.element(composer).toBeInTheDocument();
  const visits = () => dispatchedCommands().filter(({ type }) => type === "thread.visit").length;
  await buddyWindow.receive({ type: "lazurio.buddy.shown", shown: false });
  await buddyWindow.context({ page: { path: "/integrations" } });
  await expect.element(page.getByText("Apps /integrations")).toBeVisible();
  expect(visits()).toBe(0);
  await buddyWindow.receive({ type: "lazurio.buddy.shown", shown: true });
  await settles(() => expect(visits()).toBeGreaterThan(0));
});

it("stays the whole Chat at every other address of the server", async () => {
  for (const origins of [
    {},
    { externalOrigin: window.location.origin },
    { externalOrigin: window.location.origin, lazurioBuddyOrigin: "https://buddy.example.test" },
  ]) {
    await using chat = await openWindow(LARGE, { path: path(buddy), origins, controlPlane: true });
    await expect.element(composer).toBeInTheDocument();
    expect(document.querySelector("[data-app-sidebar]")).not.toBeNull();
    expect(document.querySelector("[data-buddy-window-design]")).toBeNull();
    // Chat never talks to a page around it, and its header has the Control Plane.
    expect(chat.sent).toEqual([]);
    await expect.element(page.getByRole("button", { name: "Control Plane" })).toBeVisible();
    expect(document.querySelector("[data-right-panel-toggle]")).not.toBeNull();
  }
});
