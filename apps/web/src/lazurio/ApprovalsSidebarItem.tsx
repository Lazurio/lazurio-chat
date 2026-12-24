import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListChecksIcon } from "lucide-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "~/components/ui/sidebar";

/** The only link to the page. Move this element to move the entry. */
export function ApprovalsSidebarItem() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const label = gt`Approvals`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            size="icon"
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({ to: "/approvals" });
            }}
          >
            <ListChecksIcon />
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}
