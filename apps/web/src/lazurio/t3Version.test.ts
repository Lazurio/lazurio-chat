import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { resolveServerConfigVersionMismatch } from "../versionSkew";

type Release = readonly [release: string, t3Code?: string];

/** The releases a client names as apart from a server, or null when the two fit. */
function apart([release, t3Code]: Release, [serverVersion, t3CodeVersion]: Release) {
  const mismatch = resolveServerConfigVersionMismatch(
    {
      environment: {
        environmentId: EnvironmentId.make("linked"),
        label: "Linked",
        platform: { os: "linux", arch: "x64" },
        serverVersion,
        ...(t3CodeVersion === undefined ? {} : { t3CodeVersion }),
        capabilities: { repositoryIdentity: true },
      },
    },
    undefined,
    release,
    t3Code ?? null,
  );
  return mismatch && [mismatch.serverVersion, mismatch.clientVersion];
}

// Releases before 1.0.0 carry the T3 Code version in their number; .5 did not report it.
it.each<[client: Release, server: Release]>([
  [["1.0.0", "0.1.18"], ["0.1.18-lazurio.5"]],
  [
    ["1.0.0", "0.1.18"],
    ["1.0.1", "0.1.18"],
  ],
  [
    ["1.0.1", "0.1.18"],
    ["1.0.0", "0.1.18"],
  ],
  [["0.1.18-lazurio.6", "0.1.18"], ["0.1.18-lazurio.5"]],
  [
    ["0.1.18-lazurio.6", "0.1.18"],
    ["1.0.0", "0.1.18"],
  ],
])("fits %s with %s on the same T3 Code version", (client, server) => {
  expect(apart(client, server)).toBeNull();
});

it("names a server on an older T3 Code version by its release", () => {
  expect(apart(["1.0.0", "0.1.18"], ["0.1.17-lazurio.4"])).toEqual(["0.1.17-lazurio.4", "1.0.0"]);
  expect(apart(["1.1.0", "0.1.19"], ["1.0.1", "0.1.18"])).toEqual(["1.0.1", "1.1.0"]);
});

it("accepts a server on a newer T3 Code version", () => {
  expect(apart(["1.0.0", "0.1.18"], ["1.1.0", "0.1.19"])).toBeNull();
  expect(apart(["1.0.0", "0.1.18"], ["0.1.19"])).toBeNull();
});

it("compares the releases when the client runs from source", () => {
  expect(apart(["0.1.17"], ["0.1.17", "0.1.17"])).toBeNull();
  expect(apart(["0.1.17"], ["0.1.16"])).toEqual(["0.1.16", "0.1.17"]);
});
