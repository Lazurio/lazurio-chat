import { T } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { ShellPageHeader, useShellPhoneHeader } from "./shellPanel";

/**
 * The header of a page outside Chat: the way back and what the page can do. The page says its name
 * itself, large and over its content. On a phone the way back is one of the options.
 */
export function PageHeader({
  actions,
  options,
}: {
  readonly actions?: ReactNode;
  /** The same actions for the phone's options. */
  readonly options?: ReactNode;
}) {
  const phone = useShellPhoneHeader();
  const navigateToMainApp = useNavigateToMainApp();
  return (
    <WorkspacePageHeader
      electron={isElectron}
      className="relative bg-background not-phone:border-b not-phone:border-border"
    >
      {phone ? (
        <ShellPageHeader>{options}</ShellPageHeader>
      ) : (
        <div className="ms-auto flex items-center gap-2 [-webkit-app-region:no-drag]">
          <Button
            size="xs"
            variant="outline"
            className="sm:h-7"
            onClick={() => void navigateToMainApp()}
          >
            <ArrowLeftIcon />
            <T>Back to Chat</T>
          </Button>
          {actions}
        </div>
      )}
    </WorkspacePageHeader>
  );
}
