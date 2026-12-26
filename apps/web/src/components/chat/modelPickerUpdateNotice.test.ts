import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import { modelPickerUpdateNotice } from "./modelPickerUpdateNotice";

const notice = (latestVersion: string, updatesOff: boolean) => {
  const provider: ServerProvider = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: "2.1.330",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    updateRequiredModels: [{ slug: "future", name: "Future", minVersion: "2.1.400" }],
    versionAdvisory: {
      status: "behind_latest",
      currentVersion: "2.1.330",
      latestVersion,
      updateCommand: "brew upgrade --cask claude-code",
      canUpdate: true,
      checkedAt: null,
      message: null,
    },
  };
  return modelPickerUpdateNotice({
    provider,
    searchQuery: "",
    updatesOff,
    messages: mSource,
    locale: "en",
  });
};

it("offers ways to update only where updates are on", () => {
  const needed = "Update Claude Code to v2.1.400 or newer to use Future.";
  expect(notice("2.1.400", false)).toEqual({ notice: needed, canUpdateInSettings: true });
  expect(notice("2.1.358", false)?.notice).toContain("brew install --cask claude-code@latest");
  for (const latestVersion of ["2.1.400", "2.1.358"]) {
    expect(notice(latestVersion, true)).toEqual({ notice: needed, canUpdateInSettings: false });
  }
});
