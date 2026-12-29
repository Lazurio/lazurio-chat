// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- Owns the Playwright connection outside the Effect runtime, as T3's own contexts do.
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts/browserProfile";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "node:crypto";
import type * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import type { BrowserContext, CDPSession, Download, Page } from "playwright-core";

import { ServerBrowserContextsProvider } from "../preview/ServerBrowser.ts";
import { ServerBrowserContexts } from "../preview/ServerBrowserContexts.ts";
import { folders } from "./folder.ts";

// Playwright needs its files on disk. createRequire also resolves it from a Node SEA executable.
const requirePlaywright = NodeModule.createRequire(import.meta.url);
const loadPlaywright = () =>
  requirePlaywright("playwright-core") as typeof import("playwright-core");

/** The DevTools of the Environment's browser. Lazurio keeps them on loopback. */
const ENDPOINT = "http://127.0.0.1:9222";
/** A window until the panel gives its page a size. */
const WINDOW_SIZE = { width: 1280, height: 900 };
const OPEN_TIMEOUT_MS = 15_000;
/** Lazurio names a finished download a moment after the page has reported its end. */
const KEEP_TIMEOUT_MS = 5_000;
const KEEP_POLL_MS = 100;

/** The name under which Lazurio lists what Chat has open in the shared browser. */
const STRIP = "t3-chat";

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
const connect = async (endpoint: string) => {
  const browser = await loadPlaywright()
    .chromium.connectOverCDP(endpoint, {
      // Leaves the browser's own downloads, focus and media settings alone.
      noDefaults: true,
      isLocal: true,
      timeout: OPEN_TIMEOUT_MS,
    })
    .catch((cause: unknown) => {
      // Playwright waits for every open page, and a page with an open dialog does not answer it.
      throw new Error(
        "The Environment's browser did not answer. It may be starting, or one of its pages may be waiting for an answer to a dialog. Try again in a minute.",
        { cause },
      );
    });
  const [shared] = browser.contexts();
  if (!shared) {
    await browser.close().catch(Function.constVoid);
    throw new Error("The Environment's browser has no window to share.");
  }
  // Playwright answers a dialog that nobody listens to, in every page it is attached to.
  shared.on("dialog", Function.constVoid);
  const session = await browser.newBrowserCDPSession();
  shared.newPage = () => openWindow(shared, session);
  // T3 closes an agent's context with its tab. This one stays for everyone else.
  shared.close = async () => {};
  return { browser, shared };
};

/** The file that Lazurio kept in `directory` for a download that ended just now. */
const keptFile = async (directory: string, suggested: string, size: number) => {
  const { name, ext } = NodePath.parse(suggested.normalize("NFC"));
  const ended = Date.now();
  while (Date.now() < ended + KEEP_TIMEOUT_MS) {
    for (const entry of await NodeFSP.readdir(directory).catch(() => [])) {
      // Another file of that name gets a number: `report (1).pdf`.
      if (!entry.startsWith(name) || !entry.endsWith(ext)) continue;
      const path = NodePath.join(directory, entry);
      const info = await NodeFSP.lstat(path).catch(() => undefined);
      if (info?.isFile() && info.size === size && info.ctimeMs > ended - KEEP_TIMEOUT_MS)
        return path;
    }
    await NodeTimersPromises.setTimeout(KEEP_POLL_MS);
  }
  throw new Error(`The download ${suggested} is not in ${directory}.`);
};

/**
 * The shared browser saves into the person's Downloads folder, so Playwright reports no download.
 * The page itself still does, and T3 offers the file in its panel and to the agent.
 */
