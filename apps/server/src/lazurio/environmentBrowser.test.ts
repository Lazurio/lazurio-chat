// oxlint-disable effecttsgo/node-builtin-import -- Runs a real browser and a real site outside the Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts/browserProfile";
import type { PreviewAutomationStatus } from "@t3tools/contracts/previewAutomation";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import { chromium, type Dialog, type Page } from "playwright-core";
import { expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Broker from "../mcp/PreviewAutomationBroker.ts";
import * as DesktopChannel from "../preview/DesktopBrowserChannel.ts";
import * as Manager from "../preview/Manager.ts";
import * as PreviewAgentActivity from "../preview/PreviewAgentActivity.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as ServerBrowser from "../preview/ServerBrowser.ts";
import { environmentBrowser } from "./environmentBrowser.ts";

const threadId = ThreadId.make("environment-browser-thread");
const agent = {
  environmentId: EnvironmentId.make("environment-browser"),
  thread: {
    threadId,
    providerSessionId: "agent",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  requestNamespace: "environment-browser",
  capabilities: new Set(["preview"] as const),
  issuedAt: 1,
};

/** A site whose title says who is signed in. */
const site = Effect.acquireRelease(
  Effect.promise(async () => {
    const server = NodeHttp.createServer((request, response) => {
      if (request.url === "/report.txt") {
        response.setHeader("content-disposition", "attachment");
        return response.end("the report");
      }
      response.setHeader("content-type", "text/html");
      return response.end(
        `<title>${request.headers.cookie ?? "nobody"}</title><a href="/report.txt">Report</a>`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as NodeNet.AddressInfo;
    return {
      server,
      // Two sites: cookies do not divide by port.
      url: `http://127.0.0.1:${port}/`,
      other: `http://localhost:${port}/`,
    };
  }),
  ({ server }) => Effect.sync(() => server.close().closeAllConnections()),
);

/** The Environment's browser with someone signed in, and T3's service on top of it. */
const environment = Effect.gen(function* () {
  const { url, other } = yield* site;
  const root = yield* Effect.acquireRelease(
    Effect.promise(() =>
      NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-environment-browser-")),
    ),
    (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
  );
  const profile = NodePath.join(root, "profile");
  const downloads = NodePath.join(root, "Downloads");
  const shared = yield* Effect.acquireRelease(
    Effect.promise(() =>
      chromium.launchPersistentContext(profile, {
        headless: true,
        args: ["--remote-debugging-port=0"],
      }),
    ),
    (context) => Effect.promise(() => context.close()),
  );
  const [port] = (yield* Effect.promise(() =>
    NodeFSP.readFile(NodePath.join(profile, "DevToolsActivePort"), "utf8"),
  )).split("\n");
  const endpoint = `http://127.0.0.1:${port}`;
  // Lazurio's own service has the browser save into the person's folder.
  const lazurio = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.connectOverCDP(endpoint, { noDefaults: true })),
    (browser) => Effect.promise(() => browser.close()),
  );
  yield* Effect.promise(async () => {
    lazurio.contexts()[0]!.on("dialog", Function.constVoid);
    const session = await lazurio.newBrowserCDPSession();
    await session.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: downloads,
    });
    await shared.addCookies(
      [url, other].map((site) => ({ name: "user", value: "shared", url: site })),
    );
  });
  const person = yield* Effect.promise(() => shared.newPage());
  yield* Effect.promise(() => person.goto(url));
  const services = yield* Layer.build(
    ServerBrowser.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Broker.layer,
          Manager.layer,
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getEnvironmentId: Effect.succeed(agent.environmentId),
            getDescriptor: Effect.die("unused descriptor"),
          }),
          PreviewBrowser.layer.pipe(Layer.provide(FetchHttpClient.layer)),
          DesktopChannel.layer,
          PreviewAgentActivity.layer,
          Layer.succeed(
            ServerBrowser.ServerBrowserContextsProvider,
            environmentBrowser(endpoint, root, downloads),
          ),
        ),
      ),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-environment-" })),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  );
  const held = async () => {
    const list = NodePath.join(root, "lazurio-browser", "holders", "t3-chat.json");
    return JSON.parse(await NodeFSP.readFile(list, "utf8")) as unknown;
  };
  yield* Effect.yieldNow;
  return {
    services,
    shared,
    person,
    url,
    other,
    held,
    report: NodePath.join(downloads, "report.txt"),
  };
});

