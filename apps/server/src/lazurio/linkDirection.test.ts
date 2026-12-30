// oxlint-disable effecttsgo/node-builtin-import -- The wiring test reads the server's source.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthStandardClientScopes, type AuthMcpClientAccess } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ExecutionEnvironmentDescriptor,
  LazurioEnvironmentTier,
} from "@t3tools/contracts/environment";
import * as NetService from "@t3tools/shared/Net";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { runCliWith } from "../binCli.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as PeerClientPairing from "../peer/PeerClientPairing.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerEnvironmentAuth,
  layerLinkingEnvironment,
  linkTo,
  type ServedPeer,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as LinkDirection from "./linkDirection.ts";

type Tier = Parameters<typeof LinkDirection.forTier>[0];

const at = (tier: Tier) =>
  Effect.provideService(LinkDirection.LinkDirection, LinkDirection.forTier(tier));

const identity = (kind: string, assignment?: string, schema_version = "lazurio.machine.v1") =>
  JSON.stringify({
    schema_version,
    machine: { kind },
    owner: {
      kind: "someone",
      ...(assignment === undefined ? {} : { assignment: { kind: assignment } }),
    },
  });

it.each([
  ["personal", identity("personal-vm")],
  ["team", identity("workspace-vm", "team")],
  ["work", identity("workspace-vm", "operator")],
  ["work", identity("workspace-vm", "automation")],
  ["work", identity("workspace-vm", "services")],
  ["unknown", identity("workspace-vm")],
  ["unknown", identity("workspace-vm", "someone-else")],
  ["unknown", identity("laptop", "team")],
  ["unknown", identity("personal-vm", undefined, "lazurio.machine.v2")],
  ["unknown", '{"schema_version":'],
  ["unknown", "[]"],
  ["unknown", ""],
] as const)("reads the tier %s from %s", (tier, contents) => {
  expect(LinkDirection.tierOf(contents)).toBe(tier);
});

const TARGETS = ["personal", "work", "team", undefined] as const;

describe("which environments may link where", () => {
  it.effect.each([
    { tier: "unmanaged", to: TARGETS, inbound: true, through: true },
    // A Work environment from before the tier was advertised names none.
    { tier: "personal", to: ["work", undefined], inbound: false, through: false },
    { tier: "work", to: ["team"], inbound: true, through: false },
    { tier: "team", to: [], inbound: true, through: false },
    { tier: "unknown", to: [], inbound: false, through: false },
  ] as const)("$tier", ({ tier, to, inbound, through }) =>
    Effect.gen(function* () {
      const direction = LinkDirection.forTier(tier);
      const allowed: ReadonlyArray<LazurioEnvironmentTier | undefined> = to;
      for (const target of TARGETS) {
        const checked = yield* direction
          .checkTarget({ ...descriptorOf("peer", "Peer"), ...tierField(target) })
          .pipe(Effect.result);
        expect([target, checked._tag]).toEqual([
          target,
          allowed.includes(target) ? "Success" : "Failure",
        ]);
      }
      expect(direction.outboundRefused === undefined).toBe(allowed.length > 0);
      expect(direction.inboundRefused === undefined).toBe(inbound);
      expect(direction.throughRefused === undefined).toBe(through);
    }),
  );
});

const tierField = (tier: LazurioEnvironmentTier | undefined) =>
  tier === undefined ? {} : { lazurioEnvironmentTier: tier };

/** An identity file of the test's own, or the path of one that does not exist. */
const identityFile = Effect.fnUntraced(function* (contents?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = `${yield* fs.makeTempDirectoryScoped()}/machine.json`;
  if (contents !== undefined) yield* fs.writeFileString(path, contents);
  return path;
});

