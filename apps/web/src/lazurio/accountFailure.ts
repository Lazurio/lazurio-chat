import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { type M, msg } from "gt-react";

/** Why the server keeps the account of a locked instance. It answers in English. */
const REFUSALS: ReadonlyArray<string> = [
  msg("Sign out before signing in with another account."),
  msg("Could not check whether an account is already signed in. Try again."),
];

/** Why an account command failed, or null when it failed without an error. */
export const accountFailureText = (failure: unknown, m: M) =>
  failure instanceof Error && REFUSALS.includes(failure.message)
    ? m(failure.message)
    : thrownErrorMessage(failure, m);
