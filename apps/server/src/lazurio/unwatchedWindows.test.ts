// oxlint-disable effecttsgo/node-builtin-import -- Runs a real browser and a scripted screen outside the Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { type Browser, type CDPSession, chromium, type Dialog, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

import { unwatchedWindows } from "./unwatchedWindows.ts";

const ROOT = 0x100000;
const CLOSED = 0x100001;
const FIRST_ATOM = 300;

/**
 * An X11 screen that has the browser's windows. The browser has no real screen here, so what Chrome
 * reads on a window there, the screen tells the browser over DevTools.
 */
class Screen {
  readonly written: Array<{ readonly window: number; readonly hidden: boolean }> = [];
  /** What happens before the screen hides a window. */
  beforeHiding: () => Promise<void> = async () => {};
  private readonly atoms: Array<string> = [];
  private readonly windows = [CLOSED];
  private readonly server: NodeNet.Server;
  private readonly session: CDPSession;

  constructor(session: CDPSession) {
    this.session = session;
    this.server = NodeNet.createServer((socket) => {
      let received = Buffer.alloc(0);
      let greeted = false;
      let working = Promise.resolve();
      socket.on("error", () => {});
      socket.on("data", (data) => {
        received = Buffer.concat([received, data]);
        if (!greeted) {
          if (received.length < 12) return;
          greeted = true;
          received = received.subarray(12);
          socket.write(this.hello());
        }
        while (received.length >= 4 && received.length >= 4 * received.readUInt16LE(2)) {
          const request = received.subarray(0, 4 * received.readUInt16LE(2));
          received = received.subarray(request.length);
          working = working.then(async () => {
            const answer = await this.answer(request);
            if (answer) socket.write(answer);
          });
        }
      });
    });
  }

  listen(path: string) {
    return new Promise<void>((resolve) => this.server.listen(path, resolve));
  }

  close() {
    this.server.close();
  }

  async show(page: Page) {
    const session = await page.context().newCDPSession(page);
    const { windowId } = await session.send("Browser.getWindowForTarget");
    if (!this.windows.includes(windowId)) this.windows.push(windowId);
    return windowId;
  }

  private hello() {
    const vendor = "Test screen";
    const formats = 2;
    const hello = Buffer.alloc(40 + 12 + 8 * formats + 40);
    hello.writeUInt8(1, 0);
    hello.writeUInt16LE((hello.length - 8) / 4, 6);
    hello.writeUInt16LE(vendor.length, 24);
    hello.writeUInt8(1, 28);
    hello.writeUInt8(formats, 29);
    hello.write(vendor, 40);
    hello.writeUInt32LE(ROOT, 40 + 12 + 8 * formats);
    return hello;
  }

  private async answer(request: Buffer) {
    const answer = Buffer.alloc(32);
    answer.writeUInt8(1, 0);
    switch (request[0]) {
      // InternAtom
      case 16: {
        const name = request.toString("latin1", 8, 8 + request.readUInt16LE(4));
        if (!this.atoms.includes(name)) this.atoms.push(name);
        answer.writeUInt32LE(FIRST_ATOM + this.atoms.indexOf(name), 8);
        return answer;
      }
      // QueryTree
      case 15: {
        const list = Buffer.alloc(4 * this.windows.length);
        this.windows.forEach((window, index) => list.writeUInt32LE(window, 4 * index));
        answer.writeUInt32LE(this.windows.length, 4);
        answer.writeUInt16LE(this.windows.length, 16);
        return Buffer.concat([answer, list]);
      }
      // GetGeometry
      case 14: {
        const windowId = request.readUInt32LE(4);
        // An error, because this one has closed since the list was made.
        if (windowId === CLOSED) return Buffer.alloc(32);
        const { bounds } = await this.session.send("Browser.getWindowBounds", { windowId });
        answer.writeInt16LE(bounds.left ?? 0, 12);
        answer.writeInt16LE(bounds.top ?? 0, 14);
        return answer;
      }
      // ChangeProperty
      case 18: {
        const windowId = request.readUInt32LE(4);
        expect(this.atoms[request.readUInt32LE(8) - FIRST_ATOM]).toBe("_NET_WM_STATE");
        expect(this.atoms[request.readUInt32LE(24) - FIRST_ATOM]).toBe("_NET_WM_STATE_HIDDEN");
        await this.beforeHiding();
        this.written.push({ window: windowId, hidden: true });
        await this.session.send("Browser.setWindowBounds", {
          windowId,
          bounds: { windowState: "minimized" },
        });
        return undefined;
      }
      // DeleteProperty. What makes the window draw here is only the command to the browser.
      case 19:
        this.written.push({ window: request.readUInt32LE(4), hidden: false });
        return undefined;
      // GetInputFocus
      case 43:
        return answer;
      default:
        throw new Error(`The screen does not know the request ${request[0]}.`);
    }
  }
}

