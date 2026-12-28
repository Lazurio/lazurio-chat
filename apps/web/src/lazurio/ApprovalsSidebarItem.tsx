import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleDotIcon, ListChecksIcon } from "lucide-react";
import { use } from "react";

import { Badge } from "~/components/ui/badge";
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
      className="flex min-h-9 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-foreground outline-none hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-semibold pointer-coarse:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground aria-[current=page]:[&>svg]:text-inherit"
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

/** The entry under More on a phone, drawn like the tiles of the Lazurio panel below it. */
export function ApprovalsTile() {
  const { count, name, label, open } = useApprovalsEntry();
  return (
    <div className="mb-3 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
      <button
        type="button"
        aria-label={label}
        className="flex min-h-26 cursor-pointer flex-col items-start justify-between rounded-xl bg-popover p-3.5 text-left text-sm outline-none inset-ring inset-ring-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={open}
      >
        <span className="flex w-full items-start justify-between">
          <ListChecksIcon className="size-6" />
          {count === null ? null : <Badge>{count}</Badge>}
        </span>
        {name}
      </button>
    </div>
  );
}
