import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ServerSettings, type ServerSettingsPatch } from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Server-only provenance. It travels in the same atomic file as the override,
// never through a client's settings patch. A null receipt protects a manual reset.
export const Receipt = Schema.Struct({
  projectId: ProjectId,
  selection: Schema.NullOr(ModelSelection),
});
export type Receipt = typeof Receipt.Type;

const decodeReceipt = Schema.decodeUnknownOption(Receipt);
export function readReceipt(file: unknown) {
  if (!file || typeof file !== "object" || !("lazurioModel" in file)) return undefined;
  return Option.getOrUndefined(decodeReceipt(file.lazurioModel));
}

export function afterPatch(receipt: Receipt | undefined, patch: ServerSettingsPatch) {
  if (!receipt || !Object.hasOwn(patch.projectSettingsOverrides ?? {}, receipt.projectId))
    return receipt;
  // A full project replacement can affirm the identical model, or remove it to inherit.
  return { projectId: receipt.projectId, selection: null };
}

export function recommendation(
  settings: ServerSettings,
  projectId: ProjectId,
  receipt: Receipt | undefined,
) {
  const value = settings.projectSettingsOverrides[projectId]?.defaultModelSelection;
  const previous = receipt?.projectId === projectId ? receipt : undefined;
  const lastManaged = previous?.selection ?? null;
  const writable =
    previous === undefined
      ? value === undefined
      : lastManaged !== null && Equal.equals(lastManaged, value);
  // An explicit project override (even null) predates management, or a settings
  // save retired our receipt. A missing override or a policy mismatch alone proves nothing.
  const manual = previous === undefined ? value !== undefined : previous.selection === null;
  return {
    writable,
    response: {
      version: 1 as const,
      current: value ?? null,
      lastManaged,
      ...(manual ? { manual: true as const } : {}),
    },
  };
}
