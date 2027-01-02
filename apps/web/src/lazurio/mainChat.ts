import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  getShellArrayReplacementIndex,
  replaceShellArrayAt,
} from "@t3tools/client-runtime/state/shell-reducer";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, mSource, msg, onLocaleChange } from "gt-react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironment } from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { environmentServerConfigsAtom, serverEnvironment } from "~/state/server";

type Project = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot" | "archivedAt">;
type Config = Pick<ServerConfig, "lazurioMainChat" | "lazurioManagedFolder">;

const managedProject = <TProject extends Project>(
  { environmentId }: TProject,
  projects: ReadonlyArray<TProject>,
  folder: string | undefined,
) =>
  projects.find(
    (candidate) =>
      candidate.environmentId === environmentId &&
      candidate.workspaceRoot === folder &&
      candidate.archivedAt == null,
  );

/**
 * The project where a thread started from `project` opens. The Environment's main Chat is alone in
 * its project, so there a new thread opens in the managed Folder.
 */
export function newThreadProject<TProject extends Project>(
  project: TProject,
  projects: ReadonlyArray<TProject>,
  config: Config | undefined,
): TProject {
  if (config?.lazurioMainChat?.projectId !== project.id) return project;
  return managedProject(project, projects, config.lazurioManagedFolder) ?? project;
}

/**
 * Where the home page starts its draft when it picked `project`: in a managed Environment only the
 * Folder's project takes one. Null until the Environment with several projects has said which that
 * is, so the page waits for it instead of trying a project that cannot open.
 */
export function homeStartProject<TProject extends Project>(
  project: TProject,
  projects: ReadonlyArray<TProject>,
  config: Config | null,
  phase: EnvironmentConnectionPhase,
): TProject | null {
  if (config === null) {
    // A main Chat's project is listed beside the Folder's, so a lone project needs no waiting.
    const alone = !projects.some(
      (candidate) =>
        candidate.id !== project.id &&
        candidate.environmentId === project.environmentId &&
        candidate.archivedAt == null,
    );
    // A first connection still brings the config. An unreachable Environment does not.
    const pending = phase === "available" || phase === "connecting" || phase === "connected";
    return pending && !alone ? null : project;
  }
  if (config.lazurioManagedFolder === undefined) return project;
  return managedProject(project, projects, config.lazurioManagedFolder) ?? null;
}

export function useHomeStartProject(
  project: EnvironmentProject | null,
  projects: ReadonlyArray<EnvironmentProject>,
): EnvironmentProject | null {
  const environment = useEnvironment(project?.environmentId ?? null);
  if (project === null || environment === null) return project;
  const { serverConfig, connection } = environment;
  return homeStartProject(project, projects, serverConfig, connection.phase);
}

/** The title that the server gives the main Chat. Only a person changes it. */
export const MAIN_CHAT_NAME = msg("Chat Coordinator");

const localizedTitleAtom = Atom.make((get): string => {
  const write = async () => {
    const m = await getMessages();
    get.setSelf(m(MAIN_CHAT_NAME));
  };
  get.addFinalizer(onLocaleChange(() => void write()));
  void write();
  return mSource(MAIN_CHAT_NAME);
}).pipe(Atom.keepAlive, Atom.withLabel("lazurio-main-chat-title"));

const mainChatAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(serverEnvironment.configValueAtom(environmentId))?.lazurioMainChat).pipe(
    Atom.withLabel(`lazurio-main-chat:${environmentId}`),
  ),
);

/** The main Chat as the web shows it: its default title in the user's language, and no group. */
export function presentMainChat(
  thread: OrchestrationV2ThreadShell,
  title: string,
): OrchestrationV2ThreadShell {
  const shown = thread.title === mSource(MAIN_CHAT_NAME) ? title : thread.title;
  return shown === thread.title && !thread.group
    ? thread
    : { ...thread, title: shown, group: null };
}

type Threads = OrchestrationV2ShellSnapshot["threads"];

/** The threads with the main Chat presented, and what they were made from. */
interface PresentedThreads {
  readonly source: Threads;
  readonly title: string;
  readonly threads: Threads;
}

