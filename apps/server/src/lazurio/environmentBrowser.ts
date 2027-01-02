// oxlint-disable effecttsgo/node-builtin-import -- Owns the Playwright connection outside the Effect runtime, as T3's own contexts do.
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts/browserProfile";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { BrowserContext, CDPSession, Download, Page } from "playwright-core";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { ServerBrowserContextsProvider } from "../preview/ServerBrowser.ts";
import { ServerBrowserContexts } from "../preview/ServerBrowserContexts.ts";
import { folders } from "./folder.ts";
import { type HeldTab, HeldTabs, HeldTabsJson } from "./heldTabs.ts";
import { connectToOwnPages, openPages } from "./ownPages.ts";
import { unwatchedWindows } from "./unwatchedWindows.ts";
import { waitingPages } from "./waitingPages.ts";

// Playwright needs its files on disk. createRequire also resolves it from a Node SEA executable.
const requirePlaywright = NodeModule.createRequire(import.meta.url);
const loadPlaywright = () =>
  requirePlaywright("playwright-core") as typeof import("playwright-core");

/** The DevTools of the Environment's browser. Lazurio keeps them on loopback. */
const ENDPOINT = "http://127.0.0.1:9222";
/** The screen that its windows are on. */
const SCREEN = "/tmp/.X11-unix/X1";
/** Off unless the host sets it to 1. */
const STOP_UNWATCHED = process.env.T3CODE_LAZURIO_STOP_UNWATCHED === "1";
/** A window until the panel gives its page a size. */
const WINDOW_SIZE = { width: 1280, height: 900 };
const OPEN_TIMEOUT_MS = 15_000;

type ContextsOptions = ConstructorParameters<typeof ServerBrowserContexts>[0];

const targetIdOf = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  try {
    const { targetInfo } = await session.send("Target.getTargetInfo");
    return targetInfo.targetId;
  } finally {
    await session.detach().catch(Function.constVoid);
  }
};

/** A window of its own for every page, because Chrome draws only the front tab of a window. */
const openWindow = async (context: BrowserContext, session: CDPSession) => {
  const created = session.send("Target.createTarget", {
    url: "about:blank",
    newWindow: true,
    ...WINDOW_SIZE,
  });
  const [page] = await Promise.all([
    context.waitForEvent("page", {
      predicate: async (page) => (await targetIdOf(page)) === (await created).targetId,
      timeout: OPEN_TIMEOUT_MS,
    }),
    created,
  ]);
  return page;
};

/**
 * The browser that the whole Environment shares: its threads, its agents, and the people who watch
 * it in Lazurio's own view. T3's tabs are windows of it, so they have its sign-ins, and nothing here
 * may change what the others see.
 */
const connect = async (endpoint: string, kept: ReadonlySet<string>) => {
  const { browser, showKept } = await connectToOwnPages(endpoint, OPEN_TIMEOUT_MS, kept)
    .then(async ({ transport, showKept }) => ({
      browser: await loadPlaywright().chromium.connectOverCDP(transport, {
        // Leaves the browser's own downloads, focus and media settings alone.
        noDefaults: true,
        timeout: OPEN_TIMEOUT_MS,
      }),
      showKept,
    }))
    .catch((cause: unknown) => {
      throw new Error(
        "The Environment's browser did not answer. It may be starting. Try again in a minute.",
        { cause },
      );
    });
  const [shared] = browser.contexts();
  if (!shared) {
    await browser.close().catch(Function.constVoid);
    throw new Error("The Environment's browser has no window to share.");
  }
  const session = await browser.newBrowserCDPSession();
  shared.newPage = () => openWindow(shared, session);
  // T3 closes an agent's context with its tab. This one stays for everyone else.
  shared.close = async () => {};

  const awaited = new Map<string, (page: Page) => void>();
  shared.on("page", (page) => {
    if (awaited.size === 0) return;
    void targetIdOf(page).then((targetId) => awaited.get(targetId)?.(page), Function.constVoid);
  });
  const ended = new Promise<never>((_, reject) => {
    browser.once("disconnected", () => reject(new Error("The Environment's browser has ended.")));
  });
  ended.catch(Function.constVoid);
  /** Takes over one of the `kept` pages, as it is. It gives nothing when the page has closed. */
  const takeOver = (targetId: string) =>
    Promise.race([
      new Promise<Page | undefined>((resolve) => {
        awaited.set(targetId, resolve);
        showKept(targetId, () => resolve(undefined));
      }),
      ended,
    ]).finally(() => awaited.delete(targetId));
  return { browser, shared, takeOver };
};

