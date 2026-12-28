import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useMessages } from "gt-react";
import { use } from "react";

import { TimelineRowCtx } from "~/components/chat/timelineRowContext";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useThreadWorkspace } from "~/state/entities";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "~/timestampFormat";
import { LazurioStone } from "./LazurioStone";
import { MAIN_CHAT_NAME, useIsMainChatProject } from "./mainChat";
import { MainChatIcon } from "./MainChatIcon";

const AGENT_NAME = "Lazurio";

/** Who answers and since when. Each message keeps its own heading for assistive technology. */
export function ReplyHeading({ createdAt }: { readonly createdAt: string | null }) {
  const { timestampFormat, threadRef } = use(TimelineRowCtx);
  const m = useMessages();
  const workspace = useThreadWorkspace(threadRef);
  // Also in a side chat, where the same agent answers.
  const isMainChat = useIsMainChatProject(
    threadRef && workspace && scopeProjectRef(threadRef.environmentId, workspace.projectId),
  );
  return (
    <div className="flex min-h-6 select-none items-center gap-2 px-1 pb-3 text-row">
      {isMainChat ? (
        <span className="flex size-5.5 shrink-0 items-center justify-center rounded-full bg-foreground/8">
          <MainChatIcon className="text-foreground" />
        </span>
      ) : (
        <LazurioStone className="size-5.5" />
      )}
      <span aria-hidden="true" className="font-lead text-foreground">
        {isMainChat ? m(MAIN_CHAT_NAME) : AGENT_NAME}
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
