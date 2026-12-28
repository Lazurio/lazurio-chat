import { MessagesSquareIcon } from "lucide-react";

import { cn } from "~/lib/utils";

/** The mark of the main Chat, on its card, in search and beside its answers. */
export function MainChatIcon({ className }: { readonly className?: string | undefined }) {
  return (
    <MessagesSquareIcon
      aria-hidden="true"
      data-slot="main-chat-icon"
      className={cn("size-3.5 shrink-0 text-icon-muted", className)}
    />
  );
}
