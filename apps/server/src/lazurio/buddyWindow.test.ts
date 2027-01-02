import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterAll, assert, beforeAll, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as EnvironmentAuthPolicy from "../auth/EnvironmentAuthPolicy.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import { bareOrigin, refusesBuddyOrigin } from "./buddyWindow.ts";
import * as Hosting from "./folder.ts";

const BUDDY = "https://buddy.example.lazurio.io";
beforeAll(() => void vi.stubEnv("T3CODE_LAZURIO_BUDDY_ORIGIN", BUDDY));
afterAll(() => void vi.unstubAllEnvs());

type Folders = typeof Hosting.folders;
const hosted = (folders: Folders) => vi.spyOn(Hosting, "folders", "get").mockReturnValue(folders);

const PERSONAL: Folders = { root: "/lazurio", buddy: "/buddy" };
/** Environments whose main Chat is not Buddy's, all with the address of his window. */
const OTHERS: ReadonlyArray<readonly [string, Folders]> = [
  ["not managed by Lazurio", undefined],
  ["without Buddy's folder", { root: "/lazurio", buddy: undefined }],
  ["with a Coordinator", { root: "/lazurio", buddy: "/buddy", coordinator: "/coordinator" }],
  ["with a stopped Coordinator", { root: "/lazurio", buddy: "/buddy", coordinatorStopped: true }],
];

const layerTest = ServerConfig.layerTest(process.cwd(), { prefix: "t3-buddy-window-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

/** What the answer at `resource` says about framing, asked for at the address `host`. */
const framingAt = Effect.fn("test.framingAt")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-buddy-static-" });
  yield* fs.writeFileString(path.join(staticDir, "index.html"), "<html>app</html>");
  const services = yield* Layer.build(
    HttpRouter.serve(
      ServerHttp.layerStaticAndDevRoute.pipe(Layer.provideMerge(NodeHttpPlatform.layer)),
      { disableListenLog: true },
    ).pipe(
      Layer.provideMerge(ServerConfig.layer({ ...(yield* ServerConfig.ServerConfig), staticDir })),
      Layer.provideMerge(NodeHttpServer.layerTest),
    ),
  );
  const { address } = Context.get(services, HttpServer.HttpServer);
  const server = new URL(HttpServer.formatAddress(address));
  server.hostname = "127.0.0.1";
  // `fetch` would not send another host.
  const client = yield* HttpClient.HttpClient.pipe(Effect.provide(NodeHttpClient.layerNodeHttp));
  return (host: string, resource: string) =>
    client.execute(HttpClientRequest.get(new URL(resource, server), { headers: { host } })).pipe(
      Effect.map(({ status, headers }) => {
        assert.equal(status, 200);
        return [headers["content-security-policy"], headers["x-frame-options"]];
      }),
    );
});

const REFUSED = ["frame-ancestors 'none'", "DENY"];
const TO_GATEWAY = [undefined, undefined];

it.layer(layerTest)("the address of Buddy's window", (it) => {
  it.effect("leaves framing to the gateway there, and refuses it at every other address", () =>
    Effect.gen(function* () {
      using _folders = hosted(PERSONAL);
      const framing = yield* framingAt();
      for (const resource of ["/", "/environment/thread", "/index.html", "/settings"]) {
        assert.deepEqual(yield* framing("buddy.example.lazurio.io", resource), TO_GATEWAY);
        for (const host of [
          "t3code.example.lazurio.io",
          "buddy.other.lazurio.io",
          "buddy.example.lazurio.io.example.com",
          "buddy.example.lazurio.io:8443",
          "127.0.0.1",
        ])
          assert.deepEqual(yield* framing(host, resource), REFUSED, `${host}${resource}`);
      }
    }),
  );

  it.effect("refuses framing there too where Buddy is not the main Chat", () =>
    Effect.gen(function* () {
      for (const [name, folders] of OTHERS) {
        using _folders = hosted(folders);
        const framing = yield* framingAt();
        assert.deepEqual(yield* framing("buddy.example.lazurio.io", "/"), REFUSED, name);
      }
    }),
  );

  it.effect("is told to the page before it signs in, only where Buddy is the main Chat", () =>
    Effect.gen(function* () {
      const policy = yield* EnvironmentAuthPolicy.make.pipe(
        Effect.provideService(
          ServerEnvironment.ServerEnvironmentIdentity,
          ServerEnvironment.ServerEnvironmentIdentity.of({
            getEnvironmentId: Effect.succeed("environment-test" as never),
          } as never),
        ),
      );
      for (const [name, folders] of OTHERS) {
        using _folders = hosted(folders);
        assert.notProperty(yield* policy.getDescriptor(), "lazurioBuddyOrigin", name);
      }
      using _folders = hosted(PERSONAL);
      assert.equal((yield* policy.getDescriptor()).lazurioBuddyOrigin, BUDDY);
    }),
  );
});

it("takes only a bare HTTPS origin, or plain HTTP on this machine", () => {
  assert.equal(bareOrigin(BUDDY), BUDDY);
  assert.equal(bareOrigin(`${BUDDY}/`), BUDDY);
  assert.equal(bareOrigin("http://127.0.0.1:5733"), "http://127.0.0.1:5733");
  for (const value of [
    undefined,
    "",
    "buddy.example.lazurio.io",
    "http://buddy.example.lazurio.io",
    `${BUDDY}/chat`,
    `${BUDDY}/?a=b`,
    "https://person@buddy.example.lazurio.io",
  ])
    assert.isUndefined(bareOrigin(value), value);
  using _folders = hosted(PERSONAL);
  assert.isFalse(refusesBuddyOrigin());
  vi.stubEnv("T3CODE_LAZURIO_BUDDY_ORIGIN", "http://buddy.example.lazurio.io");
  assert.isTrue(refusesBuddyOrigin());
});
