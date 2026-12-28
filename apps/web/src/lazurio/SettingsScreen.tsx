import { useNavigate } from "@tanstack/react-router";

import { useSettingsSearchTarget } from "~/components/settings/settingsLayout";
import { ScreenView } from "./ScreenView";
import { ENVIRONMENT_THEME_ID } from "./settings";

/**
 * A section of the Platform inside T3's Settings. One element shows them all, so moving between
 * them only changes its place and its frame does not load again.
 */
export function SettingsScreen({ section }: { readonly section: string }) {
  const navigate = useNavigate();
  return (
    <ScreenView
      screen="settings"
      at={section}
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

// The screen's page has margins of 1.25rem, or 1.5rem from 40rem of width, and room for a
// scrollbar, which iOS lays over the page instead.
const PAST_THE_MARGINS =
  "[--margin:--spacing(5)] @min-[37rem]:[--margin:--spacing(6)] mx-[calc(-1*var(--margin)-var(--app-scrollbar-width))] supports-[-webkit-touch-callout:none]:mx-[calc(-1*var(--margin))]";

/**
 * The theme that the whole Environment shares, as a part of Appearance. The screen draws its own
 * heading and page margins, so the margins are cut off to line its card up with the others. It
 * does not say how tall it is: a taller one scrolls inside.
 */
export function EnvironmentThemeSection() {
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(ENVIRONMENT_THEME_ID);
  return (
    <div
      id={ENVIRONMENT_THEME_ID}
      ref={targetRef}
      tabIndex={-1}
      className="@container outline-none"
    >
      <div className="h-57 overflow-hidden @min-[35rem]:h-37">
        <div className={`-mt-6 flex h-[calc(100%+4.5rem)] flex-col ${PAST_THE_MARGINS}`}>
          <SettingsScreen section="theme" />
        </div>
      </div>
    </div>
  );
}