let launched: Browser;
let browser: Browser;
let screen: Screen;
let folder: string;
/** Localhost counts as secure, as nearly every site does. */
let secureUrl: string;
let site: NodeHttp.Server;
let socketPath: string;

beforeAll(async () => {
  site = NodeHttp.createServer((_, response) => {
    response.setHeader("content-type", "text/html").end("<title>Site</title><input>");
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  secureUrl = `http://127.0.0.1:${(site.address() as NodeNet.AddressInfo).port}/`;
  launched = await chromium.launch({ headless: true, args: ["--remote-debugging-port=0"] });
  const session = await launched.newBrowserCDPSession();
  const { commandLine } = await session.send("SystemInfo.getInfo");
  const [, profile] = /--user-data-dir=(\S+)/.exec(commandLine)!;
  // The browser writes it a moment after it has started.
  const portFile = NodePath.join(profile!, "DevToolsActivePort");
  const port = await vi.waitFor(
    async () => /^(\d+)\n\/devtools\//.exec(await NodeFSP.readFile(portFile, "utf8"))![1],
    { timeout: 10_000 },
  );
  // As Chat connects to the Environment's browser. Playwright keeps no page visible then.
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
});
afterAll(async () => {
  await browser.close();
  await launched.close();
  site.close();
});

beforeEach(async () => {
  folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-unwatched-"));
  socketPath = NodePath.join(folder, "screen");
  screen = new Screen(await browser.newBrowserCDPSession());
  await screen.listen(socketPath);
});
afterEach(async () => {
  screen.close();
  for (const page of browser.contexts()[0]!.pages()) await page.close();
  await NodeFSP.rm(folder, { recursive: true, force: true });
});

const openPage = async () => {
  const page = await browser.contexts()[0]!.newPage();
  await page.setContent(`<script>
    frames = 0; ticks = 0;
    const draw = () => { frames += 1; requestAnimationFrame(draw); };
    draw();
    setInterval(() => { ticks += 1; }, 20);
  </script>`);
  return { page, window: await screen.show(page) };
};

const visibility = (page: Page) => page.evaluate("document.visibilityState");
const becomes = (page: Page, state: "hidden" | "visible") =>
  expect.poll(() => visibility(page), { timeout: 5_000 }).toBe(state);
/** Waits by the page's own clock, which a stop leaves alone. */
const settled = (page: Page, ms = 300) =>
  page.evaluate(`new Promise((resolve) => setTimeout(resolve, ${ms}))`);

const agentWorksIn = async (page: Page | undefined) => {
  const agents = NodePath.join(folder, "agent-browser");
  await NodeFSP.mkdir(agents, { recursive: true });
  if (!page) return;
  const session = await page.context().newCDPSession(page);
  const { targetId } = (await session.send("Target.getTargetInfo")).targetInfo;
  await NodeFSP.writeFile(NodePath.join(agents, "agent.target"), JSON.stringify({ targetId }));
};

const controlled = async (windows = unwatchedWindows(socketPath, folder)) => {
  const { page, window } = await openPage();
  const paint = (await windows.pagePainting(page))!;
  return { page, window, paint, windows };
};

it("stops only its own page, whose timers go on, and draws again at once", async () => {
  const other = await openPage();
  const { page, window, paint } = await controlled();
  for (let round = 0; round < 3; round += 1) {
    paint(false);
    await becomes(page, "hidden");
    const before = await page.evaluate<{ frames: number; ticks: number }>("({ frames, ticks })");
    await settled(page);
    const after = await page.evaluate<{ frames: number; ticks: number }>("({ frames, ticks })");
    expect(after.frames).toBe(before.frames);
    expect(after.ticks).toBeGreaterThan(before.ticks + 5);
    expect(await visibility(other.page)).toBe("visible");
    paint(true);
    expect(await visibility(page)).toBe("visible");
    await page.evaluate("new Promise((drawn) => requestAnimationFrame(drawn))");
  }
  expect(new Set(screen.written.map((change) => change.window))).toEqual(new Set([window]));
  expect(screen.written.at(-1)).toEqual({ window, hidden: false });
});

it("goes on drawing after someone else takes a picture, until Chat has used the page", async () => {
  const { page, paint } = await controlled();
  paint(false);
  await becomes(page, "hidden");
  const someone = await page.context().newCDPSession(page);
  await someone.send("Page.captureScreenshot");
  await becomes(page, "visible");
  paint(false);
  await settled(page);
  expect(await visibility(page)).toBe("visible");
  paint(true);
  paint(false);
  await becomes(page, "hidden");
});

it("draws as soon as someone uses the page over DevTools, or it loads another", async () => {
  const { page, paint } = await controlled();
  await page.goto(secureUrl);
  const someone = await page.context().newCDPSession(page);
  const move = { type: "mouseMoved", x: 50, y: 50 } as const;
  const uses = [
    () => someone.send("Input.dispatchMouseEvent", move),
    () =>
      someone.send("Input.dispatchMouseEvent", { ...move, type: "mousePressed", button: "left" }),
    () => someone.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", text: "a" }),
  ];
  for (const use of uses) {
    paint(true);
    paint(false);
    await becomes(page, "hidden");
    await settled(page);
    await use();
    await becomes(page, "visible");
  }
  paint(true);
  paint(false);
  await becomes(page, "hidden");
  await page.reload();
  await becomes(page, "visible");
});

it("leaves a page drawing that someone watches in Lazurio's own view", async () => {
  const { page, paint } = await controlled();
  const view = await page.context().newCDPSession(page);
  await view.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  paint(false);
  await expect
    .poll(() => screen.written.at(-1), { timeout: 5_000 })
    .toMatchObject({ hidden: true });
  await expect
    .poll(() => screen.written.at(-1), { timeout: 5_000 })
    .toMatchObject({ hidden: false });
  const { length } = screen.written;
  paint(false);
  await settled(page);
  expect(screen.written).toHaveLength(length);
  expect(await visibility(page)).toBe("visible");
});

it("leaves a page drawing that an agent works in with agent-browser", async () => {
  await agentWorksIn(undefined);
  const { page, paint } = await controlled();
  paint(false);
  await becomes(page, "hidden");
  await agentWorksIn(page);
  await becomes(page, "visible");
  paint(false);
  await settled(page);
  expect(await visibility(page)).toBe("visible");
});

it("lets every page draw when agent-browser is used for the first time", async () => {
  const { page, paint } = await controlled();
  paint(false);
  await becomes(page, "hidden");
  await agentWorksIn(undefined);
  await becomes(page, "visible");
  paint(false);
  await becomes(page, "hidden");
});

it("draws when Chat needs the page while it is being stopped", async () => {
  const { page, paint } = await controlled();
  screen.beforeHiding = async () => {
    paint(true);
    await settled(page);
  };
  paint(false);
  await expect
    .poll(() => screen.written.filter(({ hidden }) => hidden), { timeout: 5_000 })
    .toHaveLength(1);
  await becomes(page, "visible");
  await settled(page);
  expect(await visibility(page)).toBe("visible");
});

it("leaves a page drawing whose scripts do not answer once it has stopped", async () => {
  const { page, paint } = await controlled();
  const question = new Promise<Dialog>((resolve) => page.once("dialog", resolve));
  screen.beforeHiding = async () => {
    void page.evaluate("alert('Still here?')").catch(() => {});
    await question;
  };
  paint(false);
  await expect
    .poll(() => screen.written.slice(-2).map(({ hidden }) => hidden), { timeout: 5_000 })
    .toEqual([true, false]);
  await (await question).accept();
  expect(await visibility(page)).toBe("visible");
  screen.beforeHiding = async () => {};
  paint(false);
  await becomes(page, "hidden");
});

it("leaves a page drawing without a screen that answers", async () => {
  const silent = NodeNet.createServer((socket) => socket.on("error", () => {}));
  const silentPath = NodePath.join(folder, "silent");
  await new Promise<void>((resolve) => silent.listen(silentPath, resolve));
  for (const path of [NodePath.join(folder, "none"), silentPath]) {
    const { page, paint } = await controlled(unwatchedWindows(path, folder));
    paint(false);
    await settled(page, 2_500);
    expect(await visibility(page)).toBe("visible");
    paint(true);
    expect(await visibility(page)).toBe("visible");
  }
  silent.close();
});

it("draws the pages of a server that ends, and those that a crashed one left stopped", async () => {
  const { page, paint, windows } = await controlled();
  paint(false);
  await becomes(page, "hidden");
  windows.drawAll();
  await becomes(page, "visible");
  paint(false);
  await becomes(page, "hidden");
  const next = (await unwatchedWindows(socketPath, folder).pagePainting(page))!;
  expect(await visibility(page)).toBe("visible");
  next(false);
  await becomes(page, "hidden");
});
