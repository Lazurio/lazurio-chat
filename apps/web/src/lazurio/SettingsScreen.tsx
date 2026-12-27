import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { ScreenContent } from "./ScreenPage";
import { useLazurioSettings } from "./settings";

/**
 * A section of the Platform inside T3's Settings. One element shows them all, so moving between
 * them only changes its place and its frame does not load again.
 */
export function SettingsScreen({ section }: { readonly section: string }) {
  const navigate = useNavigate();
  return (
    <ScreenContent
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
      // The frame keeps its keys, so the shell passes on an Escape that nothing in it used. Given
      // to the dialog as a key, it closes the way it always does and returns the focus.
      onClose={(element) =>
        element.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        )
      }
    />
  );
}

/** Leads from Appearance to the theme that the whole Environment shares. */
export function EnvironmentThemeSection() {
  const gt = useGT();
  if (!useLazurioSettings()) return null;
  return (
    <SettingsSection title={gt`Environment theme`}>
      <SettingsRow
        title={gt`Colors of Chat, Apps, and Automation`}
        description={gt`They apply to the whole Environment, not only to this browser.`}
        control={
          <Button
            render={<Link to="/settings/lazurio/$section" params={{ section: "theme" }} replace />}
            size="sm"
            variant="outline"
          >
            <T>Choose</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
