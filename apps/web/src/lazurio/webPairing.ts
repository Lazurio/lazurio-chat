import * as Schema from "effect/Schema";

import { readPrimaryEnvironmentTarget } from "../environments/primary/target";
import { isBuddyWindow } from "./buddyOrigin";

const decodePairing = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("chat-pairing"),
    credential: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,128}$/)),
    expiresAt: Schema.String.check(
      Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/),
    ),
  }),
  { onExcessProperty: "error" },
);

// The Environment gets the pairing from two runs of its t3 command and gives each 15 seconds. Whoever
// is let in has no token for the form Chat shows after giving up, so Chat waits for the whole answer.
const PAIRING_TIMEOUT_MS = 30_000;

// Only the gateway that admitted this page can pair it with its own T3 server.
export async function requestWebPairing(
  externalOrigin: string | undefined,
): Promise<string | null> {
  const { origin } = window.location;
  if (
    !(externalOrigin === origin || isBuddyWindow()) ||
    window.desktopBridge !== undefined ||
    window.location.protocol !== "https:" ||
    readPrimaryEnvironmentTarget()?.source !== "window-origin"
  ) {
    return null;
  }

  const url = new URL("/.lazurio/chat/pairing", origin);
  try {
    const response = await fetch(url.href, {
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(PAIRING_TIMEOUT_MS),
    });
    if (
      response.status !== 200 ||
      response.url !== url.href ||
      response.redirected ||
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/json"
    ) {
      return null;
    }
    const pairing = decodePairing(await response.json());
    return Date.parse(pairing.expiresAt) > Date.now() ? pairing.credential : null;
  } catch {
    return null;
  }
}
