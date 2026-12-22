import * as Schema from "effect/Schema";

import { readPrimaryEnvironmentTarget } from "../environments/primary/target";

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

// Only the gateway that admitted this page can pair it with its own T3 server.
export async function requestWebPairing(
  externalOrigin: string | undefined,
): Promise<string | null> {
  if (
    externalOrigin === undefined ||
    externalOrigin !== window.location.origin ||
    window.desktopBridge !== undefined ||
    window.location.protocol !== "https:" ||
    readPrimaryEnvironmentTarget()?.source !== "window-origin"
  ) {
    return null;
  }

  const url = new URL("/.lazurio/chat/pairing", externalOrigin);
  try {
    const response = await fetch(url.href, {
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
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
