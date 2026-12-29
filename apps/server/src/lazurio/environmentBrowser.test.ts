// oxlint-disable effecttsgo/node-builtin-import -- Runs a real browser and a real site outside the Effect runtime.
import * as NodeFS from "node:fs";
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

/** A site whose title says who is signed in, and whose reports say where they are from. */
const site = Effect.acquireRelease(
  Effect.promise(async () => {
    const together: Array<() => void> = [];
    const server = NodeHttp.createServer((request, response) => {
      const path = request.url!;
      if (path.endsWith("/report.txt")) {
        response.setHeader("content-disposition", "attachment");
        const end = () => response.end(`the report from ${path}`);
        if (path === "/report.txt") return end();
        // Neither of the other two ends before both have begun.
        response.flushHeaders();
        if (together.push(end) === 2) for (const end of together) end();
        return;
      }
      response.setHeader("content-type", "text/html");
      return response.end(
        `<title>${request.headers.cookie ?? "nobody"}</title>
        <a href="/" target="_blank">Next</a>
        <a href="/report.txt">Report</a>
        <a href="/a/report.txt" download>A</a>
        <a href="/b/report.txt" download>B</a>`,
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
  // Lazurio's own service has the browser write a download under its GUID, and moves a complete one
  // into the person's folder under a free name.
  const incoming = NodePath.join(downloads, ".incoming");
  const kept = yield* Queue.unbounded<string>();
  const lazurio = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.connectOverCDP(endpoint, { noDefaults: true })),
    (browser) => Effect.promise(() => browser.close()),
  );
  yield* Effect.promise(async () => {
    lazurio.contexts()[0]!.on("dialog", Function.constVoid);
    const session = await lazurio.newBrowserCDPSession();
    const names = new Map<string, string>();
    session.on("Browser.downloadWillBegin", ({ guid, suggestedFilename }) => {
      names.set(guid, suggestedFilename);
    });
    session.on("Browser.downloadProgress", ({ guid, state }) => {
      if (state !== "completed") return;
      const { name, ext } = NodePath.parse(names.get(guid)!);
      let free = NodePath.join(downloads, `${name}${ext}`);
      for (let copy = 1; NodeFS.existsSync(free); copy += 1)
        free = NodePath.join(downloads, `${name} (${copy})${ext}`);
      NodeFS.renameSync(NodePath.join(incoming, guid), free);
      Queue.offerUnsafe(kept, free);
    });
    await NodeFSP.mkdir(incoming, { recursive: true });
    await session.send("Browser.setDownloadBehavior", {
      behavior: "allowAndName",
      downloadPath: incoming,
      eventsEnabled: true,
    });
    await shared.addCookies(
      [url, other].map((site) => ({ name: "user", value: "shared", url: site })),
    );
  });
  const person = yield* Effect.promise(() => shared.newPage());
  yield* Effect.promise(() => person.goto(url));
  const contexts = environmentBrowser(endpoint, root, incoming);
  const restored: Array<Parameters<typeof contexts.keepPageSize>[1]> = [];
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
          Layer.succeed(ServerBrowser.ServerBrowserContextsProvider, {
            ...contexts,
            keepPageSize: (...page: Parameters<typeof contexts.keepPageSize>) => {
              restored.push(page[1]);
              return contexts.keepPageSize(...page);
            },
          }),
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
    downloads,
    kept,
    restored,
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

/** Someone who watches a tab, from the first picture they get. */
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
    yield* Effect.promise(() => first.promise);
  });

const targetId = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  return (await session.send("Target.getTargetInfo")).targetInfo.targetId;
};

/** What Lazurio reads while `pages` are open in Chat. */
const holding = async (...pages: ReadonlyArray<Page>) => ({
  schema: "lazurio.browser-holder.v1",
  strip: "t3-chat",
  label: "Lazurio Chat",
  tabs: await Promise.all(pages.map(targetId)),
});

/** A question on someone else's page. It stays open until the test answers it. */
const ask = (page: Page) =>
  Effect.promise(async () => {
    const asked = new Promise<Dialog>((resolve) => page.once("dialog", resolve));
    const answer = page.evaluate<boolean>(`confirm("Delete it?")`);
    return { dialog: await asked, answer };
  });

it.live("an agent's tab is a window of the shared browser and ends alone", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const { person, url, other, held } = given;
      const manager = yield* Manager.PreviewManager;
      const [first, page] = yield* withPage(given, asAgent(url));
      expect(first.title).toBe("user=shared");
      yield* Effect.promise(async () => expect(await held()).toEqual(await holding(page)));
      yield* Effect.all(
        [
          manager.close({ threadId, tabId: first.tabId! }),
          Effect.promise(() => page.waitForEvent("close")),
        ],
        { concurrency: 2 },
      );
      expect(person.isClosed()).toBe(false);

      const [second, next] = yield* withPage(given, asAgent(other));
      expect(second.title).toBe("user=shared");
      yield* Effect.promise(async () => expect(await held()).toEqual(await holding(next)));
    }),
  ),
);

