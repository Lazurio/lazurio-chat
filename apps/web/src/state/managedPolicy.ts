import {
  isManagedDriverAllowed,
  type ManagedPolicySummary,
} from "@t3tools/contracts/managedPolicy";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

import { serverEnvironment } from "./server";
import { usePrimaryEnvironmentId } from "./environments";

const EMPTY_MANAGED_POLICY_ATOM = Atom.make<ManagedPolicySummary | undefined>(undefined).pipe(
  Atom.withLabel("web-managed-policy:empty"),
);

const managedPolicyAtomFamily = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get): ManagedPolicySummary | undefined =>
      get(serverEnvironment.configValueAtom(environmentId))?.managedPolicy,
  ).pipe(Atom.withLabel(`web-managed-policy:${environmentId}`)),
);

/** The policy an environment's administrator applies, or undefined when it is unmanaged. */
export function useManagedPolicy(
  environmentId: EnvironmentId | null | undefined,
): ManagedPolicySummary | undefined {
  return useAtomValue(
    environmentId == null ? EMPTY_MANAGED_POLICY_ATOM : managedPolicyAtomFamily(environmentId),
  );
}

// A saved instance can outlive its driver. Neither its presence nor its health describes the build.
export function providerAvailability(
  registered: readonly ProviderDriverKind[] | undefined,
  managedPolicy: ManagedPolicySummary | undefined,
) {
  const isRegistered = (driver: ProviderDriverKind) => registered?.includes(driver) ?? true;
  const isOffered = (driver: ProviderDriverKind) =>
    isRegistered(driver) && isManagedDriverAllowed(managedPolicy, driver);
  return {
    managedPolicy,
    isRegistered,
    isOffered,
    canOfferProviders: providerClients.definitions.some(({ driverKind }) => isOffered(driverKind)),
  };
}

export function useProviderAvailability(environmentId: EnvironmentId | undefined) {
  const registered = useAtomValue(
    serverEnvironment.configValueAtom(environmentId ?? null),
    (config) => config?.providerDrivers,
  );
  return providerAvailability(registered, useManagedPolicy(environmentId));
}

export function usePrimaryManagedPolicy(): ManagedPolicySummary | undefined {
  return useManagedPolicy(usePrimaryEnvironmentId());
}

/**
 * Why a control acting on several environments is unavailable: the first denial any target's
 * policy gives, since one refusing target refuses the whole action.
 */
export function firstManagedDenial(
  policies: Iterable<ManagedPolicySummary | undefined>,
  deny: (policy: ManagedPolicySummary | undefined) => string | undefined,
): string | undefined {
  for (const policy of policies) {
    const denial = deny(policy);
    if (denial !== undefined) return denial;
  }
  return undefined;
}

/** What usage-data notices say when the policy turns product analytics off. */
export function managedTelemetryOffMessage(
  policy: ManagedPolicySummary | undefined,
  resolve: MessageResolver = mSource,
): string | undefined {
  return policy?.limits?.telemetry === false
    ? resolve(msg`${{ organization: policy.organization }} turned off product usage data.`)
    : undefined;
}