/**
 * Holds the file of a download that has just begun. Chrome writes it under the download's GUID, and
 * Lazurio moves it into the person's folder under a free name as soon as it is complete, which a
 * small file is within a millisecond. Names there may be alike, but an open file stays the same one
 * wherever it goes. The result ends the search and gives the file, if there was one.
 */
const holdFile = (path: string) => {
  let file: number | undefined;
  const look = () => {
    for (const name of [`${path}.crdownload`, path]) {
      try {
        const newer = NodeFS.openSync(name, "r");
        // Chrome puts the file in the place of an empty one, and of one that it could not finish.
        if (file !== undefined) NodeFS.closeSync(file);
        file = newer;
        return;
      } catch {
        // Not there yet, or already moved.
      }
    }
  };
  let folder: NodeFS.FSWatcher | undefined;
  try {
    folder = NodeFS.watch(NodePath.dirname(path), (event, name) => {
      if (event === "rename" && name?.startsWith(NodePath.basename(path))) look();
    }).on("error", Function.constVoid);
  } catch {
    // Without its service, Lazurio has no such folder and the browser saves elsewhere.
  }
  look();
  return () => {
    look();
    folder?.close();
    return file;
  };
};

/**
 * The shared browser saves downloads for the person, so Playwright reports none. The page itself
 * still does, and T3 offers a copy of the file in its panel and to the agent.
 */
const offerDownloads = async (page: Page, session: CDPSession, directory: string) => {
  const begun = new Map<
    string,
    { readonly url: string; readonly name: string; readonly file: ReturnType<typeof holdFile> }
  >();
  session.on("Page.downloadWillBegin", ({ guid, url, suggestedFilename: name }) => {
    begun.set(guid, { url, name, file: holdFile(NodePath.join(directory, guid)) });
  });
  session.on("Page.downloadProgress", ({ guid, state, receivedBytes }) => {
    const download = begun.get(guid);
    if (!download || state === "inProgress") return;
    begun.delete(guid);
    const fd = download.file();
    const offered: Pick<Download, "delete" | "failure" | "saveAs" | "suggestedFilename" | "url"> = {
      url: () => download.url,
      suggestedFilename: () => download.name,
      failure: async () => (state === "canceled" ? state : null),
      saveAs: async (path) => {
        if (fd === undefined || NodeFS.fstatSync(fd).size !== receivedBytes)
          throw new Error(`${download.name} is only in the person's Downloads folder.`);
        await NodeFSP.writeFile(
          path,
          NodeFS.createReadStream("", { fd, start: 0, autoClose: false }),
        );
      },
      // The person's own copy stays.
      delete: async () => {
        if (fd !== undefined) NodeFS.closeSync(fd);
      },
    };
    (page as unknown as NodeEvents.EventEmitter).emit("download", offered);
  });
  page.once("close", () => {
    for (const { file } of begun.values()) {
      const fd = file();
      if (fd !== undefined) NodeFS.closeSync(fd);
    }
  });
  await session.send("Page.enable");
};

/** Forgets the open site only. Clearing the browser would sign everyone out of everything. */
const clearCookies = async (session: CDPSession) => {
  const { cookies } = await session.send("Network.getCookies");
  for (const { name, domain, path, partitionKey } of cookies)
    await session.send("Network.deleteCookies", {
      name,
      domain,
      path,
      ...(partitionKey && { partitionKey }),
    });
};

/**
 * A window lays its page out at its own size again when it has shown another tab, such as a link's
 * new one before Lazurio gives that a window. The picture and an agent's screenshots would keep it.
 */
const keepPageSize = async (
  session: CDPSession,
  size: { readonly width: number; readonly height: number },
) => {
  await session.send("Emulation.setVisibleSize", size).catch(Function.constVoid);
};

