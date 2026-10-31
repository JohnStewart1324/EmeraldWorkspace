import type { AccountDailyGain } from "../types/portfolio";
import { formatMoney, formatPercent, signedToneClass } from "../lib/format";

type AccountDailyGainsProps = {
  gains: AccountDailyGain[];
};

export function AccountDailyGains({ gains }: AccountDailyGainsProps) {
  if (!gains.length) {
    return null;
  }

  return (
    <section className="account-daily-summary surface" aria-labelledby="account-daily-summary-title">
      <div className="account-daily-summary-header">
        <div>
          <p className="account-daily-summary-eyebrow">Account performance</p>
          <h2 id="account-daily-summary-title">Today&apos;s gain by account</h2>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="account-daily-summary-table">
          <thead>
            <tr>
              <th>Account</th>
              <th>Today&apos;s gain</th>
              <th>Return</th>
            </tr>
          </thead>
          <tbody>
            {gains.map((gain) => {
              const moneyTone = signedToneClass(gain.daily_gain_loss.amount);
              const percentTone = signedToneClass(gain.daily_gain_loss_percent);
              return (
                <tr key={gain.account_id}>
                  <td>{gain.account_name}</td>
                  <td className={`tabular-nums ${moneyTone}`}>{formatMoney(gain.daily_gain_loss)}</td>
                  <td className={`tabular-nums ${percentTone}`}>{formatPercent(gain.daily_gain_loss_percent)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
