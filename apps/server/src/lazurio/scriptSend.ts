import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";

/** The label of a `t3 thread send` session with an idempotency key. */
export const SCRIPT_SEND_LABEL = "t3 thread cli, keyed";

/**
 * Every run of the command has its own session, so keyed sends share one request namespace. It and
 * the key below are the earlier Chat's: a send repeated after the raise still runs only once.
 */
export const clientRequestNamespace = (client: {
  readonly sessionId: string;
  readonly label: string | undefined;
  readonly peerLink: boolean;
}) =>
  client.label === SCRIPT_SEND_LABEL && !client.peerLink
    ? "lazurio:agent-cli"
    : `client:${client.sessionId}`;

/** The request id of `key`: another thread or sender under the same key is another send. */
export const scriptSendKey = Effect.fn("Lazurio.scriptSendKey")(function* (
  threadId: string,
  key: string,
) {
  const environment = yield* HostProcess.Environment;
  const text = [
    "thread-send",
    threadId,
    environment.T3CODE_ACTING_SENDER ?? "",
    environment.T3CODE_ACTING_FOR ?? "",
    key,
  ]
    .map((part) => `${part.length}:${part}`)
    .join("");
  const digest = yield* (yield* Digest.Digest)
    .digest(Digest.sha256, new TextEncoder().encode(text))
    .pipe(Effect.orDie);
  return `lazurio-send:${Hex.encode(digest)}`;
});
