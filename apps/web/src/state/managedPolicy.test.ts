import { ProviderDriverKind, type ManagedPolicySummary } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { canOfferProviders, isProviderOffered, managedInstanceLocks } from "./managedPolicy";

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

it("intersects the packaged drivers with policy without adding a fallback", () => {
  const cursor = ProviderDriverKind.make("cursor");
  const onlyCursor = { ...policy, limits: { providers: { allowedDrivers: [cursor] as const } } };
  try {
    vi.stubEnv("VITE_LAZURIO_LINUX_X64", "1");
    expect(isProviderOffered(undefined, cursor)).toBe(false);
    expect(isProviderOffered(undefined, codex)).toBe(true);
    expect(isProviderOffered(onlyCursor, cursor)).toBe(false);
    expect(isProviderOffered(onlyCursor, codex)).toBe(false);
    expect(canOfferProviders(onlyCursor)).toBe(false);
    vi.stubEnv("VITE_LAZURIO_LINUX_X64", undefined);
    expect(isProviderOffered(onlyCursor, cursor)).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});
