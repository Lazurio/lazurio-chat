import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

it("updates a server to every newer release, also on the same T3 Code version", async () => {
  // What a release build sets. The modules read it when they load.
  vi.stubEnv("APP_VERSION", "1.0.1");
  vi.stubEnv("T3_CODE_VERSION", "0.1.18");
  const { collectServerUpdateTargets } =
    await import("../components/sidebar/updateEverything.logic");
  const server = (serverVersion: string, t3CodeVersion?: string) => ({
    environmentId: EnvironmentId.make(serverVersion),
    label: serverVersion,
    serverConfig: {
      environment: {
        environmentId: EnvironmentId.make(serverVersion),
        label: serverVersion,
        platform: { os: "linux" as const, arch: "x64" as const },
        serverVersion,
        ...(t3CodeVersion === undefined ? {} : { t3CodeVersion }),
        capabilities: { repositoryIdentity: true, serverSelfUpdate: "boot-service" as const },
      },
      settings: { continueThreadsAfterServerUpdate: false },
    },
    connected: true,
    hostedByThisApp: false,
    canMaintain: true,
    updateState: { status: "idle" as const },
  });
  const { targets, skipped } = collectServerUpdateTargets(
    [server("0.1.18-lazurio.5"), server("1.0.0", "0.1.18"), server("1.0.1", "0.1.18")],
    "1.0.1",
  );
  expect(targets.map((target) => target.serverLabel)).toEqual(["0.1.18-lazurio.5", "1.0.0"]);
  expect(skipped).toEqual([]);
});
