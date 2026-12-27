import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListChecksIcon } from "lucide-react";
import { use } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "~/components/ui/sidebar";
import { useApprovalsCount } from "./approvalsState";
import { ShellPanel } from "./shellPanelState";

function useApprovalsEntry() {
  const gt = useGT();
  const navigate = useNavigate();
  const count = useApprovalsCount();
  return {
    count,
    name: gt`Approvals`,
    label: count === null ? gt`Approvals` : gt`Approvals, ${{ count }} waiting`,
    open: () => void navigate({ to: "/approvals" }),
  };
}

/** The entry in the sidebar. On a phone with the Lazurio panel, the tile under More replaces it. */
export function ApprovalsSidebarItem() {
  const { isMobile } = useSidebarMobile();
  return isMobile && use(ShellPanel) !== null ? null : <SidebarEntry />;
}

function SidebarEntry() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { count, label, open } = useApprovalsEntry();
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            size="icon"
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              open();
            }}
          >
            <ListChecksIcon />
            {count === null ? null : (
              <span
                aria-hidden
                className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-medium text-primary-foreground tabular-nums ring-2 ring-sidebar"
              >
                {count}
              </span>
            )}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

/** The entry under More on a phone, drawn like the tiles of the Lazurio panel below it. */
export function ApprovalsTile() {
  const { count, name, label, open } = useApprovalsEntry();
  return (
    <div className="mb-3 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
      <Button
        variant="ghost"
        aria-label={label}
        className="h-auto min-h-26 flex-col items-start justify-between rounded-xl bg-popover p-3.5 text-[15px] font-normal inset-ring inset-ring-border"
        onClick={open}
      >
        <span className="flex w-full items-start justify-between">
          <ListChecksIcon className="size-6" />
          {count === null ? null : <Badge className="tabular-nums">{count}</Badge>}
        </span>
        {name}
      </Button>
    </div>
  );
}