it.live("someone else's open dialog holds nothing up, and Chat does not answer it", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const { person, shared, url, other } = given;
      // Chat connects with its first tab, so this one is open before.
      const before = yield* ask(person);
      expect((yield* asAgent(url)).title).toBe("user=shared");
      const after = yield* ask(yield* Effect.promise(() => shared.newPage()));
      expect((yield* asAgent(other)).title).toBe("user=shared");
      // Playwright would have answered both by now, in every page that it is attached to.
      for (const { dialog, answer } of [before, after]) {
        yield* Effect.promise(() => dialog.accept());
        expect(yield* Effect.promise(() => answer)).toBe(true);
      }
    }),
  ),
);

it.live("a page that a tab opens is Chat's too", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const [, page] = yield* withPage(given, asAgent(given.url));
      const [, opened] = yield* withPage(
        given,
        Effect.promise(() => page.click("a[target=_blank]")),
      );
      yield* Effect.promise(async () =>
        expect.poll(given.held, { timeout: 10_000 }).toEqual(await holding(page, opened)),
      );
    }),
  ),
);

it.live("a page keeps its size when its window changes it", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const broker = yield* Broker.PreviewAutomationBroker;
      const [{ tabId }, page] = yield* withPage(given, asAgent(given.url));
      const session = yield* Effect.promise(() => page.context().newCDPSession(page));
      const window = { width: 640, height: 480 };
      const change = Effect.promise(() => session.send("Emulation.setVisibleSize", window));
      const draw = async () => {
        const { data } = await session.send("Page.captureScreenshot", { format: "png" });
        const png = Buffer.from(data, "base64");
        return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
      };
      const drawn = Effect.promise(draw);
      const size = yield* drawn;

      // Nobody watches, so the agent's next step restores it.
      yield* change;
      expect(yield* drawn).toEqual(window);
      yield* broker.invoke({
        scope: agent,
        tabId: tabId!,
        operation: "evaluate",
        input: { expression: "1" },
      });
      expect(yield* drawn).toEqual(size);

      // Someone starts to watch. Chrome says then that it shows the page, and also when the window
      // has shown another tab meanwhile, which a headless one never does.
      given.restored.length = 0;
      yield* watch(tabId!);
      expect(given.restored).toEqual([size]);

      // Without that, a picture of the window's size restores it.
      yield* change;
      yield* Effect.promise(() => expect.poll(draw, { timeout: 10_000 }).toEqual(size));
    }),
  ),
);

/** Clicks on `links` as the one who controls the tab, and gives what the tab then offers. */
const download = (tabId: string, page: Page, links: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const browser = yield* ServerBrowser.ServerBrowser;
    const broker = yield* Broker.PreviewAutomationBroker;
    const viewer = yield* browser.attachViewer({
      threadId,
      tabId,
      canOperate: true,
      maxWidth: 1280,
      maxHeight: 800,
      quality: 70,
    });
    yield* viewer.input({ type: "takeControl" });
    for (const link of links) yield* Effect.promise(() => page.click(`a[href="${link}"]`));
    for (let offered = 0; offered < links.length;)
      if ((yield* Queue.take(viewer.output))._tag === "download") offered += 1;
    const { downloads } = yield* broker.invoke<PreviewAutomationStatus>({
      scope: agent,
      tabId,
      operation: "status",
      input: {},
    });
    return downloads!.map(({ fileName, path, url }) => ({
      link: new URL(url).pathname,
      fileName,
      text: NodeFS.readFileSync(path, "utf8"),
    }));
  });

it.live("a download stays with the person and is offered in the tab", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const link = "/report.txt";
      const text = `the report from ${link}`;
      const others = ["report.txt", "report-private.txt"].map((name) =>
        NodePath.join(given.downloads, name),
      );
      // By its name, size, and age, each of them could be the download.
      for (const other of others) NodeFS.writeFileSync(other, "-".repeat(text.length));
      const { tabId, page } = yield* asPerson(given);
      expect(yield* download(tabId, page, [link])).toEqual([
        { link, fileName: "report.txt", text },
      ]);
      const kept = yield* Queue.take(given.kept);
      expect(others).not.toContain(kept);
      expect(NodeFS.readFileSync(kept, "utf8")).toBe(text);
    }),
  ),
);

it.live("downloads of one name at the same time keep their own contents", () =>
  inEnvironment((given) =>
    Effect.gen(function* () {
      const links = ["/a/report.txt", "/b/report.txt"];
      const { tabId, page } = yield* asPerson(given);
      const offered = yield* download(tabId, page, links);
      expect(offered.toSorted((one, other) => one.link.localeCompare(other.link))).toEqual(
        links.map((link) => ({ link, fileName: "report.txt", text: `the report from ${link}` })),
      );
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
