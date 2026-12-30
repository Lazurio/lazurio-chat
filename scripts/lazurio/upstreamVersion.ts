// oxlint-disable-next-line effecttsgo/node-builtin-import -- Build configs read the record before an Effect runtime exists.
import * as NodeFS from "node:fs";

/**
 * The T3 Code version the source is based on, from the record in UPSTREAM.md. The manifests cannot
 * tell: T3 Code raises their version only after it tags a release, and a release build stamps ours.
 */
export function readUpstreamVersion(): string {
  const record = NodeFS.readFileSync(new URL("../../UPSTREAM.md", import.meta.url), "utf8");
  const version = /^\| Stable release tag +\| `v(\d+\.\d+\.\d+)` +\|$/m.exec(record)?.[1];
  if (version === undefined) throw new Error("UPSTREAM.md names no stable release tag.");
  return version;
}
