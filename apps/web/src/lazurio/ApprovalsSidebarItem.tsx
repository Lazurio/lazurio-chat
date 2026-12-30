import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleDotIcon, ListChecksIcon } from "lucide-react";
import { use } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "~/components/ui/sidebar";
import { useApprovalsCount } from "./approvalsState";
import { ShellPanel } from "./shellPanelState";

export function useApprovalsEntry() {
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

/** The entry in the sidebar's footer. The Lazurio panel has its own: a row, or a tile on a phone. */
export function ApprovalsSidebarItem() {
  return use(ShellPanel) === null ? <SidebarEntry /> : null;
}

/** The entry in the wide sidebar, drawn like the rows of the Lazurio panel above it. */
export function ApprovalsRow() {
  const { count, name, label } = useApprovalsEntry();
  return (
    <Link
      to="/approvals"
      aria-label={label}
      className="flex min-h-[2.0625rem] items-center gap-2.5 rounded-md px-2.5 py-1.5 text-row font-brand text-foreground outline-none hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent aria-[current=page]:bg-accent pointer-coarse:min-h-11 [&>svg]:size-[1.0625rem] [&>svg]:shrink-0 [&>svg]:text-muted-foreground aria-[current=page]:[&>svg]:text-inherit"
    >
      <CircleDotIcon />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {count === null ? null : (
        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-sm bg-foreground/8 px-1 text-2xs tabular-nums">
          {count}
        </span>
      )}
    </Link>
  );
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
