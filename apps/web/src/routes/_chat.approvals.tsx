import { createFileRoute } from "@tanstack/react-router";

import { approvalsSearch } from "../lazurio/approvals.logic";
import { ApprovalsPage } from "../lazurio/ApprovalsPage";

export const Route = createFileRoute("/_chat/approvals")({
  component: ApprovalsPage,
  validateSearch: approvalsSearch,
});
