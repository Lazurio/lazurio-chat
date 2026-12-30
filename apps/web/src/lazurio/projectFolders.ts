import {
  DEFAULT_CLIENT_SETTINGS,
  type ClientSettings,
  type ClientSettingsPatch,
} from "@t3tools/contracts/settings";

/**
 * Settings are saved whole, so those saved before project folders became the default carry the old
 * default. Only a value the person set since then counts as their choice.
 */
export const withProjectFoldersDefault = (settings: ClientSettings): ClientSettings =>
  settings.boringSidebarChosen
    ? settings
    : { ...settings, boringSidebarEnabled: DEFAULT_CLIENT_SETTINGS.boringSidebarEnabled };

export const withProjectFoldersChoice = (patch: ClientSettingsPatch): ClientSettingsPatch =>
  patch.boringSidebarEnabled === undefined ? patch : { ...patch, boringSidebarChosen: true };
