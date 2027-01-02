import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
import { formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { usageSourceMessages } from "@t3tools/shared/usageFormatCopy";
import { isModelCostUnknown, type MergedUsage } from "@t3tools/shared/usageMerge";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import type { ReactNode } from "react";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { PROVIDER_PRESENTATION } from "~/components/usage/usageProviders";
import { WINDOW_OPTIONS } from "~/components/usage/usageShortcuts";
import styles from "./phoneUsage.module.css";

// Usage on a phone is one page: what is left of the limits and when they come back, then what was
// used and what it cost. T3's choice of environments and providers stays on a computer.

export function PhoneUsageHeader({
  refreshing,
  onRefresh,
}: {
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  return (
    <div className={styles.header}>
      <h1>{gt`Usage`}</h1>
      <Button
        onClick={onRefresh}
        aria-label={gt`Refresh usage`}
        aria-busy={refreshing}
        disabled={refreshing}
        size="icon"
        variant="ghost"
      >
        <RefreshIcon size="sm" refreshing={refreshing} />
      </Button>
    </div>
  );
}

export function PhoneUsageSpend({
  environments,
  usage,
  loading,
  days,
  onDaysChange,
  children,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  /** Null until the first answer. */
  readonly usage: MergedUsage | null;
  readonly loading: boolean;
  readonly days: number;
  readonly onDaysChange: (days: number) => void;
  /** What the numbers leave out. It shows also where there are none. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  if (environments.every(({ error, summary }) => error !== null && summary === null)) {
    return (
      <section className={styles.spend} aria-labelledby="phone-usage-spend">
        <h2 id="phone-usage-spend">{gt`Tokens and cost`}</h2>
        {children}
      </section>
    );
  }
  const unpricedShare = usage?.costQuality.unpricedShare ?? 0;
  const unpriced = formatPercent(unpricedShare, undefined, locale);
  const sources = environments.flatMap(({ summary }) => summary?.sources ?? []);
  const cost = (value: number) => (usage === null ? "–" : formatUsd(value, locale));
  const tokens = (value: number) => (usage === null ? "–" : formatTokens(value, locale));
  return (
    <section className={styles.spend} aria-labelledby="phone-usage-spend" aria-busy={loading}>
      <h2 id="phone-usage-spend">{gt`Tokens and cost`}</h2>
      <ToggleGroup
        aria-label={gt`Usage period`}
        variant="segmented"
        className="w-full"
        value={[String(days)]}
        onValueChange={([next]) => {
          if (next) onDaysChange(Number(next));
        }}
      >
        {WINDOW_OPTIONS.map((option) => (
          <Toggle key={option.days} value={String(option.days)}>
            {/* "Past 24h" does not fit a quarter of a phone in every language. */}
            {option.days === 1 ? gt`24 h` : m(option.label)}
          </Toggle>
        ))}
      </ToggleGroup>
      <dl className={styles.totals}>
        <div>
          <dt>{gt`Cost`}</dt>
          <dd>{cost(usage?.costUsd ?? 0)}</dd>
          <dd className={styles.note}>{gt`API estimate`}</dd>
        </div>
        <div>
          <dt>{gt`Tokens`}</dt>
          <dd>{tokens(usage?.totalTokens ?? 0)}</dd>
        </div>
      </dl>
      {unpricedShare > 0 ? (
        <p className={styles.note}>
          <T>
            API estimate excludes <Var>{unpriced}</Var> unpriced records.
          </T>
        </p>
      ) : null}
      {usageSourceMessages(sources, m).map((message) => (
        <p key={message} className={styles.note}>
          {message}
        </p>
      ))}
      {children}
      {usage === null || usage.models.length === 0 ? null : (
        <ul className={styles.models}>
          {usage.models.map((model) => {
            const provider = PROVIDER_PRESENTATION[model.provider];
            return (
              <li key={`${model.provider}:${model.model}`}>
                <ProviderInstanceIcon
                  driverKind={provider.driverKind}
                  displayName={provider.label}
                  iconClassName="size-4"
                />
                <span>{model.model}</span>
                <span className={styles.note}>{tokens(model.totalTokens)}</span>
                <b>{isModelCostUnknown(model) ? "–" : cost(model.costUsd)}</b>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