it.effect("reads the identity file once, and logs one it cannot place without its contents", () =>
  Effect.gen(function* () {
    const logged: Array<string> = [];
    const capture = Logger.make(({ message }) => void logged.push(JSON.stringify(message)));
    const read = (contents?: string) =>
      Effect.gen(function* () {
        const context = yield* Layer.build(LinkDirection.layer).pipe(
          Effect.provideService(LinkDirection.IdentityPath, yield* identityFile(contents)),
          Effect.provide(Logger.layer([capture])),
        );
        return Context.get(context, LinkDirection.LinkDirection).descriptor;
      });
    expect(yield* read()).toEqual({});
    expect(yield* read(identity("personal-vm"))).toEqual({ lazurioEnvironmentTier: "personal" });
    expect(logged).toEqual([]);
    expect(yield* read("not json, but private")).toEqual({});
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain("private");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("treats an identity it may not read as unknown, never as absent", () =>
  Effect.gen(function* () {
    // A directory in its place fails to read with something other than "not found".
    const path = (yield* identityFile("")).replace("/machine.json", "");
    const context = yield* Layer.build(LinkDirection.layer).pipe(
      Effect.provideService(LinkDirection.IdentityPath, path),
    );
    expect(Context.get(context, LinkDirection.LinkDirection).inboundRefused).toBeDefined();
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("advertises the tier, and only what the direction allows", () =>
  Effect.gen(function* () {
    const describeAs = (tier: Tier) =>
      ServerEnvironment.ServerEnvironment.pipe(
        Effect.flatMap((environment) => environment.getDescriptor),
        Effect.provide(
          ServerEnvironment.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ServerSettings.layerTest()),
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-link-direction-" })),
          ),
        ),
        at(tier),
        Effect.map((descriptor) => ({
          tier: descriptor.lazurioEnvironmentTier,
          links: [
            descriptor.capabilities.peerLinks,
            descriptor.capabilities.linkClientPairing,
            descriptor.capabilities.peerLinkPairingCodes,
            descriptor.capabilities.linkPairingForLink,
          ],
        })),
      );
    expect(yield* describeAs("unmanaged")).toEqual({
      tier: undefined,
      links: [true, true, true, true],
    });
    expect(yield* describeAs("personal")).toEqual({
      tier: "personal",
      links: [true, false, false, false],
    });
    expect(yield* describeAs("work")).toEqual({ tier: "work", links: [true, true, true, false] });
    expect(yield* describeAs("team")).toEqual({ tier: "team", links: [false, true, true, false] });
    expect(yield* describeAs("unknown")).toEqual({
      tier: undefined,
      links: [false, false, false, false],
    });
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

const EchoToolkit = Toolkit.make(
  Tool.make("echo", { description: "Answers.", success: Schema.Struct({ ok: Schema.Boolean }) }),
);
const echoHandlers = McpToolAccess.toLayer(EchoToolkit, {
  echo: McpToolAccess.reads(() => Effect.succeed({ ok: true })),
});

const here = descriptorOf("environment-here", "Here");
const thereAs = (tier: LazurioEnvironmentTier | undefined): ExecutionEnvironmentDescriptor => ({
  ...descriptorOf("environment-there", "There", {
    linkClientPairing: true,
    linkPairingForLink: true,
    linkThreadStream: true,
  }),
  ...tierField(tier),
});
const there = thereAs(undefined).environmentId;

/** The other environment, enforcing the direction of `tier` and advertising `advertised`. */
const serve = (tier: Tier, advertised?: LazurioEnvironmentTier) =>
  servePeer(thereAs(advertised), McpHttpServer.toolkitRegistration(EchoToolkit, echoHandlers)).pipe(
    at(tier),
  );

const readLinking = (context: Context.Context<never>) => {
  const all = context as Context.Context<
    | PeerLinks.PeerLinks
    | PeerMcpClient.PeerMcpClient
    | ServerSecretStore.ServerSecretStore
    | SqlClient.SqlClient
  >;
  return {
    context: all,
    links: Context.get(all, PeerLinks.PeerLinks),
    echo: Context.get(all, PeerMcpClient.PeerMcpClient).call({
      environmentId: there,
      tool: "echo",
      arguments: {},
      limits: { runtimeMode: "auto", interactionMode: "default" },
      success: Schema.Struct({ ok: Schema.Boolean }),
    }),
  };
};

/** This environment, linking as `tier`. */
const linking = (tier: Tier) =>
  Layer.build(layerLinkingEnvironment(here)).pipe(at(tier), Effect.map(readLinking));

/** The same environment and its stored links after an update taught it that it is `tier`. */
const updated = (before: ReturnType<typeof readLinking>, tier: Tier) =>
  Layer.build(
    layerLinkingEnvironment(
      here,
      Layer.succeed(
        ServerSecretStore.ServerSecretStore,
        Context.get(before.context, ServerSecretStore.ServerSecretStore),
      ),
      Layer.succeed(SqlClient.SqlClient, Context.get(before.context, SqlClient.SqlClient)),
    ),
  ).pipe(at(tier), Effect.map(readLinking));

/** A client of this environment, and what pairs it with a linked one. */
const pairingOf = Effect.fnUntraced(function* (a: ReturnType<typeof readLinking>, tier: Tier) {
  const auth = Context.get(
    yield* Layer.build(layerEnvironmentAuth("t3-link-direction-auth-")),
    EnvironmentAuth.EnvironmentAuth,
  );
  const pairing = yield* PeerClientPairing.layer.pipe(
    Layer.provide(Layer.succeedContext(a.context)),
    Layer.provide(Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth)),
    Layer.provide(FetchHttpClient.layer),
    Layer.build,
    at(tier),
  );
  return {
    pairing: Context.get(pairing, PeerClientPairing.PeerClientPairing),
    client: yield* auth.issueSession({ scopes: AuthStandardClientScopes, label: "Phone" }),
  };
});

const post = (b: ServedPeer, path: string, token: string, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(`${b.url}${path}`).pipe(
      HttpClientRequest.setHeaders({
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      }),
      HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
    ),
  ).pipe(Effect.provide(FetchHttpClient.layer));

const initialize = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
};

const pairForLink = { scopes: [], clientLabel: "Phone", link: { access: "auto" } };

const served = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  test.pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest));

describe("linking", () => {
  it.effect.each([
    { from: "work", to: "work" },
    { from: "work", to: "personal" },
    // Also how a tier a newer version invents arrives here.
    { from: "work", to: undefined },
    { from: "personal", to: "team" },
    { from: "personal", to: "personal" },
    { from: "team", to: "team" },
    { from: "unknown", to: "team" },
  ] as const)("$from never sends $to a pairing code", ({ from, to }) =>
    served(
      Effect.gen(function* () {
        const b = yield* serve("unmanaged", to);
        const a = yield* linking(from);
        const refused = yield* linkTo(a.links, b).pipe(Effect.flip);
        expect(refused.message).toMatch(/links only to|does not link to/);
        // A Team environment on an older version names no tier, so it is not called something else.
        expect(refused.message.includes("update Lazurio Chat there")).toBe(to === undefined);
        // Its one-use code is still there to spend, and nothing signed in.
        expect(yield* b.auth.listPairingLinks()).toHaveLength(1);
        expect(yield* b.linkedSessions).toEqual([]);
        expect(yield* Ref.get(b.bearers)).toEqual([]);
        expect(yield* a.links.list).toEqual([]);
      }),
    ),
  );

  it.effect.each([
    { from: "work", to: "team" },
    { from: "personal", to: "work" },
    { from: "personal", to: undefined },
    { from: "unmanaged", to: undefined },
  ] as const)("$from links to $to and works there", ({ from, to }) =>
    served(
      Effect.gen(function* () {
        const b = yield* serve(to ?? "unmanaged", to);
        const a = yield* linking(from);
        const code = yield* b.auth.issuePairingCredential({ access: "auto", purpose: "peer-link" });
        yield* a.links.link({ url: b.url, pairingCode: code.credential, access: "auto" });
        expect(yield* a.echo).toEqual({ ok: true });
        expect(yield* a.links.list).toMatchObject([{ status: "reachable" }]);
      }),
    ),
  );

  it.effect("a stored link to a target no longer allowed is refused on every use", () =>
    served(
      Effect.gen(function* () {
        const b = yield* serve("unmanaged", "work");
        const before = yield* linking("unmanaged");
        yield* linkTo(before.links, b, "full-access");
        expect(yield* before.echo).toEqual({ ok: true });
        yield* Ref.set(b.bearers, []);

        const a = yield* updated(before, "work");
        expect(yield* a.links.resolve(there).pipe(Effect.flip)).toMatchObject({
          reason: "incompatible",
          message: "A Work environment links only to Team environments, and There is not one.",
        });
        // Final, so an agent following a task there stops instead of retrying.
        expect(yield* a.echo.pipe(Effect.flip)).toMatchObject({ code: "capability_denied" });
        const relay = Context.get(
          yield* PeerThreadRelay.layer.pipe(
            Layer.provide(Layer.succeedContext(a.context)),
            Layer.provide(FetchHttpClient.layer),
            Layer.build,
          ),
          PeerThreadRelay.PeerThreadRelay,
        );
        expect(
          yield* relay
            .subscribe({ environmentId: there, threadId: ThreadId.make("thread") })
            .pipe(Stream.runDrain, Effect.flip),
        ).toMatchObject({ reason: "incompatible" });
        const { pairing, client } = yield* pairingOf(a, "work");
        expect(yield* pairing.request({ environmentId: there }, client)).toMatchObject({
          type: "unsupported",
        });
        expect(yield* Ref.get(b.bearers)).toEqual([]);
      }),
    ),
  );

  it.effect("a Team environment uses no stored link, says why, and can still forget it", () =>
    served(
      Effect.gen(function* () {
        const b = yield* serve("unmanaged", "team");
        const before = yield* linking("unmanaged");
        yield* linkTo(before.links, b);
        const a = yield* updated(before, "team");
        const message = "A Team environment does not link to other environments.";
        expect(yield* a.links.resolve(there).pipe(Effect.flip)).toMatchObject({
          reason: "disabled",
          message,
        });
        expect(yield* a.links.list).toMatchObject([{ status: "unreachable", lastError: message }]);
        expect(yield* a.links.unlink(there)).toMatchObject({ removed: true, endedThere: true });
      }),
    ),
  );
});

describe("being linked to", () => {
  it.effect.each(["personal", "unknown"] as const)(
    "%s refuses a link at every step, and nothing else that signs in",
    (tier) =>
      served(
        Effect.gen(function* () {
          const b = yield* serve(tier);
          expect(
            yield* b.auth
              .issuePairingCredential({ access: "auto", purpose: "peer-link" })
              .pipe(Effect.flip),
          ).toMatchObject({
            _tag: "ManagedPolicyRefusedError",
            message:
              "Lazurio's policy does not allow links to this environment, so it creates no pairing code for one.",
          });

          // An environment that knows no direction, with a plain code that people pair with.
          const a = yield* linking("unmanaged");
          const refused = yield* linkTo(a.links, b).pipe(Effect.flip);
          expect(refused).toMatchObject({ reason: "pairing_rejected" });
          expect(refused.message).toContain("does not accept links from other environments");
          expect(yield* b.linkedSessions).toEqual([]);

          const issue = (peerLink: boolean, access: AuthMcpClientAccess = "full-access") =>
            b.auth.issueMcpClientSession({
              label: peerLink ? "T3 Code · Here" : "Outside agent",
              access,
              peerLink,
              client: { deviceType: "bot" },
            });
          // Signed in before this environment knew its tier.
          const old = yield* issue(true);
          expect((yield* post(b, "/mcp", old.token, initialize)).status).toBe(401);
          expect(
            (yield* post(b, "/api/peer-link/client-pairing", old.token, {
              scopes: AuthStandardClientScopes,
              clientLabel: "Phone",
            })).status,
          ).toBe(401);

          const agent = yield* issue(false);
          expect((yield* post(b, "/mcp", agent.token, initialize)).status).toBe(200);
          const code = yield* b.auth.issuePairingCredential();
          const person = yield* b.auth.exchangeBootstrapCredentialForAccessToken(
            code.credential,
            undefined,
            { deviceType: "mobile" },
          );
          expect(person.scope.split(" ")).toEqual(expect.arrayContaining(["orchestration:read"]));
          const approval = yield* b.auth.issuePairingCredential({ access: "auto" });
          expect(yield* b.auth.consumeMcpApprovalCode(approval.credential, "auto")).toBe("auto");
        }),
      ),
  );
});

describe("linking through another environment", () => {
  it.effect(
    "works unmanaged, and a managed environment neither asks for a code nor gives one",
    () =>
      served(
        Effect.gen(function* () {
          const b = yield* serve("unmanaged", "team");
          const plain = yield* linking("unmanaged");
          yield* linkTo(plain.links, b, "full-access");
          const input = { environmentId: there, access: "auto" } as const;
          const unmanaged = yield* pairingOf(plain, "unmanaged");
          expect(yield* unmanaged.pairing.requestForLink(input, unmanaged.client)).toMatchObject({
            type: "credential",
          });

          yield* Ref.set(b.bearers, []);
          const work = yield* pairingOf(yield* updated(plain, "work"), "work");
          expect(
            yield* work.pairing.requestForLink(input, work.client).pipe(Effect.flip),
          ).toMatchObject({
            reason: "disabled",
            message: "Lazurio environments do not link through another environment.",
          });
          expect(yield* Ref.get(b.bearers)).toEqual([]);
          // Pairing the user's own client over the allowed link stays.
          expect(yield* work.pairing.request(input, work.client)).toMatchObject({
            type: "credential",
          });
        }),
      ),
  );

  it.effect("a managed environment refuses the request of one that asks anyway", () =>
    served(
      Effect.gen(function* () {
        const b = yield* serve("team", "team");
        const a = yield* linking("work");
        yield* linkTo(a.links, b, "full-access");
        const { token } = yield* a.links.resolve(there);
        const answer = yield* post(b, "/api/peer-link/client-pairing", token, pairForLink);
        expect(answer.status).toBe(403);
        expect(yield* answer.text).toContain("do not link through another environment");
      }),
    ),
  );
});

it.effect("the CLI links by the identity file too", () =>
  Effect.gen(function* () {
    // The CLI must not get this server's client, which reads every address as a path of its own.
    const server = yield* Layer.build(NodeHttpServer.layerTest);
    const b = yield* serve("unmanaged", "work").pipe(Effect.provideContext(server));
    const code = yield* b.auth.issuePairingCredential();
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped();
    const args = ["environment", "link", b.url, "--pairing-code", code.credential];
    const refused = yield* runCliWith([...args, "--access", "auto", "--base-dir", baseDir], {
      version: "0.0.0",
    }).pipe(
      Effect.provideService(
        LinkDirection.IdentityPath,
        yield* identityFile(identity("workspace-vm", "operator")),
      ),
      Effect.flip,
    );
    expect(refused).toMatchObject({
      userMessage: "A Work environment links only to Team environments, and There is not one.",
    });
    expect(yield* b.auth.listPairingLinks()).toHaveLength(1);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer, FetchHttpClient.layer),
    ),
  ),
);

it("the server reads the identity file", () => {
  // Without the layer the direction defaults to unmanaged, which no type or other test would show.
  expect(NodeFS.readFileSync(new URL("../server.ts", import.meta.url), "utf8")).toContain(
    "Layer.provideMerge(LinkDirection.layer)",
  );
});
