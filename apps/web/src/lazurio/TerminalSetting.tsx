import { useGT, useMessages } from "gt-react";

import { ScopedSwitch } from "~/components/settings/ScopedSwitch";
import { useSettingsScope } from "~/components/settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "~/components/settings/useScopedSettings";
import { TERMINAL_ITEM } from "./terminal";
import { worksInFolder } from "./workFolder";

/** What most people never need. It is one choice for the whole Environment, on every device. */
export function TerminalSetting() {
  const gt = useGT();
  const messages = useMessages();
  const { environments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  if (!environments.some(({ serverConfig }) => worksInFolder(serverConfig))) return null;
  const title = messages(TERMINAL_ITEM.title);
  return (
    <SettingsSection id="advanced-users" title={gt`For advanced users`}>
      <SettingsRow
        id={TERMINAL_ITEM.id}
        serverScoped
        settingKeys={["lazurioTerminal"]}
        title={title}
        description={gt`Show the terminal in Chat and in the right panel, on a computer and on a phone.`}
        control={
          <ScopedSwitch
            settingKeys={["lazurioTerminal"]}
            checked={settings.lazurioTerminal}
            onCheckedChange={(checked) => updateSettings({ lazurioTerminal: Boolean(checked) })}
            aria-label={title}
          />
        }
      />
    </SettingsSection>
  );
}
