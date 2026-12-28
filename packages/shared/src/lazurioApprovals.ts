// What an attempt to pass an item on still has to write. The answer to a write can get lost, so
// only GitHub knows what it has. Every attempt reads that first and adds what is missing. The
// server does so for an issue, the web app for a pull request.

export const sameLogin = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

/** The item goes from `unassign` to `assign`. Null when that side has nobody to change. */
export interface ApprovalMove {
  readonly assign: string | null;
  readonly unassign: string | null;
  /** Both have the item afterwards. */
  readonly keep?: boolean | undefined;
  /** Who had the item on the person's screen. */
  readonly seen?: ReadonlyArray<string> | undefined;
}

/**
 * Who still has to be added and removed, or null when the item went elsewhere meanwhile: neither
 * of the two has it any more, or somebody does whom the person did not see.
 */
export function missingOf(
  { assign, unassign, keep, seen }: ApprovalMove,
  holders: ReadonlyArray<string>,
): { readonly add: boolean; readonly remove: boolean } | null {
  const holds = (login: string) => holders.some((holder) => sameLogin(holder, login));
  const add = assign !== null && !holds(assign);
  const gone = unassign !== null && !holds(unassign);
  const isUnseen = (holder: string) =>
    ![...(seen ?? []), assign ?? ""].some((login) => sameLogin(login, holder));
  if ((add && gone) || (seen !== undefined && holders.some(isUnseen))) return null;
  return { add, remove: unassign !== null && !gone && keep !== true };
}

/**
 * The text as GitHub gets it. The last line, which GitHub does not show, names this one sending,
 * so the same words from another window or an agent are never taken for it.
 */
export const sentBody = (text: string, id: string) => `${text}\n\n<!-- lazurio:sent ${id} -->`;

/** GitHub has this very text from the account, the line `sentBody` added included. */
export const isSaid = (
  comments: ReadonlyArray<{
    readonly author: { readonly login: string } | null;
    readonly body: string;
  }>,
  login: string,
  body: string,
) =>
  comments.some(
    (comment) =>
      comment.author !== null &&
      sameLogin(comment.author.login, login) &&
      comment.body.trim() === body.trim(),
  );