const offerDownloads = async (page: Page, directory: string) => {
  const session = await page.context().newCDPSession(page);
  const begun = new Map<string, { readonly url: string; readonly name: string }>();
  session.on("Page.downloadWillBegin", ({ guid, url, suggestedFilename: name }) => {
    begun.set(guid, { url, name });
  });
  session.on("Page.downloadProgress", ({ guid, state, receivedBytes }) => {
    const download = begun.get(guid);
    if (!download || state === "inProgress") return;
    begun.delete(guid);
    const offered: Pick<Download, "delete" | "failure" | "saveAs" | "suggestedFilename" | "url"> = {
      url: () => download.url,
      suggestedFilename: () => download.name,
      failure: async () => (state === "canceled" ? state : null),
      saveAs: async (path) =>
        NodeFSP.copyFile(await keptFile(directory, download.name, receivedBytes), path),
      // The person's own copy stays.
      delete: async () => {},
    };
    (page as unknown as NodeEvents.EventEmitter).emit("download", offered);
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

/** Lists T3's open tabs for Lazurio, which closes a tab of the shared browser that nothing holds. */
class HeldTabs {
  private readonly path: string | undefined;
  private readonly tabs = new Set<string>();
  private written: Promise<void> = Promise.resolve();

  constructor(directory: string | undefined) {
    this.path = directory && NodePath.join(directory, `${STRIP}.json`);
  }

  readonly hold = async (page: Page) => {
    const targetId = await targetIdOf(page);
    this.tabs.add(targetId);
    page.once("close", () => {
      this.tabs.delete(targetId);
      void this.write();
    });
    await this.write();
  };

  /** Also run at the start, so that the tabs of a server that ended without closing them end. */
  write() {
    this.written = this.written.then(() => this.replace()).catch(Function.constVoid);
    return this.written;
  }

  private async replace() {
    if (this.path === undefined) return;
    if (this.tabs.size === 0) return NodeFSP.rm(this.path, { force: true });
    const text = JSON.stringify({
      schema: "lazurio.browser-holder.v1",
      strip: STRIP,
      label: "Lazurio Chat",
      tabs: [...this.tabs],
    });
    await NodeFSP.mkdir(NodePath.dirname(this.path), { recursive: true, mode: 0o700 });
    const next = `${this.path}.${NodeCrypto.randomUUID()}.tmp`;
    await NodeFSP.writeFile(next, `${text}\n`, { mode: 0o600 });
    await NodeFSP.rename(next, this.path);
  }
}

class EnvironmentBrowserContexts {
  private readonly options: ContextsOptions;
  private readonly endpoint: string;
  private readonly held: HeldTabs;
  private readonly own: ServerBrowserContexts;
  private connection: ReturnType<typeof connect> | undefined;

  constructor(options: ContextsOptions, endpoint: string, held: HeldTabs) {
    this.options = options;
    this.endpoint = endpoint;
    this.held = held;
    // Only for the tabs that a desktop app draws itself.
    this.own = new ServerBrowserContexts(options);
  }

  private connected() {
    if (!this.connection) {
      const connection = connect(this.endpoint);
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
    await this.own.close();
    // On a browser reached over DevTools this ends only the connection.
    await this.connection?.then(({ browser }) => browser.close()).catch(Function.constVoid);
  }
}

/** Opens T3's browser tabs in the Environment's browser instead of one that T3 starts. */
export const environmentBrowser = (
  endpoint = ENDPOINT,
  runtimeDir = process.env.XDG_RUNTIME_DIR,
  downloads = NodePath.join(NodeOS.homedir(), "Downloads"),
) => {
  const held = new HeldTabs(runtimeDir && NodePath.join(runtimeDir, "lazurio-browser", "holders"));
  void held.write();
  return {
    create: (options: ContextsOptions) => new EnvironmentBrowserContexts(options, endpoint, held),
    // T3 calls this once for every tab it opens or takes over. The browser keeps its own permissions.
    grantPreviewPermissions: async (_context: BrowserContext, page: Page) => {
      await held.hold(page);
      await offerDownloads(page, downloads);
    },
    // Sites must keep seeing the browser that people signed in with.
    presentAsChrome: async () => {},
    clearCookies,
    keepPageSize,
  };
};

/** Only a Lazurio Environment has a browser of its own. Elsewhere T3 starts one. */
export const layer = folders
  ? Layer.sync(ServerBrowserContextsProvider, () => environmentBrowser())
  : Layer.empty;