type Given = Effect.Success<typeof environment>;

const inEnvironment = <A, E>(
  test: (
    given: Given,
  ) => Effect.Effect<
    A,
    E,
    | Broker.PreviewAutomationBroker
    | Manager.PreviewManager
    | ServerBrowser.ServerBrowser
    | Scope.Scope
  >,
) =>
  Effect.scoped(
    Effect.flatMap(environment, (given) => Effect.provide(test(given), given.services)),
  );

/** What `opening` returns, and the page that it opened in the shared browser. */
const withPage = <A, E, R>({ shared }: Given, opening: Effect.Effect<A, E, R>) =>
  Effect.all([opening, Effect.promise(() => shared.waitForEvent("page"))], { concurrency: 2 });

const asAgent = (url: string) =>
  Effect.flatMap(Broker.PreviewAutomationBroker, (broker) =>
    broker.invoke<PreviewAutomationStatus>({
      scope: agent,
      operation: "open",
      input: { url, reuseExistingTab: false, show: false },
    }),
  );

/** A person's tab once its page has loaded. */
const asPerson = (given: Given, profileId?: string) =>
  Effect.gen(function* () {
    const manager = yield* Manager.PreviewManager;
    const [{ tabId }, page] = yield* withPage(
      given,
      manager.open({
        threadId,
        url: given.url,
        runtime: "server",
        ...(profileId === undefined ? {} : { profileId }),
      }),
    );
    yield* Effect.promise(() => page.waitForURL(given.url));
    return { tabId, page };
  });

/** Someone who watches a tab, and the first picture they get. */
const watch = (tabId: string) =>
  Effect.gen(function* () {
    const browser = yield* ServerBrowser.ServerBrowser;
    const viewer = yield* browser.attachViewer({
      threadId,
      tabId,
      canOperate: true,
      maxWidth: 1280,
      maxHeight: 800,
      quality: 70,
    });
    const first = Promise.withResolvers<void>();
    yield* Queue.take(viewer.output).pipe(
      Effect.flatMap((output) => {
        if (output._tag !== "frame") return Effect.void;
        first.resolve();
        return output.ack;
      }),
      Effect.forever,
      Effect.forkScoped,
    );
    return { viewer, picture: Effect.promise(() => first.promise) };
  });

const targetId = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  return (await session.send("Target.getTargetInfo")).targetInfo.targetId;
};

it.live("an agent's tab is a window of the shared browser, and nothing else ends with it", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const { person, url, other, held } = given;
      const manager = yield* Manager.PreviewManager;
      const listed = (page: Page) =>
        Effect.promise(async () =>
          expect(await held()).toEqual({
            schema: "lazurio.browser-holder.v1",
            strip: "t3-chat",
            label: "Lazurio Chat",
            tabs: [await targetId(page)],
          }),
        );

      const [first, page] = yield* withPage(given, asAgent(url));
      expect(first.title).toBe("user=shared");
      yield* listed(page);

      // Playwright answers a dialog that nobody listens to, in every page it is attached to.
      const asked = new Promise<Dialog>((resolve) => person.once("dialog", resolve));
      const answer = person.evaluate<boolean>(`confirm("Delete it?")`);
      const dialog = yield* Effect.promise(() => asked);
      yield* Effect.all(
        [
          manager.close({ threadId, tabId: first.tabId! }),
          Effect.promise(() => page.waitForEvent("close")),
        ],
        { concurrency: 2 },
      );

      const [second, next] = yield* withPage(given, asAgent(other));
      expect(second.title).toBe("user=shared");
      yield* listed(next);
      yield* Effect.promise(() => dialog.accept());
      expect(yield* Effect.promise(() => answer)).toBe(true);
    }),
  ),
);