/**
 * Presents the main Chat among `source`. The lists skip most of their work where a list and its
 * rows stay the same objects and one replaced row is recorded, so all three are kept.
 */
export function presentThreads(
  source: Threads,
  mainChatId: ThreadId,
  title: string,
  previous?: PresentedThreads,
): PresentedThreads {
  const last = previous?.title === title ? previous : undefined;
  if (last?.source === source) return last;
  const replaced = last && getShellArrayReplacementIndex(last.source, source);
  if (last && replaced !== undefined) {
    const thread = source[replaced]!;
    const row = thread.id === mainChatId ? presentMainChat(thread, title) : thread;
    return { source, title, threads: replaceShellArrayAt(last.threads, replaced, row) };
  }
  const index = source.findIndex(({ id }) => id === mainChatId);
  const thread = source[index];
  if (thread === undefined) return { source, title, threads: source };
  const row = last?.threads[last.source.indexOf(thread)] ?? presentMainChat(thread, title);
  return { source, title, threads: row === thread ? source : source.with(index, row) };
}

/** The shells of an Environment with its main Chat presented. Every list and title reads them. */
export function presentMainChatIn(
  snapshotAtom: (environmentId: EnvironmentId) => Atom.Atom<OrchestrationV2ShellSnapshot | null>,
) {
  return Atom.family((environmentId: EnvironmentId) => {
    let shown: PresentedThreads | undefined;
    return Atom.make((get) => {
      const snapshot = get(snapshotAtom(environmentId));
      const mainChat = get(mainChatAtom(environmentId));
      if (snapshot === null || mainChat === undefined) return snapshot;
      const title = get(localizedTitleAtom);
      shown = presentThreads(snapshot.threads, mainChat.threadId, title, shown);
      return shown.threads === snapshot.threads
        ? snapshot
        : { ...snapshot, threads: shown.threads };
    }).pipe(Atom.withLabel(`lazurio-main-chat-snapshot:${environmentId}`));
  });
}

/** The projects to offer. The main Chat is alone in its own, so no list shows that one. */
export const withoutMainChatProjects = (
  projectsAtom: Atom.Atom<ReadonlyArray<EnvironmentProject>>,
) =>
  Atom.make((get): ReadonlyArray<EnvironmentProject> => {
    const projects = get(projectsAtom);
    const offered = projects.filter(
      ({ environmentId, id }) => get(mainChatAtom(environmentId))?.projectId !== id,
    );
    return offered.length === projects.length ? projects : offered;
  }).pipe(
    Atom.withEquality<ReadonlyArray<EnvironmentProject>>(arrayElementsEqual),
    Atom.withLabel("lazurio-offered-projects"),
  );

/** The keys of the main Chats, first the one of the `primary` Environment. */
export const mainChatKeys = (
  configs: ReadonlyMap<EnvironmentId, Config>,
  primary: EnvironmentId | null,
): ReadonlyArray<string> =>
  [...configs]
    .flatMap(([environmentId, { lazurioMainChat }]) =>
      lazurioMainChat ? [{ environmentId, threadId: lazurioMainChat.threadId }] : [],
    )
    .toSorted((a, b) => Number(b.environmentId === primary) - Number(a.environmentId === primary))
    .map(scopedThreadKey);

const mainChatKeysAtom = Atom.make((get) =>
  mainChatKeys(get(environmentServerConfigsAtom), get(primaryEnvironmentIdAtom)),
).pipe(
  Atom.withEquality<ReadonlyArray<string>>(arrayElementsEqual),
  Atom.withLabel("lazurio-main-chat-keys"),
);

/** The keys of the Environments' main Chats, first the one of the Environment that serves Chat. */
export const useMainChatKeys = () => useAtomValue(mainChatKeysAtom);

export function useIsMainChat(ref: ScopedThreadRef | null): boolean {
  const keys = useMainChatKeys();
  return ref !== null && keys.includes(scopedThreadKey(ref));
}

const noMainChatAtom = Atom.make(undefined);

