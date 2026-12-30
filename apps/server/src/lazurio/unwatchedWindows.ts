// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- Talks to the screen outside the Effect runtime, as T3's own browser contexts do.
import * as Function from "effect/Function";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import type { CDPSession, Page } from "playwright-core";

/** How long the screen or the browser may take for one step. */
const STEP_MS = 2_000;

type Bounds = Awaited<ReturnType<typeof boundsOf>>["bounds"];

interface Place {
  readonly left: number;
  readonly top: number;
}

const boundsOf = (session: CDPSession) => session.send("Browser.getWindowForTarget");

const inTime = async (step: Promise<unknown>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), STEP_MS);
  });
  try {
    return await Promise.race([
      step.then(
        () => true,
        () => false,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** A request of the X11 protocol: its code, the byte beside it, and its 32-bit fields. */
const request = (code: number, detail: number, ...fields: ReadonlyArray<number>) => {
  const bytes = Buffer.alloc(4 + 4 * fields.length);
  bytes.writeUInt8(code, 0);
  bytes.writeUInt8(detail, 1);
  bytes.writeUInt16LE(1 + fields.length, 2);
  fields.forEach((field, index) => bytes.writeUInt32LE(field, 4 + 4 * index));
  return bytes;
};

/** Runs `use` on a connection to the screen. Every message that it asks with has one answer. */
const onScreen = async <A>(
  socketPath: string,
  use: (ask: (request: Buffer) => Promise<Buffer>, root: number) => Promise<A>,
) => {
  const socket = NodeNet.connect(socketPath);
  const answers: Array<PromiseWithResolvers<Buffer>> = [];
  let failure: Error | undefined;
  const fail = (cause: Error) => {
    failure ??= cause;
    for (const answer of answers.splice(0)) answer.reject(failure);
    socket.destroy();
  };
  const ask = (message: Buffer) => {
    const answer = Promise.withResolvers<Buffer>();
    if (failure) answer.reject(failure);
    else answers.push(answer);
    socket.write(message);
    return answer.promise;
  };
  let received = Buffer.alloc(0);
  let greeted = false;
  socket.on("data", (data) => {
    received = Buffer.concat([received, data]);
    while (received.length >= (greeted ? 32 : 8)) {
      const kind = received[0];
      const refused = new Error("The screen refused.");
      if (!greeted && kind !== 1) return fail(refused);
      // Everything else that nobody asked for is an event, which has no further length.
      const size = !greeted
        ? 8 + 4 * received.readUInt16LE(6)
        : kind === 1
          ? 32 + 4 * received.readUInt32LE(4)
          : 32;
      if (received.length < size) return;
      if (kind === 0) answers.shift()?.reject(refused);
      else if (kind === 1) answers.shift()?.resolve(received.subarray(0, size));
      greeted = true;
      received = received.subarray(size);
    }
  });
  socket.on("error", fail).on("close", () => fail(new Error("The screen has ended.")));
  const timer = setTimeout(() => fail(new Error("The screen does not answer.")), STEP_MS);
  try {
    // Little endian, version 11.0, and no password, because the Environment's screen has none.
    const hello = await ask(Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const vendor = Math.ceil(hello.readUInt16LE(24) / 4) * 4;
    return await use(ask, hello.readUInt32LE(40 + vendor + 8 * hello[29]!));
  } finally {
    clearTimeout(timer);
    fail(new Error("Done."));
  }
};

/** The windows whose upper left corner is exactly there. */
const windowsAt = (socketPath: string, { left, top }: Place) =>
  onScreen(socketPath, async (ask, root) => {
    const tree = await ask(request(15, 0, root));
    const windows = Array.from({ length: tree.readUInt16LE(16) }, (_, index) =>
      tree.readUInt32LE(32 + 4 * index),
    );
    const places = await Promise.all(
      windows.map((window) =>
        // It may have closed since.
        ask(request(14, 0, window)).catch(() => undefined),
      ),
    );
    return windows.filter((_, index) => {
      const place = places[index];
      return place?.readInt16LE(12) === left && place.readInt16LE(14) === top;
    });
  });

/**
 * Writes on a window that it is minimized, which Chrome believes and stops drawing, or takes that
 * back. A window manager would write the same, but the Environment's screen has none.
 */
const setHidden = (socketPath: string, window: number, hidden: boolean) =>
  onScreen(socketPath, async (ask) => {
    const atom = async (name: string) => {
      const bytes = Buffer.alloc(8 + Math.ceil(name.length / 4) * 4);
      bytes.writeUInt8(16, 0);
      bytes.writeUInt16LE(bytes.length / 4, 2);
      bytes.writeUInt16LE(name.length, 4);
      bytes.write(name, 8, "latin1");
      return (await ask(bytes)).readUInt32LE(8);
    };
    const [state, value] = await Promise.all([atom("_NET_WM_STATE"), atom("_NET_WM_STATE_HIDDEN")]);
    const ATOM = 4;
    const change = hidden
      ? request(18, 0, window, state, ATOM, 32, 1, value)
      : request(19, 0, window, state);
    // The change has no answer of its own. The one to a question after it says that it is done.
    await ask(Buffer.concat([change, request(43, 0)]));
  });

/**
 * The pages that agents work in with agent-browser. It writes the page of each of its sessions into
 * a file, before the first thing it does there. Input would wait there for a picture.
 */
class AgentPages {
  private readonly runtimeDir: string;
  private readonly folder: string;
  private watcher: NodeFS.FSWatcher | undefined;
  private readonly waiting = new Map<string, () => void>();

  constructor(runtimeDir: string) {
    this.runtimeDir = runtimeDir;
    this.folder = NodePath.join(runtimeDir, "agent-browser");
  }

  /** Calls `taken` when an agent takes the page. It gives nothing when one has it already. */
  async watch(targetId: string, taken: () => void) {
    this.watcher ??= this.follow();
    let free = false;
    this.waiting.set(targetId, taken);
    try {
      free = !(await this.pages()).has(targetId);
    } finally {
      if (!free) this.waiting.delete(targetId);
    }
    return free ? () => void this.waiting.delete(targetId) : undefined;
  }

  private follow() {
    const check = () =>
      void this.pages().then(
        (pages) => {
          for (const [targetId, taken] of this.waiting) if (pages.has(targetId)) taken();
        },
        () => this.takeAll(),
      );
    let watcher: NodeFS.FSWatcher;
    try {
      watcher = NodeFS.watch(this.folder, (_, name) => {
        if (!name || name.endsWith(".target")) check();
      });
    } catch {
      // No agent has used it since the start of the Environment.
      watcher = NodeFS.watch(this.runtimeDir, (_, name) => {
        if (!name || name === "agent-browser") this.takeAll();
      });
    }
    return watcher.on("error", () => this.takeAll()).unref();
  }

  /** Nobody can say any more which pages the agents have. The next `watch` looks again. */
  private takeAll() {
    this.watcher?.close();
    this.watcher = undefined;
    for (const taken of this.waiting.values()) taken();
  }

  private async pages() {
    const missing = (cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return undefined;
      throw cause;
    };
    const names = (await NodeFSP.readdir(this.folder).catch(missing)) ?? [];
    const texts = await Promise.all(
      names
        .filter((name) => name.endsWith(".target"))
        .map((name) => NodeFSP.readFile(NodePath.join(this.folder, name), "utf8").catch(missing)),
    );
    return new Set(
      texts.flatMap((text) => {
        if (text === undefined) return [];
        const { targetId } = JSON.parse(text) as { readonly targetId?: string };
        return targetId === undefined ? [] : [targetId.toUpperCase()];
      }),
    );
  }
}

/** The world of `TELLS_OF_INPUT`, which the page cannot see, and what the script calls there. */
const INPUT_WORLD = "lazurio-chat-input";
const INPUT_BINDING = "lazurioChatInput";
/**
 * Runs in a stopped page and says when someone uses it over DevTools. A mouse move waits for a
 * picture, and only `pointerrawupdate` comes before that. It is only there on a secure origin. Once
 * the page draws, nothing of this is left in it.
 */
const TELLS_OF_INPUT = `if (document.visibilityState === "hidden") {
  const listening = new AbortController();
  const { signal } = listening;
  for (const type of ["pointerrawupdate", "pointerdown", "keydown"])
    addEventListener(type, () => ${INPUT_BINDING}(""), { capture: true, passive: true, signal });
  document.addEventListener("visibilitychange", () => listening.abort(), { signal });
}`;

/**
 * Stops and starts the drawing of pages whose windows are on the Environment's screen, in place of
 * T3's `pagePainting`. A page stops only while nobody at all looks at it. Chrome says at once when
 * someone else does, and the page then goes on drawing until Chat has used it again. Whatever does
 * not go as expected leaves the page drawing.
 */
export const unwatchedWindows = (screen: string, runtimeDir: string) => {
  const agents = new AgentPages(runtimeDir);
  /** How to make each stopped page draw. */
  const stoppedPages = new Set<() => void>();
  let lastPlace = 0;
  /** One search at a time, so that no two windows are at the same place. */
  let searching: Promise<unknown> = Promise.resolve();

  const controlOf = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page);
    const { targetId } = (await cdp.send("Target.getTargetInfo")).targetInfo;
    const setWindow = (windowId: number, bounds: Partial<Place> & { windowState?: "normal" }) =>
      cdp.send("Browser.setWindowBounds", { windowId, bounds });
    const emulateFocus = (enabled: boolean) =>
      cdp.send("Emulation.setFocusEmulationEnabled", { enabled });

    const windowAt = async (place: Place) => {
      const [window, another] = await windowsAt(screen, place);
      if (another !== undefined) throw new Error("Two windows are at the same place.");
      return window;
    };
    /** Finds the page's own window by moving it to where no other one is. */
    const find = async (windowId: number, { windowState, left, top }: Bounds) => {
      let window: number | undefined;
      if (windowState === "minimized") {
        // It does not move until what a server that crashed wrote on it is gone. That server has
        // moved it already.
        window = await windowAt({ left: left ?? 0, top: top ?? 0 });
      } else {
        let place: Place;
        do {
          lastPlace = (lastPlace % 500) + 1;
          place = { left: lastPlace, top: 40 };
        } while ((await windowsAt(screen, place)).length > 0);
        await setWindow(windowId, place);
        const deadline = Date.now() + STEP_MS;
        while (window === undefined && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          window = await windowAt(place);
        }
      }
      if (window === undefined) throw new Error("The page's window is not on the screen.");
      return window;
    };

    /** Chat needs the page. */
    let needed = true;
    /** Someone else has looked at the page since Chat last needed it. */
    let shared = false;
    let own: { readonly windowId: number; readonly window: number } | undefined;
    let stopping = false;
    let stopped = false;
    /** Its window says that it is minimized, or will in a moment. */
    let hidden = false;
    let release: (() => void) | undefined;
    /** The `TELLS_OF_INPUT` of this stop. */
    let script: string | undefined;

    let visible: boolean | undefined;
    let visibilityChanged: () => void = Function.constVoid;
    cdp.on("Page.screencastVisibilityChanged", (event) => {
      visible = event.visible;
      visibilityChanged();
      // Lazurio's own view makes a page visible, and so does whoever takes a picture of it.
      if (visible) share();
    });
    cdp.on("Runtime.bindingCalled", ({ name }) => {
      if (name === INPUT_BINDING) share();
    });
    const share = () => {
      if (!stopped) return;
      shared = true;
      draw();
    };
    const becomes = (wanted: boolean) =>
      inTime(
        new Promise<void>((resolve) => {
          visibilityChanged = () => {
            if (visible === wanted) resolve();
          };
          visibilityChanged();
        }),
      );

    let written: Promise<void> = Promise.resolve();
    const write = (window: number, hide: boolean) => {
      written = written.catch(Function.constVoid).then(() => setHidden(screen, window, hide));
      return written;
    };

    const draw = () => {
      stopped = false;
      stoppedPages.delete(draw);
      release?.();
      release = undefined;
      void cdp.send("Page.stopScreencast").catch(Function.constVoid);
      if (script !== undefined) {
        const identifier = script;
        script = undefined;
        void cdp
          .send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
          .catch(Function.constVoid);
      }
      if (!hidden || !own) return;
      hidden = false;
      // Either of the two is enough. The first leaves at once and needs no screen.
      void setWindow(own.windowId, { windowState: "normal" }).catch(Function.constVoid);
      void write(own.window, false).catch(Function.constVoid);
    };

    const stop = async () => {
      const { windowId, bounds } = await boundsOf(cdp);
      // A window that drew again without the screen's help still calls itself minimized.
      if (bounds.windowState !== "normal" && bounds.windowState !== "minimized") return;
      if (own?.windowId !== windowId) {
        const search = searching.catch(Function.constVoid).then(() => find(windowId, bounds));
        searching = search;
        own = { windowId, window: await search };
      }
      await write(own.window, false);
      release = await agents.watch(targetId, draw);
      if (!release || needed) return;
      await emulateFocus(false);
      // Nobody gets these pictures. With them, Chrome says whether the page is visible.
      visible = undefined;
      await cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: 1,
        maxWidth: 1,
        maxHeight: 1,
      });
      // Behind another tab of its window it does not draw, and the window is not only its own.
      if (!(await becomes(true)) || needed || !release) return;
      stoppedPages.add(draw);
      hidden = true;
      await write(own.window, true).finally(() => {
        // Chrome may read it only after a `draw` that came meanwhile.
        hidden = true;
      });
      stopped = await becomes(false);
      // Someone already looks at it.
      if (!stopped) shared = true;
      const listens = cdp
        .send("Page.addScriptToEvaluateOnNewDocument", {
          source: TELLS_OF_INPUT,
          worldName: INPUT_WORLD,
          runImmediately: true,
        })
        .then(({ identifier }) => {
          script = identifier;
        });
      // Chrome can hide a window in the middle of a frame. The scripts of its page then wait for the
      // end of that frame until the window draws again.
      const goOn = page.frames().map((frame) => frame.evaluate("0"));
      if (!(await inTime(Promise.all([listens, ...goOn])))) stopped = false;
    };

    // Playwright has done so on its own session already, so the page notices nothing new.
    await cdp.send("Runtime.enable");
    await cdp.send("Runtime.addBinding", {
      name: INPUT_BINDING,
      executionContextName: INPUT_WORLD,
    });
    // The server that stopped this page has ended.
    const { windowId, bounds } = await boundsOf(cdp);
    if (bounds.windowState === "minimized") await setWindow(windowId, { windowState: "normal" });
    page.once("close", () => release?.());
    page.on("framenavigated", (frame) => {
      // A new page may need a picture before it is ready, and tells of a mouse move only then.
      if (frame === page.mainFrame() && release) draw();
    });

    return (painting: boolean) => {
      needed = painting;
      if (painting) {
        shared = false;
        draw();
        void emulateFocus(true).catch(Function.constVoid);
        return;
      }
      if (shared || stopping || stopped) return;
      stopping = true;
      void stop()
        .catch(() => {
          stopped = false;
        })
        .then(() => {
          stopping = false;
          if (!stopped || !release || needed) draw();
        });
    };
  };

  return {
    /** A page that it cannot stop goes on drawing. */
    pagePainting: (page: Page) => controlOf(page).catch(() => undefined),
    /** For whoever looks at the pages while no server runs. */
    drawAll: () => {
      for (const draw of stoppedPages) draw();
    },
  };
};
