import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";

/** Rows the agent speaks or works in. The rest are notes about the thread itself. */
const isReply = (row: MessagesTimelineRow): boolean => {
  switch (row.kind) {
    case "message":
      return row.message.role === "assistant";
    case "event":
      return row.projectedItem.item.type === "subagent";
    case "worktree-setup":
    case "context-compaction":
    case "assistant-meta":
    case "home-widget":
      return false;
    default:
      return true;
  }
};

/** Marks the row each reply opens with, however many rows the reply then takes. */
export function withReplyHeadings(rows: ReadonlyArray<MessagesTimelineRow>): MessagesTimelineRow[] {
  let answered = false;
  return rows.map((row) => {
    if (row.kind === "message" && row.message.role === "user") answered = false;
    if (answered || !isReply(row)) return row;
    answered = true;
    return { ...row, opensReply: true };
  });
}
