import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as ControlPlane from "./controlPlane.ts";
import { folders } from "./folder.ts";

const CONTROL_PLANE_ROUTE = "/api/lazurio/control-plane";
const HEARTBEAT = Duration.seconds(25);
const decodeThreadId = Schema.decodeUnknownOption(ThreadId);

const Preferences = Schema.Struct({
  profile: Schema.Struct({ locale: Schema.Literals(["cs", "en"]) }),
});
const decodePreferences = Schema.decodeUnknownOption(Schema.fromJsonString(Preferences));

/** The Environment's language as its Folder keeps it. The form speaks it whatever the browser's is. */
const environmentLanguage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(folders?.root ?? "", ".lazurio", "preferences.json"))
    .pipe(Effect.orElseSucceed(() => ""));
  return Option.getOrUndefined(decodePreferences(text))?.profile.locale;
});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const threadOfQuery = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return Option.flatMap(HttpServerRequest.toURL(request), (url) =>
    decodeThreadId(url.searchParams.get("threadId")),
  );
});

const refused = (error: "invalid-request" | "none", status: number) =>
  HttpServerResponse.jsonUnsafe({ error }, { status });

/**
 * `GET /api/lazurio/control-plane[/events]?threadId=`: the Control Plane as published now, and each
 * later publish. A thread without one is a 404, on which an EventSource stops.
 */
export const layer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const controlPlane = yield* ControlPlane.ControlPlane;

    yield* router.add(
      "GET",
      CONTROL_PLANE_ROUTE,
      Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const threadId = yield* threadOfQuery;
        if (Option.isNone(threadId)) return refused("invalid-request", 400);
        const snapshot = yield* controlPlane.read(threadId.value);
        return snapshot === null
          ? refused("none", 404)
          : HttpServerResponse.jsonUnsafe({ ...snapshot, lang: yield* environmentLanguage });
      }),
    );

    yield* router.add(
      "GET",
      `${CONTROL_PLANE_ROUTE}/events`,
      Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const threadId = yield* threadOfQuery;
        if (Option.isNone(threadId)) return refused("invalid-request", 400);
        if (!ControlPlane.hasControlPlane(threadId.value)) return refused("none", 404);
        // Read as the stream opens: a changed language reaches the form when it connects again.
        const lang = yield* environmentLanguage;
        const events = controlPlane
          .follow(threadId.value)
          .pipe(
            Stream.map(
              (snapshot) => `event: snapshot\ndata: ${encodeJson({ ...snapshot, lang })}\n\n`,
            ),
          );
        const heartbeat = Stream.tick(HEARTBEAT).pipe(
          Stream.drop(1),
          Stream.map(() => ": keep-alive\n\n"),
        );
        return HttpServerResponse.stream(Stream.merge(events, heartbeat).pipe(Stream.encodeText), {
          contentType: "text/event-stream",
          headers: { "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
        });
      }),
    );
  }),
);