it.live("a page keeps its size after its window has shown another tab", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const broker = yield* Broker.PreviewAutomationBroker;
      const [{ tabId }, page] = yield* withPage(given, asAgent(given.url));
      const session = yield* Effect.promise(() => page.context().newCDPSession(page));
      // What the window does to its page then. A headless one shows no other tab.
      const window = { width: 640, height: 480 };
      const disturb = Effect.promise(() => session.send("Emulation.setVisibleSize", window));
      const drawn = Effect.promise(async () => {
        const { data } = await session.send("Page.captureScreenshot", { format: "png" });
        const png = Buffer.from(data, "base64");
        return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
      });
      const size = yield* drawn;

      // Nobody watches, so the agent's next step restores it.
      yield* disturb;
      expect(yield* drawn).toEqual(window);
      yield* broker.invoke({
        scope: agent,
        tabId: tabId!,
        operation: "evaluate",
        input: { expression: "1" },
      });
      expect(yield* drawn).toEqual(size);

      // For someone who comes back to the tab, the first picture does.
      yield* disturb;
      const { viewer, picture } = yield* watch(tabId!);
      yield* picture;
      expect(yield* drawn).toEqual(size);

      // While someone watches, the wrong picture itself does.
      yield* viewer.input({ type: "takeControl" });
      const widths: Array<number> = [];
      const restored = Promise.withResolvers<void>();
      session.on("Page.screencastFrame", ({ metadata, sessionId }) => {
        void session.send("Page.screencastFrameAck", { sessionId });
        widths.push(metadata.deviceWidth);
        if (widths.includes(window.width) && metadata.deviceWidth === size.width)
          restored.resolve();
      });
      yield* Effect.promise(() => session.send("Page.startScreencast", { format: "jpeg" }));
      yield* disturb;
      yield* Effect.promise(() => restored.promise);
      expect(yield* drawn).toEqual(size);
    }),
  ),
);

it.live("a download stays with the person and is offered in the tab", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const browser = yield* ServerBrowser.ServerBrowser;
      const { tabId, page } = yield* asPerson(given);
      const viewer = yield* browser.attachViewer({
        threadId,
        tabId,
        canOperate: true,
        maxWidth: 1280,
        maxHeight: 800,
        quality: 70,
      });
      yield* viewer.input({ type: "takeControl" });
      yield* Effect.promise(() => page.click("a"));
      let output = yield* Queue.take(viewer.output);
      while (output._tag !== "download") output = yield* Queue.take(viewer.output);
      expect(output).toMatchObject({ fileName: "report.txt", sizeBytes: "the report".length });
      const offered = Option.getOrThrow(
        yield* browser.openDownload({ threadId, tabId, downloadId: output.id }),
      );
      for (const path of [offered.path, given.report])
        expect(yield* Effect.promise(() => NodeFSP.readFile(path, "utf8"))).toBe("the report");
    }),
  ),
);

it.live("clearing cookies signs out of the open site only", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const manager = yield* Manager.PreviewManager;
      const { tabId, page } = yield* asPerson(given);
      yield* Effect.all(
        [
          manager.adjust({ threadId, tabId, clear: "cookies", hardReload: true }),
          Effect.promise(() => page.waitForEvent("load")),
        ],
        { concurrency: 2 },
      );
      expect(yield* Effect.promise(() => page.title())).toBe("nobody");
      expect(yield* Effect.promise(() => given.shared.cookies(given.other))).toHaveLength(1);
    }),
  ),
);

it.live("only incognito stays apart, and no profile's data can be cleared", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const browser = yield* ServerBrowser.ServerBrowser;
      const work = yield* asPerson(given, "profile-work");
      expect(yield* Effect.promise(() => work.page.title())).toBe("user=shared");
      const incognito = yield* asPerson(given, INCOGNITO_BROWSER_PROFILE_ID);
      expect(yield* Effect.promise(() => incognito.page.title())).toBe("nobody");
      yield* browser.clearProfile("default").pipe(Effect.flip);
      expect(yield* Effect.promise(() => given.shared.cookies(given.url))).toHaveLength(1);
    }),
  ),
);
