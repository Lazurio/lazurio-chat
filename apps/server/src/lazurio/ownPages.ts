// oxlint-disable effecttsgo/global-fetch -- Owns the Playwright connection outside the Effect runtime, as T3's own contexts do.
import type { ConnectOverCDPTransport } from "playwright-core";

/** How long the server's start waits for the browser to say which pages it has. */
const PAGES_TIMEOUT_MS = 5_000;

/** The parts of a DevTools message that say whose page it is about. */
interface Message {
  readonly id?: number;
  readonly sessionId?: string;
  readonly method?: string;
  readonly params?: object;
  readonly result?: { readonly targetId?: string };
  readonly error?: { readonly message: string };
}

/** The browser's news that it attached Playwright to a page or a worker. */
interface Attached extends Message {
  readonly params: {
    readonly sessionId: string;
    readonly targetInfo: {
      readonly targetId: string;
      readonly type: string;
      readonly openerId?: string;
    };
    readonly waitingForDebugger: boolean;
  };
}

/** Its news that a page has closed, or that one of Playwright's other sessions of it has. */
interface Detached extends Message {
  readonly params: { readonly targetId: string };
}

const isAttached = (message: Message): message is Attached =>
  message.method === "Target.attachedToTarget";
const isDetached = (message: Message): message is Detached =>
  message.method === "Target.detachedFromTarget";

/** The address of every page the browser has. It gives nothing when the browser does not say. */
export const openPages = async (
  endpoint: string,
): Promise<ReadonlyMap<string, string> | undefined> => {
  try {
    const response = await fetch(new URL("/json/list", endpoint), {
      signal: AbortSignal.timeout(PAGES_TIMEOUT_MS),
    });
    const targets = (await response.json()) as ReadonlyArray<{ id: string; url: string }>;
    return new Map(targets.map(({ id, url }) => [id, url]));
  } catch (error) {
    // Nobody listens there, so the browser has ended and its pages with it.
    const { code } = ((error as Error).cause ?? {}) as { readonly code?: string };
    return code === "ECONNREFUSED" ? new Map() : undefined;
  }
};

/**
 * A connection to a browser that others use too. It shows Playwright only the pages that Chat opens
 * and the ones that those open, and lets go of any other at once. Playwright alone attaches to every
 * page. One that waits at a dialog would hold up the connection, and any could tell by its console,
 * which gets slower.
 */
export const connectToOwnPages = async (
  endpoint: string,
  timeoutMs: number,
  /** Pages that Chat has open from before. They wait for `showKept`. */
  kept: ReadonlySet<string>,
) => {
  const version = await fetch(new URL("/json/version", endpoint), {
    signal: AbortSignal.timeout(timeoutMs),
  });
  const { webSocketDebuggerUrl } = (await version.json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  const opened = new Promise((resolve) => socket.addEventListener("open", resolve));
  const send = (message: object) => void opened.then(() => socket.send(JSON.stringify(message)));

  const own = new Set<string>();
  /** Requests for a new page. The browser attaches to the page before it answers with its id. */
  const opening = new Set<number>();
  /** Playwright's commands that have no answer yet. */
  const unanswered = new Map<number, Message>();
  const undecided: Array<Attached> = [];
  const waiting = new Map<string, Attached>();
  /** Whom to tell that a page has closed, also one that Playwright does not know yet. */
  const closing = new Map<string, () => void>();
  let lastOrder = 0;

  /** What comes after the answer to a command of ours. */
  const next = new Map<number, () => void>();
  /** A command that is not Playwright's. Its id is below zero, so that the answer ends here. */
  const order = (method: string, params: object, sessionId?: string, then?: () => void) => {
    lastOrder -= 1;
    if (then) next.set(lastOrder, then);
    send({ id: lastOrder, method, params, sessionId });
  };
  // Playwright expects a task of its own for every message.
  const pass = (message: Message) => setImmediate(() => transport.onmessage?.(message));
  const decide = () => {
    for (const message of undecided.splice(0)) {
      const { sessionId, targetInfo, waitingForDebugger } = message.params;
      if (kept.has(targetInfo.targetId)) {
        waiting.set(targetInfo.targetId, message);
      } else if (own.has(targetInfo.targetId) || own.has(targetInfo.openerId ?? "")) {
        own.add(targetInfo.targetId);
        pass(message);
      } else if (opening.size > 0) {
        undecided.push(message);
      } else {
        const letGo = () => order("Target.detachFromTarget", { sessionId });
        // A new worker cannot take the command yet. To let go before it has would drop the command,
        // and the worker would wait forever, with every page that waits for it.
        if (waitingForDebugger) order("Runtime.runIfWaitingForDebugger", {}, sessionId, letGo);
        else letGo();
      }
    }
  };

  const transport: ConnectOverCDPTransport = {
    send: (message: Message) => {
      if (message.method === "Target.createTarget") opening.add(message.id!);
      unanswered.set(message.id!, message);
      send(message);
    },
    close: () => socket.close(),
  };
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data as string) as Message;
    const { id = 0, result } = message;
    if (id < 0) {
      next.get(id)?.();
      next.delete(id);
      return;
    }
    unanswered.delete(id);
    // A frame comes with the session of its page. The browser itself comes only when it is asked for.
    if (
      isAttached(message) &&
      message.sessionId === undefined &&
      message.params.targetInfo.type !== "browser"
    ) {
      undecided.push(message);
      decide();
      return;
    }
    // Another session of a page is one of the session that asked for it.
    if (isDetached(message) && message.sessionId === undefined) {
      const { targetId } = message.params;
      waiting.delete(targetId);
      closing.get(targetId)?.();
    }
    if (opening.delete(id)) {
      if (result?.targetId) own.add(result.targetId);
      // Before the answer, because Playwright then looks for the page.
      decide();
    }
    pass(message);
  });
  /**
   * Answers what is still open before the end. Playwright alone would wait forever for an answer about
   * a page, and so would whoever stops watching one just then, or a server that stops.
   */
  const end = (reason: string) => {
    if (unanswered.size === 0) return transport.onclose?.(reason);
    for (const message of unanswered.values())
      pass({ ...message, error: { message: "The browser has ended." } });
    unanswered.clear();
    setImmediate(end, reason);
  };
  socket.addEventListener("close", ({ reason }) => end(reason));

  /**
   * Shows Playwright one of the kept pages, and says when it has closed or the browser does not have
   * it. Each comes alone, because one that waits at a dialog would hold up the others.
   */
  const showKept = (targetId: string, closed: () => void) => {
    const message = waiting.get(targetId);
    if (!message) return closed();
    waiting.delete(targetId);
    own.add(targetId);
    closing.set(targetId, closed);
    // With its opener, Playwright would report a new popup of that page.
    const { openerId: _, ...targetInfo } = message.params.targetInfo;
    pass({ ...message, params: { ...message.params, targetInfo } });
  };
  return { transport, showKept };
};