/**
 * A tab whose page is gone. It says so instead of loading the address again, which could repeat what
 * the agent or the person did there. That is for them to decide.
 */
const withoutPage = (session: PreviewSessionSnapshot): HeldTab => {
  const { navStatus } = session;
  const same =
    navStatus._tag === "Idle" || (navStatus._tag === "LoadFailed" && !navStatus.download);
  return {
    session: {
      ...session,
      canGoBack: false,
      canGoForward: false,
      navStatus: same
        ? navStatus
        : {
            _tag: "LoadFailed",
            url: navStatus.url,
            title: navStatus.title,
            code: -2,
            description: "ERR_BROWSER_CLOSED",
          },
    },
  };
};

class EnvironmentBrowserContexts {
  private readonly options: ContextsOptions;
  private readonly endpoint: string;
  private readonly held: HeldTabs;
  private readonly closeTab: (tab: PreviewSessionSnapshot) => void;
  private readonly drawAll: () => void;
  private readonly own: ServerBrowserContexts;
  private connection: ReturnType<typeof connect> | undefined;

  constructor(
    options: ContextsOptions,
    endpoint: string,
    held: HeldTabs,
    closeTab: (tab: PreviewSessionSnapshot) => void,
    drawAll: () => void,
  ) {
    this.options = options;
    this.endpoint = endpoint;
    this.held = held;
    this.closeTab = closeTab;
    this.drawAll = drawAll;
    // Only for the tabs that a desktop app draws itself.
    this.own = new ServerBrowserContexts(options);
  }

  private connected() {
    if (!this.connection) {
      const connection = connect(this.endpoint, this.held.waiting());
      this.connection = connection;
      const forget = () => {
        if (this.connection === connection) this.connection = undefined;
      };
      void connection.then(({ browser, shared }) => {
        browser.once("disconnected", () => {
          forget();
          this.options.onContextClose?.(shared);
        });
      }, forget);
    }
    return this.connection;
  }

  async contextFor(profileId: string) {
    const { browser, shared } = await this.connected();
    // Profiles would divide the sign-ins that the Environment shares. Only incognito stays apart.
    return profileId === INCOGNITO_BROWSER_PROFILE_ID ? browser.newContext() : shared;
  }

  async keptPage(tab: PreviewSessionSnapshot) {
    const targetId = this.held.waitingFor(tab);
    if (targetId === undefined) return undefined;
    const { takeOver } = await this.connected();
    const page = await takeOver(targetId);
    if (!page) {
      // T3 closes a tab with its page, but it does not know this page yet.
      this.closeTab(tab);
      throw new Error("The page closed before Chat could take it over.");
    }
    return { page, openerTabId: tab.openerTabId, desktopMissed: false };
  }

  async scratchPage() {
    const { browser } = await this.connected();
    const context = await browser.newContext();
    const page = await context.newPage();
    page.once("close", () => void context.close().catch(Function.constVoid));
    await this.held.hold(page);
    return page;
  }

  connectDesktopPage(endpoint: string) {
    return this.own.connectDesktopPage(endpoint);
  }

  async clearProfile(profileId: string) {
    if (profileId === INCOGNITO_BROWSER_PROFILE_ID) return;
    throw new Error("The Environment's browser is shared, so Chat does not clear its data.");
  }

  async close() {
    // Others can work in the pages until the next server starts.
    this.drawAll();
    await this.held.stop();
    await this.own.close();
    // On a browser reached over DevTools this ends only the connection.
    await this.connection?.then(({ browser }) => browser.close()).catch(Function.constVoid);
  }
}

