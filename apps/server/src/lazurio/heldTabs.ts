// oxlint-disable effecttsgo/node-builtin-import -- Follows Playwright's pages outside the Effect runtime, as T3's own contexts do.
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts/browserProfile";
import { type PreviewEvent, PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import * as Function from "effect/Function";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { CDPSession, Page } from "playwright-core";

/** The name under which Lazurio lists what Chat has open in the shared browser. */
const STRIP = "t3-chat";

/** A thread's tab, and its page in the shared browser while there is one. */
export const HeldTab = Schema.Struct({
  targetId: Schema.optional(Schema.String),
  session: PreviewSessionSnapshot,
});
export type HeldTab = typeof HeldTab.Type;

/** What a server leaves for the next one. */
export const HeldTabsJson = Schema.fromJsonString(Schema.Struct({ tabs: Schema.Array(HeldTab) }));

type TabKey = Pick<PreviewSessionSnapshot, "threadId" | "tabId">;
const keyOf = ({ threadId, tabId }: TabKey) => `${threadId}\u0000${tabId}`;

/** Tells this process from a later one with the same number. */
const thisServer = () => {
  // The program's name comes before the last bracket and may have spaces of its own.
  const stat = NodeFS.readFileSync("/proc/self/stat", "utf8").split(") ").at(-1)!;
  return { pid: process.pid, start: Number(stat.split(" ")[19]) };
};

/** A file that is only ever replaced as a whole. Nothing to say removes it. */
const fileAt = (path: string) => {
  // An earlier server may have left the file, so the first text is always written.
  let written: string | null | undefined = null;
  return async (text: string | undefined) => {
    if (text === written) return;
    if (text === undefined) {
      await NodeFSP.rm(path, { force: true });
    } else {
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true, mode: 0o700 });
      const next = `${path}.${NodeCrypto.randomUUID()}.tmp`;
      await NodeFSP.writeFile(next, `${text}\n`, { mode: 0o600 });
      await NodeFSP.rename(next, path);
    }
    written = text;
  };
};

/**
 * What Chat has open in the shared browser. Lazurio reads it, because it closes a tab that nobody
 * holds, and so does the next server, which takes over the pages that this one leaves open.
 */
export class HeldTabs {
  /** By target. A page of an earlier server has no session until this one has taken it over. */
  private readonly pages = new Map<string, CDPSession | undefined>();
  private readonly tabs = new Map<string, HeldTab>();
  private readonly writeHolder: ReturnType<typeof fileAt> | undefined;
  private readonly writeTabs: ReturnType<typeof fileAt>;
  private readonly server = thisServer();
  private written: Promise<void> = Promise.resolve();
  private next: Promise<void> | undefined;
  private stopped = false;

  constructor(options: {
    /** Where Lazurio looks for such lists. */
    readonly holders: string | undefined;
    readonly tabsPath: string;
    readonly tabs: ReadonlyArray<HeldTab>;
  }) {
    this.writeHolder = options.holders
      ? fileAt(NodePath.join(options.holders, `${STRIP}.json`))
      : undefined;
    this.writeTabs = fileAt(options.tabsPath);
    for (const tab of options.tabs) {
      this.tabs.set(keyOf(tab.session), tab);
      if (tab.targetId !== undefined) this.pages.set(tab.targetId, undefined);
    }
  }

  /** The pages of an earlier server that this one has not taken over yet. */
  waiting(): ReadonlySet<string> {
    return new Set([...this.pages].filter(([, page]) => !page).map(([targetId]) => targetId));
  }

  /** The one of them that is this tab's. */
  waitingFor(tab: TabKey) {
    const targetId = this.tabs.get(keyOf(tab))?.targetId;
    return targetId !== undefined && this.waiting().has(targetId) ? targetId : undefined;
  }

  /** Lists an open page. Only one with a `tab` is still there for the next server. */
  readonly hold = async (page: Page, tab?: PreviewSessionSnapshot) => {
    const cdp = await page.context().newCDPSession(page);
    const { targetId } = (await cdp.send("Target.getTargetInfo")).targetInfo;
    if (this.stopped) return cdp;
    const key = tab && tab.profileId !== INCOGNITO_BROWSER_PROFILE_ID && keyOf(tab);
    this.pages.set(targetId, cdp);
    // A tab that is known already may have changed since `tab` was read.
    if (key) this.tabs.set(key, { targetId, session: this.tabs.get(key)?.session ?? tab });
    page.once("close", () => {
      if (this.stopped) return;
      this.pages.delete(targetId);
      // After a crash the tab has another page by now.
      if (key && this.tabs.get(key)?.targetId === targetId) this.tabs.delete(key);
      void this.write();
    });
    await this.write();
    return cdp;
  };

  /** Keeps what the next server needs to know about a tab. */
  readonly follow = (event: PreviewEvent) => {
    const key = keyOf(event);
    const tab = this.tabs.get(key);
    if (!tab || this.stopped) return;
    if (event.type === "closed") {
      this.tabs.delete(key);
      // Lazurio then closes a page that this server has not taken over.
      if (tab.targetId !== undefined && !this.pages.get(tab.targetId))
        this.pages.delete(tab.targetId);
    } else {
      this.tabs.set(key, { ...tab, session: sessionAfter(tab.session, event) });
    }
    void this.write();
  };

  /** Writes both lists. What changes while they are written waits for the next time. */
  write() {
    this.next ??= this.written.then(() => {
      this.next = undefined;
      this.written = this.replace().catch(Function.constVoid);
      return this.written;
    });
    return this.next;
  }

  /**
   * Leaves the pages to the next server. From here on they only seem to close, because this server
   * or the whole Environment ends.
   */
  readonly stop = async () => {
    this.stopped = true;
    // The next server could neither see nor answer a dialog that is open now.
    for (const cdp of this.pages.values())
      void cdp?.send("Page.handleJavaScriptDialog", { accept: false }).catch(Function.constVoid);
    await (this.next ?? this.written);
  };

  private async replace() {
    const free = [...this.waiting()];
    await this.writeHolder?.(
      this.pages.size === 0
        ? undefined
        : JSON.stringify({
            schema: "lazurio.browser-holder.v1",
            strip: STRIP,
            label: "Lazurio Chat",
            tabs: [...this.pages.keys()],
            // Nobody works in these through Chat yet, so a person can in Lazurio's own view.
            ...(free.length > 0 && { free }),
            server: this.server,
          }),
    );
    await this.writeTabs(
      this.tabs.size === 0 ? undefined : JSON.stringify({ tabs: [...this.tabs.values()] }),
    );
  }
}

const sessionAfter = (
  session: PreviewSessionSnapshot,
  event: Exclude<PreviewEvent, { readonly type: "closed" }>,
): PreviewSessionSnapshot => {
  if (event.type !== "failed") return event.snapshot;
  const { url, title, code, description, download } = event;
  return {
    ...session,
    navStatus: { _tag: "LoadFailed", url, title, code, description, download },
    canGoBack: event.canGoBack ?? false,
    canGoForward: event.canGoForward ?? false,
    updatedAt: event.createdAt,
  };
};
