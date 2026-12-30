import packageJson from "../../package.json" with { type: "json" };

declare const __T3_CODE_VERSION__: string | undefined;

/** The T3 Code version under this release's own number. Run from source, the manifest names it. */
export const T3_CODE_VERSION =
  typeof __T3_CODE_VERSION__ === "undefined" ? packageJson.version : __T3_CODE_VERSION__;