/** Opens T3's browser tabs in the Environment's browser instead of one that T3 starts. */
export const environmentBrowser = Effect.fn("environmentBrowser")(function* ({
  isOpen,
  endpoint = ENDPOINT,
  screen = SCREEN,
  stopUnwatched = STOP_UNWATCHED,
  runtimeDir = process.env.XDG_RUNTIME_DIR,
  // Where Lazurio has the browser write a download until it is complete.
  downloads = NodePath.join(NodeOS.homedir(), "Downloads", ".incoming"),
}: {
  /** Whether a thread may still have tabs. */
  readonly isOpen: (threadId: ThreadId) => Effect.Effect<boolean>;
  readonly endpoint?: string;
  readonly screen?: string;
  /** Whether pages that nobody watches stop drawing. */
  readonly stopUnwatched?: boolean;
  readonly runtimeDir?: string | undefined;
  readonly downloads?: string;
}) {
  const manager = yield* PreviewManager.PreviewManager;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const tabsPath = NodePath.join(stateDir, "server-browser", "lazurio-tabs.json");

  const left = yield* Effect.promise(() =>
    NodeFSP.readFile(tabsPath, "utf8").catch(() => `{"tabs":[]}`),
  ).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(HeldTabsJson)),
    Effect.flatMap(({ tabs }) =>
      Effect.filter(tabs, ({ session }) => isOpen(ThreadId.make(session.threadId))),
    ),
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("could not read which browser tabs were open", { cause }),
        [] as ReadonlyArray<HeldTab>,
      ),
    ),
  );
  const pages = left.length > 0 ? yield* Effect.promise(() => openPages(endpoint)) : undefined;
  const tabs = left.map((tab): HeldTab => {
    const { navStatus } = tab.session;
    const url = pages?.get(tab.targetId ?? "");
    // The browser's own page for an error has nothing to keep.
    if (navStatus._tag === "LoadFailed" || (pages && url === undefined))
      return withoutPage(tab.session);
    // The page went nowhere before the server stopped, and T3 would wait for it forever.
    if (navStatus._tag === "Loading" && url === "about:blank")
      return { ...tab, session: { ...tab.session, navStatus: { _tag: "Idle" } } };
    return tab;
  });
  yield* manager.restore(tabs.map(({ session }) => session));

  const held = new HeldTabs({
    holders: runtimeDir && NodePath.join(runtimeDir, "lazurio-browser", "holders"),
    tabsPath,
    tabs,
  });
  yield* Effect.promise(() => held.write());
  yield* Stream.fromSubscription(yield* manager.subscribeEvents).pipe(
    Stream.runForEach((event) => Effect.sync(() => held.follow(event))),
    Effect.forkScoped,
  );
  // When the whole Environment ends, the browser may do so before this server.
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("SIGINT", held.stop).on("SIGTERM", held.stop)),
    () => Effect.sync(() => process.off("SIGINT", held.stop).off("SIGTERM", held.stop)),
  );

  // Without this folder nobody could say which pages the Environment's agents work in.
  const windows = stopUnwatched && runtimeDir ? unwatchedWindows(screen, runtimeDir) : undefined;

  return {
    create: (options: ContextsOptions) =>
      new EnvironmentBrowserContexts(
        options,
        endpoint,
        held,
        ({ threadId, tabId }) => {
          runFork(manager.close({ threadId: ThreadId.make(threadId), tabId }).pipe(Effect.ignore));
        },
        () => windows?.drawAll(),
      ),
    kept: tabs.filter(({ targetId }) => targetId !== undefined).map(({ session }) => session),
    // T3 calls this once for every tab it opens or takes over. The browser keeps its own permissions.
    grantPreviewPermissions: async (
      _context: BrowserContext,
      page: Page,
      tab: PreviewSessionSnapshot,
    ) => {
      await offerDownloads(page, await held.hold(page, tab), downloads);
    },
    // Sites must keep seeing the browser that people signed in with.
    presentAsChrome: async () => {},
    ...(windows && { pagePainting: windows.pagePainting }),
    clearCookies,
    keepPageSize,
    keepIdle: waitingPages,
  };
});

/** Only a Lazurio Environment has a browser of its own. Elsewhere T3 starts one. */
export const layer = folders
  ? Layer.effect(
      ServerBrowserContextsProvider,
      Effect.gen(function* () {
        const { findThread } = yield* ProjectionStore.ProjectionStoreV2;
        return yield* environmentBrowser({
          isOpen: (threadId) =>
            findThread(threadId).pipe(
              // A new thread is not stored before its first message.
              Effect.map((thread) => !thread?.archivedAt && !thread?.deletedAt),
              Effect.orElseSucceed(() => true),
            ),
        });
      }),
    )
  : Layer.empty;
