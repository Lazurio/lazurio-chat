import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@t3tools/client-runtime/providerUpdateRequiredModels";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { M } from "gt-react";

/**
 * What the picker says about models that need a newer client. Where updates are off it names only
 * the version: the version advisory would add other ways to update, commands included.
 */
export function modelPickerUpdateNotice(input: {
  readonly provider: ServerProvider;
  readonly searchQuery: string;
  readonly updatesOff: boolean;
  readonly messages: M;
  readonly locale: string;
}): { readonly notice: string; readonly canUpdateInSettings: boolean } | null {
  const { versionAdvisory: _versionAdvisory, ...withoutAdvisory } = input.provider;
  const notice = formatProviderUpdateRequiredNotice(
    input.updatesOff ? withoutAdvisory : input.provider,
    input.searchQuery,
    input.messages,
    input.locale,
  );
  return notice === null
    ? null
    : {
        notice,
        canUpdateInSettings:
          !input.updatesOff && !providerUpdateChannelLags(input.provider, input.searchQuery),
      };
}
