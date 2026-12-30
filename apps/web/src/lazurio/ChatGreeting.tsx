import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { LazurioStone } from "./LazurioStone";
import { MAIN_CHAT_NAME } from "./mainChat";
import { MainChatIcon } from "./MainChatIcon";

// On a phone the composer sits below, so the greeting is just words.
const MARK = "mb-7 size-7 phone:hidden [@media(max-height:28rem)]:hidden";

function Greeting({ mark, children }: { readonly mark: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col items-center pb-2 text-center">
      {mark}
      <h1 className="text-3xl leading-tight font-greeting tracking-greeting text-foreground phone:text-greeting phone:font-greeting-phone phone:tracking-greeting-phone">
        {children}
      </h1>
      <p className="mt-7 text-sm text-foreground phone:mt-0.5 phone:text-greeting phone:leading-tight phone:tracking-greeting-phone phone:text-muted-foreground [@media(max-height:28rem)]:hidden">
        <T>How can I help you today?</T>
      </p>
    </div>
  );
}

/** What a new Chat opens with. */
export function ChatGreeting() {
  return (
    <Greeting mark={<LazurioStone className={MARK} />}>
      <T context="greeting in a new chat, before the first message">Hello</T>
    </Greeting>
  );
}

/** What the main Chat opens with, under the mark and the name it answers under. */
export function MainChatGreeting() {
  const m = useMessages();
  return (
    <Greeting mark={<MainChatIcon className={cn(MARK, "text-foreground")} />}>
      {m(MAIN_CHAT_NAME)}
    </Greeting>
  );
}
