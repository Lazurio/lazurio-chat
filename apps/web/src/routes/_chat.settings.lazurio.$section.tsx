import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "../lazurio/SettingsScreen";

export const Route = createFileRoute("/_chat/settings/lazurio/$section")({
  component: function LazurioSettingsRoute() {
    const { section } = Route.useParams();
    return <SettingsScreen section={section} />;
  },
});
