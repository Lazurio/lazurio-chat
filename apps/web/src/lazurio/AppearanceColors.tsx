import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import { FoldedSettingsSection } from "~/components/settings/FoldedSettingsSection";
import { SettingsRow } from "~/components/settings/settingsLayout";
import { useSearchableSetting } from "~/components/settings/settingsSearch";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useTheme } from "~/hooks/useTheme";
import { themeServerSettingsAtom } from "~/state/server";
import { getThemeDefinition } from "~/themePalette";

/** Light, dark, or as the system says, in one row. */
export function AppearanceModeRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const saveFailed = useSaveFailed();
  const modes = [
    { mode: "light", name: gt`Light`, label: gt`Use light mode`, Icon: SunIcon },
    { mode: "dark", name: gt`Dark`, label: gt`Use dark mode`, Icon: MoonIcon },
    {
      mode: "system",
      name: gt`System`,
      label: gt`Follow the system appearance`,
      Icon: MonitorIcon,
    },
  ] as const;
  return (
    <SettingsRow
      {...setting("color-scheme")}
      description={modes.find(({ mode }) => mode === appearanceMode)?.name}
      control={
        <div
          role="group"
          data-compact-control
          aria-label={gt`Appearance mode`}
          className="flex gap-0.75 rounded-lg bg-muted p-0.75"
        >
          {modes.map(({ mode, label, Icon }) => (
            <SharedTooltipTrigger
              key={mode}
              label={label}
              render={
                <button
                  type="button"
                  aria-label={label}
                  aria-pressed={appearanceMode === mode}
                  className="grid h-9.5 w-10 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-primary aria-pressed:shadow-xs phone:size-11 dark:aria-pressed:bg-primary/20 forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid"
                  onClick={() => {
                    if (!setAppearanceMode(mode)) saveFailed();
                  }}
                >
                  <Icon className="size-4" />
                </button>
              }
            />
          ))}
        </div>
      }
    />
  );
}

/** What AppsTheme.tsx keeps: the theme of Apps that this browser took last. */
const SEEN_THEME_KEY = "lazurio:apps-theme";

/**
 * T3's own themes and editor, folded away: Chat takes the colors of its Environment. Who picked
 * another theme keeps it, sees its name here and can return.
 */
export function CustomThemeSection({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const { theme, themeHalves, appearanceMode, setTheme } = useTheme();
  const { defaultTheme } = useAtomValue(themeServerSettingsAtom);
  const saveFailed = useSaveFailed();
  const ofApps = document.documentElement.dataset.lazurioEnvironmentTheme;
  const picked = [...new Set([themeHalves?.light ?? theme, themeHalves?.dark ?? theme])].flatMap(
    (id) => {
      const definition = getThemeDefinition(id);
      return definition && id !== defaultTheme && id !== ofApps ? [definition.label] : [];
    },
  );
  const names = picked.join(", ");
  return (
    <FoldedSettingsSection
      id="theme"
      title={gt`Custom theme`}
      summary={names || gt`Only in this browser`}
    >
      <SettingsRow
        title={gt`Colors of the Environment`}
        description={
          names
            ? gt`This browser uses ${{ theme: names }} instead.`
            : gt`This browser follows the Environment.`
        }
        control={
          names ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                // Without a theme of its own, Chat takes the one of Apps as after a change there.
                if (!setTheme(appearanceMode)) return saveFailed();
                writeLocalStorageValue(SEEN_THEME_KEY, "", "", Schema.String);
                document.dispatchEvent(new Event("lazurio-theme"));
              }}
            >
              {gt`Follow the Environment`}
            </Button>
          ) : null
        }
      />
      <div className="px-4 py-3.5">{children}</div>
    </FoldedSettingsSection>
  );
}

function useSaveFailed() {
  const gt = useGT();
  return () =>
    void toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Couldn’t save theme selection`,
        description: gt`Try again.`,
      }),
    );
}
