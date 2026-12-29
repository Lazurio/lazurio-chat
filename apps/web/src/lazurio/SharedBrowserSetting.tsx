import { useGT, useMessages } from "gt-react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { SHARED_BROWSER_ITEM } from "./sharedBrowser";

/** Stands where T3 lists its browser profiles. There is nothing to add, rename or choose. */
export function SharedBrowserSetting() {
  const gt = useGT();
  const messages = useMessages();
  return (
    <SettingsRow
      id={SHARED_BROWSER_ITEM.id}
      title={messages(SHARED_BROWSER_ITEM.title)}
      description={gt`The people and agents of a Lazurio Environment share one browser and its sign-ins. Only an incognito window stays apart.`}
    />
  );
}
