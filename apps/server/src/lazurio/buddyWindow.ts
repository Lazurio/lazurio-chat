import { folders, isBuddyMain } from "./folder.ts";

/** The address that the host gave Buddy's window. The gateway leads it to this server. */
const declared = () => process.env.T3CODE_LAZURIO_BUDDY_ORIGIN;

/** A bare HTTPS origin, or plain HTTP on this machine, where a developer runs both addresses. */
export function bareOrigin(value: string | undefined): string | undefined {
  if (value === undefined || !URL.canParse(value)) return undefined;
  const { protocol, hostname, origin, href } = new URL(value);
  const secure =
    protocol === "https:" ||
    (protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname));
  return secure && href === `${origin}/` ? origin : undefined;
}

/** The address of Buddy's window. None where he is not the main Chat, whatever the host says. */
const buddyOrigin = () => (isBuddyMain(folders) ? bareOrigin(declared()) : undefined);

/** Whether the host named an address that his window cannot have. */
export const refusesBuddyOrigin = () => declared() !== undefined && buddyOrigin() === undefined;

/**
 * Whether the gateway alone says who may frame the page at `url`: on the address of Buddy's window,
 * where it names the Environments that show him. Chat's own refusal beside it would allow nobody.
 */
export function framedByGateway(url: URL): boolean {
  const origin = buddyOrigin();
  return origin !== undefined && url.host === new URL(origin).host;
}

/** What the page has to know before it signs in. */
export const buddyWindowDescriptor = () => {
  const origin = buddyOrigin();
  return origin === undefined ? {} : { lazurioBuddyOrigin: origin };
};
