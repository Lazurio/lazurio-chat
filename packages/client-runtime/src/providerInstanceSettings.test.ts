import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderInstanceOverridePatch,
  managedInstanceLocks,
  missingProviderProgram,
  canWriteProviderOverride,
  resolveProviderInstanceEnablement,
  resolveRemoteOperateAccess,
} from "./providerInstanceSettings.ts";
import { providerPageStatus } from "./providerPageText.ts";

describe("buildProviderInstanceOverridePatch", () => {
  const projectId = ProjectId.make("project-a");
  const instanceId = ProviderInstanceId.make("codex_work");

  it("writes the same choice to every checkout of the project", () => {
    const siblingId = ProjectId.make("project-a-worktree");
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [siblingId]: { newWorktreesStartFromOrigin: true },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId, siblingId], instanceId, false),
    ).toEqual({
      [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      [siblingId]: {
        newWorktreesStartFromOrigin: true,
        providerInstances: { [instanceId]: { enabled: false } },
      },
    });
  });

  it("sends providerInstances: {} explicitly when clearing the last instance override leaves other keys", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: true } },
        },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({
      [projectId]: { newWorktreesStartFromOrigin: true, providerInstances: {} },
    });
  });
});

describe("project scoped enablement", () => {
  const driver = ProviderDriverKind.make("codex");
  const instanceId = ProviderInstanceId.make("codex");
  const row = { instanceId, driver, explicitInstance: undefined, isDefault: true };
  const first = ProjectId.make("project-a");
  const second = ProjectId.make("project-a-worktree");
  const settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides"> = {
    providerInstances: {},
    projectSettingsOverrides: {
      [second]: { providerInstances: { [instanceId]: { enabled: false } } },
    },
  };

  it("describes every checkout the switch writes and never falls back to the device", () => {
    expect(resolveProviderInstanceEnablement(settings, row, [first, second], true)).toMatchObject({
      enabled: false,
      mixed: true,
      overridden: true,
      projectScoped: true,
    });
    expect(resolveProviderInstanceEnablement(settings, row, [], true)).toMatchObject({
      projectScoped: true,
      projectDenial: "no-checkout",
    });
    expect(resolveProviderInstanceEnablement(settings, row, [first], false)).toMatchObject({
      projectScoped: true,
      projectDenial: "unsupported",
    });
  });

  it("needs settings:write, and more only when the project's entry carries more", () => {
    const session = { authenticated: true, permissions: ["settings:write" as const] };
    expect(canWriteProviderOverride(session, settings, [first, second], instanceId)).toBe(true);
    const withScripts: typeof settings = {
      ...settings,
      projectSettingsOverrides: { [first]: { defaultProjectScripts: [] } },
    };
    expect(canWriteProviderOverride(session, withScripts, [first], instanceId)).toBe(false);
  });
});

describe("remote operate access", () => {
  it("does not treat the old orchestration grant as provider management", () => {
    expect(
      resolveRemoteOperateAccess({
        session: {
          authenticated: true,
          scopes: ["orchestration:operate"],
          auth: { serverUpdateScope: "environment:maintain" },
        },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });

  it("accepts the orchestration grant from a server that predates providers:manage", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
  });
  it("derives access from the environment session's granted scopes", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: [AuthProvidersManageScope] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:read"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: false },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });
});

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

it.each(["codex", "claudeAgent", "pi"])(
  "directs a missing %s command to whoever can fix it",
  (kind) => {
    const driver = ProviderDriverKind.make(kind);
    const provider: ServerProvider = {
      driver,
      instanceId: ProviderInstanceId.make(kind),
      enabled: true,
      installed: false,
      version: null,
      status: "error",
      auth: { status: "unknown" },
      checkedAt: "2026-08-23T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    };
    const enabled = {
      enabled: true,
      deviceEnabled: true,
      mixed: false,
      projectScoped: false,
      overridden: false,
      projectDenial: undefined,
    };
    const locks = managedInstanceLocks(
      {
        ...policy,
        limits: { providers: { lockedInstanceFields: { [driver]: ["config.binaryPath"] } } },
      },
      driver,
    );
    const config = { binaryPath: "/missing/tool" };
    const advice =
      "Example Corp manages this command. Ask its administrator to install the program.";
    for (const settings of [config, {}]) {
      const own = missingProviderProgram(provider, settings);
      const managed = missingProviderProgram(provider, settings, undefined, locks);
      expect(own?.detail).toContain(settings === config ? "Change the command" : "Install ");
      expect(own?.managed).toBe(false);
      expect(managed).toMatchObject({ title: own?.title, detail: advice, managed: true });
      expect(managed?.installCommand).toBeUndefined();
      if (kind === "pi" && settings !== config)
        expect(own?.installCommand).toContain("npm install");
    }
    expect(providerPageStatus(provider, enabled, config).full).toContain("Change the command");
    const managedPage = providerPageStatus(provider, enabled, config, undefined, locks);
    expect(managedPage.full).toBe("Can't start /missing/tool. " + advice);
    expect(managedPage.managedInstall).toBe(true);
    const otherLock = managedInstanceLocks(
      {
        ...policy,
        limits: { providers: { lockedInstanceFields: { [driver]: ["config.homePath"] } } },
      },
      driver,
    );
    expect(missingProviderProgram(provider, config, undefined, otherLock)).toEqual(
      missingProviderProgram(provider, config),
    );
    const installable = { ...provider, setup: { canInstall: true, canAuthenticate: true } };
    expect(providerPageStatus(installable, enabled, {}).full).toBeNull();
    expect(providerPageStatus(installable, enabled, {}, undefined, locks).managedInstall).toBe(
      true,
    );
  },
);
