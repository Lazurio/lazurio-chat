import {
  type ExecutionEnvironmentDescriptor,
  LazurioEnvironmentTier,
} from "@t3tools/contracts/environment";
import { PeerLinkError } from "@t3tools/contracts/peerLink";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** "unmanaged" has no identity file; "unknown" has one this version cannot place, so it links nowhere. */
type Tier = LazurioEnvironmentTier | "unmanaged" | "unknown";
const isTier = Schema.is(LazurioEnvironmentTier);

const schema_version = Schema.Literal("lazurio.machine.v1");
const decodeIdentity = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        schema_version,
        machine: Schema.Struct({ kind: Schema.Literal("personal-vm") }),
      }),
      Schema.Struct({
        schema_version,
        machine: Schema.Struct({ kind: Schema.Literal("workspace-vm") }),
        owner: Schema.Struct({
          assignment: Schema.Struct({
            kind: Schema.Literals(["team", "operator", "automation", "services"]),
          }),
        }),
      }),
    ]),
  ),
);

export const tierOf = (identity: string): Tier =>
  Option.match(decodeIdentity(identity), {
    onNone: () => "unknown",
    onSome: (found) =>
      !("owner" in found) ? "personal" : found.owner.assignment.kind === "team" ? "team" : "work",
  });

const OUTBOUND_REFUSED: Partial<Record<Tier, string>> = {
  team: "A Team environment does not link to other environments.",
  unknown:
    "This environment's Lazurio identity could not be read, so it does not link to other environments.",
};
const INBOUND_REFUSED: Partial<Record<Tier, string>> = {
  personal: "A Personal environment does not accept links from other environments.",
  unknown:
    "This environment's Lazurio identity could not be read, so it does not accept links from other environments.",
};

/** Links between Lazurio environments go one way: Personal to Work to Team. */
export const forTier = (tier: Tier) => {
  const managed = tier !== "unmanaged";
  const outboundRefused = OUTBOUND_REFUSED[tier];
  const inboundRefused = INBOUND_REFUSED[tier];
  return {
    /** Why this environment links to no other, whichever it is. */
    outboundRefused,
    /** Why no other environment may link here. */
    inboundRefused,
    /** Why a link cannot be paired through another one here. */
    throughRefused: managed
      ? "Lazurio environments do not link through another environment."
      : undefined,
    /** Fails unless this environment may link to `peer`. Ask before any credential leaves for it. */
    checkTarget: (
      peer: Pick<ExecutionEnvironmentDescriptor, "label" | "lazurioEnvironmentTier">,
    ): Effect.Effect<void, PeerLinkError> => {
      const target = peer.lazurioEnvironmentTier;
      const refused =
        outboundRefused ??
        // A Work environment from before the tier was advertised names none.
        (tier === "personal" && target !== undefined && target !== "work"
          ? `A Personal environment links only to Work environments, and ${peer.label} is not one.`
          : tier === "work" && target !== "team"
            ? `A Work environment links only to Team environments, and ${peer.label} ${
                target === undefined
                  ? "does not state that it is one. If it is, update Lazurio Chat there, then link again."
                  : "is not one."
              }`
            : undefined);
      return refused === undefined
        ? Effect.void
        : // Final for the agents that follow work there, unlike "disabled".
          Effect.fail(new PeerLinkError({ reason: "incompatible", message: refused }));
    },
    descriptor: isTier(tier) ? { lazurioEnvironmentTier: tier } : {},
    capabilities: {
      ...(outboundRefused === undefined ? {} : { peerLinks: false }),
      ...(inboundRefused === undefined
        ? {}
        : { linkClientPairing: false, peerLinkPairingCodes: false }),
      ...(managed ? { linkPairingForLink: false } : {}),
    },
  };
};

/** Where the host keeps this environment's identity. Tests point it elsewhere. */
export const IdentityPath = Context.Reference<string>("t3/lazurio/linkDirection/IdentityPath", {
  defaultValue: () => "/etc/lazurio/lazurio.machine.json",
});

/** Unmanaged unless `layer` is provided, so T3 without it links as upstream does. */
export const LinkDirection = Context.Reference<ReturnType<typeof forTier>>(
  "t3/lazurio/linkDirection/LinkDirection",
  { defaultValue: () => forTier("unmanaged") },
);

export const layer = Layer.effect(
  LinkDirection,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* IdentityPath;
    const tier = yield* fs.readFileString(path).pipe(
      Effect.map(tierOf),
      Effect.catch((error) =>
        Effect.succeed<Tier>(error.reason._tag === "NotFound" ? "unmanaged" : "unknown"),
      ),
    );
    if (tier === "unknown") {
      yield* Effect.logWarning(
        "The Lazurio identity of this environment is unreadable or not understood, so it takes part in no links.",
        { path },
      );
    }
    return forTier(tier);
  }),
);
