import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { type ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { describe, expect, it } from "vite-plus/test";

import { managedInstanceLocks } from "@t3tools/client-runtime/provider-instance-settings";
import { providerAvailability } from "./managedPolicy";

const codex = ProviderDriverKind.make("codex");

const policy: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: {
    providers: {
      lockedInstanceFields: {
        [codex]: ["config.binaryPath", "environment.OPENAI_BASE_URL", "environment.HTTPS_PROXY"],
      },
    },
  },
};

describe("managedInstanceLocks", () => {
  it("splits locked instance paths into config keys and environment names", () => {
    const locks = managedInstanceLocks(policy, codex);
    expect(locks && [...locks.configKeys]).toEqual(["binaryPath"]);
    expect(locks && [...locks.environmentNames]).toEqual(["OPENAI_BASE_URL", "HTTPS_PROXY"]);
    expect(locks?.reason).toBe("Managed by Example Corp.");
  });
});

it("intersects the selected server registry with policy without adding a fallback", () => {
  const cursor = ProviderDriverKind.make("cursor");
  const onlyCursor = { ...policy, limits: { providers: { allowedDrivers: [cursor] as const } } };
  const beta = providerAvailability([codex], onlyCursor);
  expect(beta.isOffered(cursor)).toBe(false);
  expect(beta.isOffered(codex)).toBe(false);
  expect(beta.canOfferProviders).toBe(false);
  expect(
    providerAvailability([ProviderDriverKind.make("unknown")], undefined).canOfferProviders,
  ).toBe(false);
  expect(providerAvailability([codex], undefined).isOffered(cursor)).toBe(false);
  expect(providerAvailability([codex, cursor], onlyCursor).isOffered(cursor)).toBe(true);
  expect(providerAvailability(undefined, onlyCursor).isOffered(cursor)).toBe(true);
  expect(providerAvailability(undefined, onlyCursor).isOffered(codex)).toBe(false);
});
