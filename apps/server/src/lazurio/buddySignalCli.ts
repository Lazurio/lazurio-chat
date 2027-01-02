import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "../cli/config.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { BUDDY_SIGNAL_ROUTE, SIGNAL_HEARTBEAT } from "./buddySignal.ts";

/** Why there is no sign, by the code that the Platform reads. */
export class BuddySignalError extends Schema.TaggedError<BuddySignalError>()("BuddySignalError", {
  code: Schema.Literals(["server_not_running", "not_buddy", "unavailable", "connection_lost"]),
  message: Schema.String,
}) {}
const isBuddySignalError = Schema.is(BuddySignalError);
const fail = (code: BuddySignalError["code"], message: string) =>
  Effect.fail(new BuddySignalError({ code, message }));

const UNREADABLE = "Buddy's sign could not be read.";
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const SESSION_TTL = Duration.hours(1);
const RECONNECT = [1, 2, 5, 10, 30].map((seconds) => Duration.seconds(seconds));

/** Hands each line of one connection to `use`, until it ends. */
const connect = Effect.fn("cli.lazurio.buddySignal.connect")(
  function* (
    config: ServerConfig.ServerConfig["Service"],
    use: (lines: Stream.Stream<string, BuddySignalError>) => Effect.Effect<void, BuddySignalError>,
  ) {
    const live = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(live)) return yield* fail("server_not_running", "T3 Code is not running.");
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* Effect.acquireRelease(
      auth.issueSession({
        scopes: [AuthOrchestrationReadScope],
        subject: "cli",
        label: "t3 cli",
        ttl: SESSION_TTL,
      }),
      ({ sessionId }) => auth.revokeSession(sessionId).pipe(Effect.ignore({ log: true })),
    );
    const response = yield* (yield* HttpClient.HttpClient).execute(
      HttpClientRequest.get(new URL(BUDDY_SIGNAL_ROUTE, live.value.origin).href).pipe(
        HttpClientRequest.bearerToken(session.token),
      ),
    );
    if (response.status === 404)
      return yield* fail("not_buddy", "This Environment has no Buddy in T3 Code.");
    if (response.status !== 200)
      return yield* fail("unavailable", `T3 Code answered HTTP ${response.status}.`);
    yield* use(
      response.stream.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        // A server that is gone without a word leaves the connection open.
        Stream.timeout(Duration.times(SIGNAL_HEARTBEAT, 3)),
        Stream.filter((line) => line !== ""),
        Stream.mapError(
          () =>
            new BuddySignalError({ code: "connection_lost", message: "T3 Code ended the stream." }),
        ),
      ),
    );
  },
  Effect.scoped,
  Effect.mapError((error) =>
    isBuddySignalError(error)
      ? error
      : new BuddySignalError({ code: "unavailable", message: UNREADABLE }),
  ),
);

type Connect<R> = (
  use: (lines: Stream.Stream<string, BuddySignalError>) => Effect.Effect<void, BuddySignalError>,
) => Effect.Effect<void, BuddySignalError, R>;

/**
 * Prints the sign and then each change. While it cannot be read it says `unavailable`, never an old
 * state, and connects again. Only a server without Buddy ends it.
 */
export const followBuddySignal = Effect.fn("cli.lazurio.buddySignal.follow")(function* <R>(
  open: Connect<R>,
  print: (line: string) => Effect.Effect<void>,
) {
  let last: string | undefined;
  let attempt = 0;
  const emit = (line: string) => {
    if (line === last) return Effect.void;
    last = line;
    return print(line);
  };
  while (true) {
    const failure: BuddySignalError = yield* open((lines) =>
      lines.pipe(
        Stream.runForEach((line) => {
          attempt = 0;
          return emit(line);
        }),
      ),
    ).pipe(
      Effect.as(
        new BuddySignalError({ code: "connection_lost", message: "T3 Code ended the stream." }),
      ),
      Effect.catch((error) => Effect.succeed(error)),
    );
    const { code: reason, message } = failure;
    yield* emit(encodeJson({ version: 1, state: "unavailable", reason, message }));
    if (reason === "not_buddy") return yield* failure;
    yield* Effect.sleep(RECONNECT[Math.min(attempt, RECONNECT.length - 1)]!);
    attempt += 1;
  }
});

export const buddySignal = Command.make("signal", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Accepted for scripts; the output is always JSON."),
    Flag.withDefault(false),
  ),
  follow: Flag.Boolean("follow").pipe(
    Flag.withDescription("Keep printing a line whenever the sign changes."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Print the sign by Buddy's figure: whether he waits for the person, failed, or has answered.",
  ),
  Command.withHandler(
    Effect.fn("cli.lazurio.buddySignal")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
        prepareDirectories: false,
      });
      const layerAuth = EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
        // The session store is the server's database, which a raise moves aside for a while.
        Layer.catchCause(() => Layer.effectContext(fail("unavailable", UNREADABLE))),
      );
      const open = (use: Parameters<Connect<never>>[0]) =>
        connect(config, use).pipe(Effect.provide(layerAuth));
      const once = open((lines) =>
        lines.pipe(
          Stream.take(1),
          Stream.runForEach((line) => Console.log(line)),
        ),
      );
      const ended = ({ message }: BuddySignalError) => new CliError.UserError({ cause: message });
      if (flags.follow) {
        return yield* followBuddySignal(open, (line) => Console.log(line)).pipe(
          Effect.mapError(ended),
        );
      }
      yield* once.pipe(
        Effect.tapError(({ code, message }) =>
          Console.log(encodeJson({ error: { code, message } })),
        ),
        Effect.mapError(ended),
      );
    }),
  ),
);
