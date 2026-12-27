import { createFileRoute } from "@tanstack/react-router";

import { ScreenPage } from "../lazurio/ScreenPage";
import { screenPlace } from "../lazurio/screens";

export const Route = createFileRoute("/_chat/lazurio/$screen")({
  // The key stays when it is empty, so a raw value does not survive the router's search merge.
  validateSearch: (raw: Record<string, unknown>): { at?: string | undefined } => ({
    at: screenPlace(raw.at),
  }),
  component: function ScreenRoute() {
    const { screen } = Route.useParams();
    const { at } = Route.useSearch();
    return <ScreenPage screen={screen} at={at} />;
  },
});
