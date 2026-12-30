import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { nearestLimit } from "./usageLimit";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

type Window = ServerProviderUsageLimits["windows"][number];
const window = (id: string, kind: Window["kind"], usedPercent: number): Window => ({
  id,
  kind,
  label: id,
  usedPercent,
  resetsAt: "2026-10-30T13:00:00.000Z",
});

const provider = (
  instanceId: ProviderInstanceId,
  windows: ReadonlyArray<Window>,
  unavailable?: ServerProviderUsageLimits["unavailable"],
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make(instanceId),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt, windows: [...windows], ...(unavailable ? { unavailable } : {}) },
});

const nearest = (
  providers: ReadonlyArray<ServerProvider>,
  model: string | null = null,
  providerInstanceId = claude,
) => nearestLimit({ providerInstanceId, model, providers, sources: [], now });

it("takes the limit of the chat's own provider that has the least left", () => {
  const providers = [
    provider(claude, [window("five_hour", "session", 20), window("seven_day", "weekly", 38)]),
    provider(codex, [window("primary", "session", 95)]),
  ];
  expect(nearest(providers)).toMatchObject({ kind: "weekly", left: 62 });
  expect(nearest(providers, null, codex)).toMatchObject({ kind: "session", left: 5 });
});

it("leaves out a limit of another model", () => {
  const providers = [
    provider(claude, [window("five_hour", "session", 20), window("seven_day_opus", "weekly", 90)]),
  ];
  expect(nearest(providers, "claude-opus-4-6")?.left).toBe(10);
  expect(nearest(providers, "claude-haiku-4-5")?.left).toBe(80);
});

it("knows nothing without a reading", () => {
  expect(nearest([])).toBeNull();
  expect(nearest([provider(claude, [])])).toBeNull();
  expect(nearest([provider(claude, [], { reason: "unsupported" })])).toBeNull();
});
