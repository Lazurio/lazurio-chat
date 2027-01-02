import type { ScopedThreadRef } from "@t3tools/contracts/environment";

const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

/**
 * The address in the whole Chat of a link to another thread: one of Buddy's Environment, or one
 * that it reaches through a linked Environment. His window shows only his own conversation. Null
 * for any other link, such as a file's path, and without the address of Chat.
 */
export function otherThreadUrl(
  href: string,
  from: {
    readonly page: string;
    readonly chat: string | undefined;
    readonly buddy: ScopedThreadRef;
  },
): string | null {
  if (from.chat === undefined || !URL.canParse(href)) return null;
  const { origin, pathname, search, hash } = new URL(href);
  if (origin !== from.page) return null;
  const segments = pathname.split("/").filter((segment) => segment !== "");
  const url = `${from.chat}${pathname}${search}${hash}`;
  if (segments[0] === "linked" && segments.length === 4) return url;
  const [environmentId, threadId, ...rest] =
    segments[0] === "threads" ? segments.slice(1) : segments;
  if (environmentId === undefined || threadId === undefined || rest.length > 0) return null;
  return decoded(environmentId) === from.buddy.environmentId &&
    decoded(threadId) !== from.buddy.threadId
    ? url
    : null;
}
