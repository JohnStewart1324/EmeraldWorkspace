import type { AccountDailyGain } from "../types/portfolio";
import { formatMoney, formatPercent } from "../lib/format";

type AccountDailyGainsProps = {
  gains: AccountDailyGain[];
};

export function AccountDailyGains({ gains }: AccountDailyGainsProps) {
  if (!gains.length) {
    return null;
  }

  return (
    <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {gains.map((gain) => {
        const tone = gain.daily_gain_loss.amount >= 0 ? "text-primary-700" : "text-red-700";
        return (
          <article
            key={gain.account_id}
            className="surface p-4"
          >
            <p className="text-sm font-medium text-ink-500">Today&apos;s Gain</p>
            <p className="mt-1 text-base font-semibold text-ink-900">{gain.account_name}</p>
            <p className={`mt-2 text-2xl font-semibold tabular-nums ${tone}`}>
              {formatMoney(gain.daily_gain_loss)}
            </p>
            <p className={`text-sm tabular-nums ${tone}`}>
              {formatPercent(gain.daily_gain_loss_percent)}
            </p>
          </article>
        );
      })}
    </section>
  );
}
