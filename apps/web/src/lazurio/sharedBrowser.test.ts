import { expect, it } from "vite-plus/test";

import { browserSettingsFor } from "./sharedBrowser";

const lazurio = { serverConfig: { lazurioManagedFolder: "/workspace/Lazurio" } };
const other = { serverConfig: {} };
const unknown = { serverConfig: null };

it("keeps T3's profiles in Settings for every environment that is not Lazurio's", () => {
  expect(browserSettingsFor([])).toEqual({ shared: false, profiles: true });
  expect(browserSettingsFor([other, unknown])).toEqual({ shared: false, profiles: true });
  expect(browserSettingsFor([lazurio, other])).toEqual({ shared: true, profiles: true });
  expect(browserSettingsFor([lazurio, unknown])).toEqual({ shared: true, profiles: true });
  expect(browserSettingsFor([lazurio, lazurio])).toEqual({ shared: true, profiles: false });
});
