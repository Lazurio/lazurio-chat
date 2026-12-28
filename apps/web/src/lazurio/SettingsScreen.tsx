import { useNavigate } from "@tanstack/react-router";

import { useSettingsSearchTarget } from "~/components/settings/settingsLayout";
import { ScreenView } from "./ScreenView";
import { ENVIRONMENT_THEME_ID } from "./settings";

/**
 * A section of the Platform inside T3's Settings. One element shows them all, so moving between
 * them only changes its place and its frame does not load again.
 */
export function SettingsScreen({
  section,
  fit = false,
}: {
  readonly section: string;
  readonly fit?: boolean;
}) {
  const navigate = useNavigate();
  return (
    <ScreenView
      screen="settings"
      at={section}
      fit={fit}
      onNavigate={(at) =>
        // Like a click on a section, it takes no history entry of its own: Back leaves Settings.
        void navigate({
          to: "/settings/lazurio/$section",
          params: { section: at || "start" },
          replace: true,
        })
      }
    />
  );
}

/** The theme that the whole Environment shares, as a part of Appearance. */
export function EnvironmentThemeSection() {
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(ENVIRONMENT_THEME_ID);
  return (
    // Keeps its usual height while the screen loads, so what is below does not move.
    <div
      id={ENVIRONMENT_THEME_ID}
      ref={targetRef}
      tabIndex={-1}
      className="min-h-33.5 outline-none phone:min-h-53"
    >
      <SettingsScreen section="theme" fit />
    </div>
  );
}