/**
 * Whether the thread is Buddy's conversation in the Environment that serves this page. His Control
 * Plane is read from the page's own address, so another Environment's is never asked for.
 */
export function useIsOwnBuddyChat(ref: ScopedThreadRef | null): boolean {
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const mainChat = useAtomValue(ref === null ? noMainChatAtom : mainChatAtom(ref.environmentId));
  return (
    ref !== null &&
    ref.environmentId === primary &&
    mainChat?.buddy === true &&
    mainChat.threadId === ref.threadId
  );
}

/** Whether the project is the main Chat's own. Only that Chat and its side chats work there. */
export function useIsMainChatProject(ref: ScopedProjectRef | null): boolean {
  const mainChat = useAtomValue(ref === null ? noMainChatAtom : mainChatAtom(ref.environmentId));
  return ref !== null && mainChat?.projectId === ref.projectId;
}

export const readIsMainChatKey = (key: string) =>
  appAtomRegistry.get(mainChatKeysAtom).includes(key);

const readIsMainChat = (ref: ScopedThreadRef) => readIsMainChatKey(scopedThreadKey(ref));

/** Takes the main Chats, in the order of `keys`, out of the pinned threads they stand above. */
export function splitMainChats<TThread>(
  pinned: ReadonlyArray<TThread>,
  keys: ReadonlyArray<string>,
  keyOf: (thread: TThread) => string,
): { readonly mainChats: ReadonlyArray<TThread>; readonly pinnedThreads: ReadonlyArray<TThread> } {
  const mainChats = keys.flatMap((key) => pinned.filter((thread) => keyOf(thread) === key));
  return mainChats.length === 0
    ? { mainChats, pinnedThreads: pinned }
    : { mainChats, pinnedThreads: pinned.filter((thread) => !mainChats.includes(thread)) };
}

/** What has no meaning for the main Chat's hidden project, where its side chats work too. */
const PROJECT_ACTIONS: ReadonlySet<string> = new Set(["new-thread-on-branch", "project-settings"]);

/** Also what the server refuses on the main Chat, and a new title, since its name is its own. */
const REFUSED_ACTIONS: ReadonlySet<string> = new Set([
  ...PROJECT_ACTIONS,
  "pin",
  "unpin",
  "settle",
  "unsettle",
  "auto-settle",
  "snooze",
  "unsnooze",
  "group",
  "groups",
  "ungroup",
  "move-workspace",
  "turn-into-project",
  "continue-elsewhere",
  "regenerate-title",
  "archive",
  "delete",
]);

/** Whether the thread is the main Chat and `action`, by its menu id, is not for it. */
export const refusesAction = (ref: ScopedThreadRef, action: string) =>
  REFUSED_ACTIONS.has(action) && readIsMainChat(ref);

/** The menu of a thread, for the main Chat and its side chats with only what they can do. */
export function threadMenuItems<T extends string>(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId">,
  items: ReadonlyArray<ContextMenuItem<T>>,
): ReadonlyArray<ContextMenuItem<T>> {
  const mainChat = appAtomRegistry.get(mainChatAtom(thread.environmentId));
  if (mainChat?.projectId !== thread.projectId) return items;
  return mainChatMenuItems(
    items,
    thread.id === mainChat.threadId ? REFUSED_ACTIONS : PROJECT_ACTIONS,
  );
}

export function mainChatMenuItems<T extends string>(
  items: ReadonlyArray<ContextMenuItem<T>>,
  refused = REFUSED_ACTIONS,
): ReadonlyArray<ContextMenuItem<T>> {
  const kept: Array<ContextMenuItem<T>> = [];
  let separatorBefore = false;
  for (const item of items) {
    separatorBefore ||= item.separatorBefore === true;
    if (refused.has(item.id)) continue;
    const children = item.children && mainChatMenuItems(item.children, refused);
    if (children?.length === 0) continue;
    // One entry left of a submenu needs no submenu.
    const shown =
      children?.length === 1 ? children[0]! : { ...item, ...(children ? { children } : {}) };
    kept.push({ ...shown, separatorBefore: separatorBefore && kept.length > 0 });
    separatorBefore = false;
  }
  return kept;
}
