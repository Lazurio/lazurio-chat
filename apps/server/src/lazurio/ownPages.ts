// oxlint-disable effecttsgo/global-fetch -- Owns the Playwright connection outside the Effect runtime, as T3's own contexts do.
import type { ConnectOverCDPTransport } from "playwright-core";

/** The parts of a DevTools message that say whose page it is about. */
interface Message {
  readonly id?: number;
  readonly sessionId?: string;
  readonly method?: string;
  readonly params?: object;
  readonly result?: { readonly targetId?: string };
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

const isAttached = (message: Message): message is Attached =>
  message.method === "Target.attachedToTarget";

/**
 * A connection to a browser that others use too. It shows Playwright only the pages that Chat opens
 * and the ones that those open, and lets go of any other at once. Playwright alone attaches to every
 * page. One that waits at a dialog would hold up the connection, and any could tell by its console,
 * which gets slower.
 */
export const connectToOwnPages = async (
  endpoint: string,
  timeoutMs: number,
): Promise<ConnectOverCDPTransport> => {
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
  const undecided: Array<Attached> = [];
  let lastOrder = 0;

  /** A command that is not Playwright's. Its id is below zero, so that the answer ends here. */
  const order = (method: string, params: object, sessionId?: string) => {
    lastOrder -= 1;
    send({ id: lastOrder, method, params, sessionId });
  };
  // Playwright expects a task of its own for every message.
  const pass = (message: Message) => setImmediate(() => transport.onmessage?.(message));
  const decide = () => {
    for (const message of undecided.splice(0)) {
      const { sessionId, targetInfo, waitingForDebugger } = message.params;
      if (own.has(targetInfo.targetId) || own.has(targetInfo.openerId ?? "")) {
        own.add(targetInfo.targetId);
        pass(message);
      } else if (opening.size > 0) {
        undecided.push(message);
      } else {
        if (waitingForDebugger) order("Runtime.runIfWaitingForDebugger", {}, sessionId);
        order("Target.detachFromTarget", { sessionId });
      }
    }
  };

  const transport: ConnectOverCDPTransport = {
    send: (message: Message) => {
      if (message.method === "Target.createTarget") opening.add(message.id!);
      send(message);
    },
    close: () => socket.close(),
  };
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data as string) as Message;
    const { id = 0, result } = message;
    if (id < 0) return;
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
    if (opening.delete(id)) {
      if (result?.targetId) own.add(result.targetId);
      // Before the answer, because Playwright then looks for the page.
      decide();
    }
    pass(message);
  });
  socket.addEventListener("close", ({ reason }) => transport.onclose?.(reason));
  return transport;
};
