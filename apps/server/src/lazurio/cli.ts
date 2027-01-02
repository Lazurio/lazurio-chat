import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import {
  LazurioBuddyThread,
  LazurioModelRequest,
  LazurioModelResponse,
} from "@t3tools/contracts/environmentHttp";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as CliError from "effect/cli/CliError";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "../cli/config.ts";
import { serverClient } from "../cli/runningServer.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { buddySignal } from "./buddySignalCli.ts";

const decodeRequest = Schema.decodeEffect(Schema.fromJsonString(LazurioModelRequest));
const encodeBuddyThread = Schema.encodeEffect(Schema.fromJsonString(LazurioBuddyThread));
const encodeResponse = Schema.encodeEffect(Schema.fromJsonString(LazurioModelResponse));
const capabilities = Command.make("capabilities").pipe(
  Command.withHandler(() =>
    Console.log(JSON.stringify({ version: 1, managedFolder: true, modelRecommendation: true })),
  ),
);

const model = Command.make("model", {
  ...projectLocationFlags,
  recommendation: Argument.String("recommendation").pipe(Argument.optional),
}).pipe(
  Command.withDescription("Read the managed project's model or apply a Folder recommendation."),
  Command.withHandler(
    Effect.fn("cli.lazurio.model")(function* (flags) {
      const payload = Option.isNone(flags.recommendation)
        ? null
        : yield* decodeRequest(flags.recommendation.value, { onExcessProperty: "error" });
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
        prepareDirectories: false,
      });
      // Check the running distribution before opening the CLI session store. No offline writes.
      const live = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
      if (Option.isNone(live) || live.value.lazurioChatFolderV1 !== true) {
        return yield* new CliError.UserError({
          cause: "A running managed Lazurio Chat service is required.",
        });
      }
      const result = yield* serverClient(live.value.origin, [AuthSettingsWriteScope]).pipe(
        Effect.flatMap((client) => client.projects.lazurioModel({ headers: {}, payload })),
        Effect.scoped,
        Effect.provide(
          EnvironmentAuth.layerRuntime.pipe(
            Layer.provide(ServerConfig.layer(config)),
            Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
          ),
        ),
      );
      yield* Console.log(yield* encodeResponse(result));
    }),
  ),
);

const buddyThread = Command.make("thread", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print JSON instead of text."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Print Buddy's one thread on this server."),
  Command.withHandler(
    Effect.fn("cli.lazurio.buddy.thread")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
        prepareDirectories: false,
      });
      const live = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
      if (Option.isNone(live) || live.value.lazurioChatFolderV1 !== true) {
        return yield* new CliError.UserError({
          cause: "A running managed Lazurio Chat service is required.",
        });
      }
      const thread = yield* serverClient(live.value.origin, [AuthOrchestrationReadScope]).pipe(
        Effect.flatMap((client) => client.projects.lazurioBuddy({ headers: {} })),
        Effect.scoped,
        Effect.provide(
          EnvironmentAuth.layerRuntime.pipe(
            Layer.provide(ServerConfig.layer(config)),
            Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
          ),
        ),
      );
      yield* Console.log(
        flags.json
          ? yield* encodeBuddyThread(thread)
          : `Buddy's thread ${thread.threadId} in project ${thread.projectId}.`,
      );
    }),
  ),
);

const buddy = Command.make("buddy").pipe(
  Command.withDescription("Buddy's thread and sign."),
  Command.withSubcommands([buddySignal, buddyThread]),
);

export const lazurioCommand = Command.make("lazurio").pipe(
  Command.withDescription("Inspect hosting capabilities and the managed project model."),
  Command.withSubcommands([buddy, capabilities, model]),
);
