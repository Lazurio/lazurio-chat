import { T } from "gt-react";

import { LazurioStone } from "./LazurioStone";

/** What a new Chat opens with. On a phone the composer sits below, so the greeting is just words. */
export function ChatGreeting() {
  return (
    <div className="flex flex-col items-center pb-2 text-center">
      <LazurioStone className="mb-7 size-7 phone:hidden [@media(max-height:28rem)]:hidden" />
      <h1 className="text-3xl leading-tight font-greeting tracking-greeting text-foreground phone:text-greeting phone:font-greeting-phone phone:tracking-greeting-phone">
        <T context="greeting in a new chat, before the first message">Hello</T>
      </h1>
      <p className="mt-7 text-sm text-foreground phone:mt-0.5 phone:text-greeting phone:leading-tight phone:tracking-greeting-phone phone:text-muted-foreground [@media(max-height:28rem)]:hidden">
        <T>How can I help you today?</T>
      </p>
    </div>
  );
}
