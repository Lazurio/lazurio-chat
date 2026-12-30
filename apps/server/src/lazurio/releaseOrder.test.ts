import { compareSemverVersions } from "@t3tools/shared/semver";
import { expect, it } from "vite-plus/test";

import { compareExactServiceVersions, isExactServiceVersion } from "../cloud/serviceProtocol.ts";

it("orders releases across 1.0.0, for the service and for the app", () => {
  const releases = ["0.1.18-lazurio.5", "0.1.18-lazurio.6", "1.0.0", "1.0.1", "1.0.10", "1.1.0"];
  for (const [index, release] of releases.entries()) {
    expect(isExactServiceVersion(release)).toBe(true);
    for (const later of releases.slice(index + 1)) {
      expect(compareExactServiceVersions(release, later)).toBeLessThan(0);
      expect(compareExactServiceVersions(later, release)).toBeGreaterThan(0);
      expect(compareSemverVersions(release, later)).toBeLessThan(0);
    }
  }
});
