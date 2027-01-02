import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import { chatKey, type ChatRow } from "./approvals.logic";

type Shell = Pick<EnvironmentThreadShell, "id" | "environmentId" | "title"> & {
  readonly source: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest">;
};

/**
 * The Chats that wait for an answer. What a Chat says of itself names only one thing that it waits
 * for. A permission or a card for a secret may hide a question there, so then `requestsOf` reads the
 * Chat itself. Neither of the two is a question, so alone they bring no Chat here.
 */
export const chatsThatAsk = (
  shells: ReadonlyArray<Shell>,
  requestsOf: (thread: ScopedThreadRef) => PendingThreadRequests | null,
): ReadonlyArray<ChatRow> =>
  shells.flatMap(({ id, environmentId, title, source: { pendingRuntimeRequest: asked } }) => {
    if (asked === null) return [];
    const thread = scopeThreadRef(environmentId, id);
    const createdAt =
      asked.kind === "user_input" && asked.userOnly !== true
        ? DateTime.formatIso(asked.createdAt)
        : requestsOf(thread)
            ?.userInputs.map((question) => question.createdAt)
            .toSorted()
            .at(-1);
    return createdAt === undefined
      ? []
      : [{ kind: "chat", key: chatKey(thread), thread, title, createdAt }];
  });

const same = (a: ChatRow, b: ChatRow | undefined) =>
  a.key === b?.key && a.title === b.title && a.createdAt === b.createdAt;

/** The Chats change with every word of an agent. This changes only with what waits. */
const chatsThatAskAtom = Atom.make((get) =>
  chatsThatAsk(get(environmentThreadShells.threadShellsAtom), (thread) =>
    get(environmentThreadDetails.pendingRequestsAtom(thread)),
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<ChatRow>>(
    (before, after) =>
      before.length === after.length && before.every((row, index) => same(row, after[index])),
  ),
  Atom.withLabel("lazurio:chats-that-ask"),
);

export const useChatsThatAsk = () => useAtomValue(chatsThatAskAtom);
