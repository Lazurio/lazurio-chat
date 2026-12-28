import { useMessages } from "gt-react";
import { use } from "react";

import { TimelineRowCtx } from "~/components/chat/timelineRowContext";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "~/timestampFormat";
import { LazurioStone } from "./LazurioStone";

const AGENT_NAME = "Lazurio";

/** Who answers and since when. Each message keeps its own heading for assistive technology. */
export function ReplyHeading({ createdAt }: { readonly createdAt: string | null }) {
  const { timestampFormat } = use(TimelineRowCtx);
  const m = useMessages();
  return (
    <div className="flex min-h-6 select-none items-center gap-2 px-1 pb-3 text-row">
      <LazurioStone className="size-5.5" />
      <span aria-hidden="true" className="font-lead text-foreground">
        {AGENT_NAME}
      </span>
      {createdAt === null ? null : (
        <SharedTooltipTrigger
          render={<span className="text-xs text-muted-foreground tabular-nums" />}
          label={formatChatTimestampTooltip(createdAt, timestampFormat, m)}
        >
          {formatDayAwareTimestamp(createdAt, timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
    </div>
  );
}
