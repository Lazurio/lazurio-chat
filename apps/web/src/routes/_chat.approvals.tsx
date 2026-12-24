import { createFileRoute } from "@tanstack/react-router";

import { ApprovalsPage } from "../lazurio/ApprovalsPage";

export const Route = createFileRoute("/_chat/approvals")({ component: ApprovalsPage });
