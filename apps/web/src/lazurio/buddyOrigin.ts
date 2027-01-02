import type { ServerAuthDescriptor } from "@t3tools/contracts/auth";

type Origins = Pick<ServerAuthDescriptor, "externalOrigin" | "lazurioBuddyOrigin">;

let origins: Origins = {};

/** Takes the server's addresses from what it says before the sign-in, so the first render has them. */
export function noteServerOrigins({ externalOrigin, lazurioBuddyOrigin }: Origins): void {
  origins = {
    ...(externalOrigin === undefined ? {} : { externalOrigin }),
    ...(lazurioBuddyOrigin === undefined ? {} : { lazurioBuddyOrigin }),
  };
}

/** Whether this page is Buddy's window: it stands on the address that the server names for it. */
export const isBuddyWindow = (): boolean =>
  origins.lazurioBuddyOrigin !== undefined && origins.lazurioBuddyOrigin === window.location.origin;

/** The address of the whole Chat, which has everything that Buddy's window does not show. */
export const wholeChatOrigin = (): string | undefined => origins.externalOrigin;
