import { useGT, useMessages } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { formatDayAwareTimestamp } from "~/timestampFormat";

/** "today 9:20", "yesterday at 9:20", then the date. */
export function useApprovalTime() {
  const gt = useGT();
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (at: string) => {
    const time = formatDayAwareTimestamp(at, timestampFormat, Date.now(), undefined, resolve);
    return new Date(at).toDateString() === new Date().toDateString() ? gt`today ${{ time }}` : time;
  };
}
