import { RegistryProvider } from "@effect/atom-react";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  fleetEnvironmentNodeId,
  fleetLinkOffer,
  type FleetLinkOffer,
} from "@t3tools/client-runtime/environments-map";
import { AuthAccessReadScope, AuthAccessWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LazurioEnvironmentTier } from "@t3tools/contracts/environment";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { useFleetGraph } from "../components/settings/EnvironmentsMap";
import { environmentIdsKey } from "../state/environmentAtomList";
import { peerLinkListsAtom, useLinkBackOffers, useLinkThroughRoutes } from "../state/peerLinks";
import { environmentPresentations } from "../state/presentation";
import { environmentSessionStatesAtom } from "../state/session";

const source = EnvironmentId.make("source");
const other = EnvironmentId.make("other");
/** Known only through the full-access link `other` holds to it. */
const far = EnvironmentId.make("far");

const environment = (environmentId: EnvironmentId, tier: LazurioEnvironmentTier | undefined) => ({
  entry: {
    target: new PrimaryConnectionTarget({
      environmentId,
      label: environmentId,
      httpBaseUrl: `https://${environmentId}.example`,
      wsBaseUrl: `wss://${environmentId}.example/ws`,
    }),
    profile: Option.none(),
    enabled: true,
  },
  connection: { phase: "connected", error: null, traceId: null },
  refusedRouteIds: [],
  serverConfig: {
    environment: {
      environmentId,
      label: environmentId,
      platform: { os: "linux", arch: "x64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: true, peerLinks: true },
      ...(tier === undefined ? {} : { lazurioEnvironmentTier: tier }),
    },
  },
});

const farLink = {
  environmentId: far,
  label: "far",
  urls: ["https://far.example"],
  access: "full-access",
  linkedAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2100-01-01T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
};
const links = (...list: ReadonlyArray<typeof farLink>) => AsyncResult.success({ links: list });

/** What the link dialog and the map offer when `source` links to `other`, or through it. */
function offers(
  sourceTier: LazurioEnvironmentTier | undefined,
  otherTier: LazurioEnvironmentTier | undefined,
) {
  const session = AsyncResult.success({
    authenticated: true,
    scopes: [AuthAccessReadScope, AuthAccessWriteScope],
  });
  const state = (atom: Atom.Atom<never>, value: unknown) => [atom, value] as const;
  const seed = [
    state(
      environmentPresentations.presentationsAtom as never,
      new Map([
        [source, environment(source, sourceTier)],
        [other, environment(other, otherTier)],
      ]),
    ),
    state(environmentSessionStatesAtom(environmentIdsKey([source, other])) as never, [
      session,
      session,
    ]),
    state(peerLinkListsAtom(environmentIdsKey([other])) as never, [links(farLink)]),
    state(peerLinkListsAtom(environmentIdsKey([source, other])) as never, [
      links(),
      links(farLink),
    ]),
  ];
  let read: { back: string; through: boolean; map: FleetLinkOffer } | undefined;
  function Screens() {
    const { graph } = useFleetGraph();
    read = {
      back: useLinkBackOffers(source, [other], true).offerFor(other).kind,
      through: useLinkThroughRoutes(source, true).has(far),
      map: fleetLinkOffer(graph, fleetEnvironmentNodeId(source), fleetEnvironmentNodeId(far)),
    };
    return null;
  }
  renderToStaticMarkup(
    <RegistryProvider initialValues={seed}>
      <Screens />
    </RegistryProvider>,
  );
  return read;
}

it("offers linking back and through between environments without a tier, as T3 does", () => {
  expect(offers(undefined, undefined)).toMatchObject({
    back: "offered",
    through: true,
    map: { path: "through-link" },
  });
});

it("offers neither from nor to an environment with a tier, whose server refuses both", () => {
  const neither = { back: "hidden", through: false, map: { path: "pairing-code" } };
  expect(offers("work", undefined)).toMatchObject(neither);
  expect(offers(undefined, "work")).toMatchObject(neither);
  expect(offers("work", "team")).toMatchObject(neither);
  expect(offers("personal", "work")).toMatchObject(neither);
});
