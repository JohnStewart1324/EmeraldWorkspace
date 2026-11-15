import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronDown, ChevronRight, EyeOff, Eye, Repeat2, TrendingDown, TrendingUp } from "lucide-react";
import type { Account, RecurringPayment, RecurringPaymentPreference, Transaction } from "../types/portfolio";
import {
  fetchRecurringPaymentPreferences,
  fetchRecurringPayments,
  fetchTransactions,
  saveRecurringPaymentPreference
} from "../lib/api";
import { formatMoney } from "../lib/format";
import { todayDateKey } from "../lib/activityPeriods";
import {
  daysUntil,
  findRecurringPurchases,
  mergePlaidStreams,
  ordinal,
  type RecurringPurchase
} from "../lib/recurringPurchases";

type Preference = RecurringPaymentPreference["category"];
type Row = RecurringPurchase & { preference: Preference | null };

const HISTORY_MONTHS = 13;
/** Cached data is shown instantly; after this long it is also refreshed in the background. */
const CACHE_FRESH_MS = 5 * 60 * 1000;

type Stream = { accountId: string; accountName: string; payment: RecurringPayment };
type CachedLoad = {
  transactions: Transaction[];
  streams: Stream[];
  preferences: Record<string, Preference>;
  fetchedAt: number;
};

// In-memory only (cleared on reload or sign-out), keyed by the user's own account IDs.
const loadCache = new Map<string, CachedLoad>();

export function clearSubscriptionsCache() {
  loadCache.clear();
}

function historyStart(today: string) {
  const [year, month] = today.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1 - HISTORY_MONTHS, 1));
  return start.toISOString().slice(0, 10);
}

function prefKey(accountId: string | null, itemId: string) {
  return `${accountId ?? ""}::${itemId}`;
}

function money(amount: number) {
  return formatMoney({ amount, currency: "USD" });
}

function shortDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" })
    .format(new Date(`${value.slice(0, 10)}T12:00:00`));
}

function monthDay(value: string) {
  return shortDate(value).replace(/, \d{4}$/, "");
}

function relativeDay(days: number) {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}

/** Active charges first (soonest next charge on top), then inactive (most recent first). */
export function orderRecurringRows<T extends Pick<RecurringPurchase, "status" | "nextExpected" | "lastCharged" | "monthlyAmount">>(rows: T[]) {
  const active = rows
    .filter((row) => row.status === "active")
    .sort((a, b) => a.nextExpected.localeCompare(b.nextExpected) || b.monthlyAmount - a.monthlyAmount);
  const inactive = rows
    .filter((row) => row.status !== "active")
    .sort((a, b) => b.lastCharged.localeCompare(a.lastCharged) || b.monthlyAmount - a.monthlyAmount);
  return { active, inactive };
}

export function SubscriptionsPanel({
  accounts,
  todayKey = todayDateKey()
}: {
  /** Checking and credit-card accounts in scope (one account, or all on the overview). */
  accounts: Account[];
  todayKey?: string;
}) {
  const accountIds = useMemo(() => accounts.map((account) => account.id), [accounts]);
  const accountKey = accountIds.join(",");
  const accountNames = useMemo(() => Object.fromEntries(accounts.map((account) => [account.id, account.name])), [accounts]);
  const cacheKey = `${accountKey}|${todayKey}`;
  const cached = loadCache.get(cacheKey);
  const [transactions, setTransactions] = useState<Transaction[]>(cached?.transactions ?? []);
  const [streams, setStreams] = useState<Stream[]>(cached?.streams ?? []);
  const [preferences, setPreferences] = useState<Record<string, Preference>>(cached?.preferences ?? {});
  const [loading, setLoading] = useState(!cached);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    const hit = loadCache.get(cacheKey);
    if (hit) {
      // Show the cached result immediately; refresh quietly only when it is stale.
      setTransactions(hit.transactions);
      setStreams(hit.streams);
      setPreferences(hit.preferences);
      setLoading(false);
      if (!force && Date.now() - hit.fetchedAt < CACHE_FRESH_MS) return;
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const filters = { startDate: historyStart(todayKey), endDate: todayKey, limit: 10000 };
      const inScope = new Set(accountIds);
      // Plaid's recurring summaries and saved choices are best effort.
      const plaidAccounts = accounts.filter((account) => account.provider === "fidelity_access");
      const [history, plaidResults, saved] = await Promise.all([
        accountIds.length === 1
          ? fetchTransactions(accountIds[0], filters)
          : fetchTransactions(null, filters),
        Promise.all(plaidAccounts.map((account) =>
          fetchRecurringPayments(account.id)
            .then((response) => response.source === "plaid"
              ? response.payments.map((payment) => ({ accountId: account.id, accountName: account.name, payment }))
              : [])
            .catch(() => [] as Stream[])
        )),
        Promise.all(accounts.map((account) =>
          fetchRecurringPaymentPreferences(account.id)
            .then((items) => items.map((item) => [prefKey(account.id, item.stream_key), item.category] as const))
            .catch(() => [])
        ))
      ]);
      const next: CachedLoad = {
        transactions: history.filter((transaction) => transaction.account_id && inScope.has(transaction.account_id)),
        streams: plaidResults.flat(),
        preferences: Object.fromEntries(saved.flat()),
        fetchedAt: Date.now()
      };
      loadCache.set(cacheKey, next);
      setTransactions(next.transactions);
      setStreams(next.streams);
      setPreferences(next.preferences);
    } catch {
      // A failed background refresh keeps showing the cached data.
      if (!hit) setLoadError("Your transactions couldn't be loaded. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
    // accountKey captures the account list; the array itself is rebuilt on every render.
  }, [cacheKey]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the cache in step with preference changes made on this screen.
  useEffect(() => {
    const entry = loadCache.get(cacheKey);
    if (entry && entry.preferences !== preferences) loadCache.set(cacheKey, { ...entry, preferences });
  }, [cacheKey, preferences]);

  const rows: Row[] = useMemo(() => {
    const detected = findRecurringPurchases(transactions, { today: todayKey, accountNames });
    return mergePlaidStreams(detected, streams, todayKey).map((item) => ({
      ...item,
      preference: preferences[prefKey(item.accountId, item.id)] ?? null
    }));
  }, [transactions, streams, preferences, todayKey, accountNames]);

  const { active, inactive } = orderRecurringRows(rows.filter((row) => row.preference !== "hidden"));
  const hidden = rows.filter((row) => row.preference === "hidden").sort((a, b) => a.merchant.localeCompare(b.merchant));
  const monthlyTotal = active.reduce((sum, row) => sum + row.monthlyAmount, 0);
  const upcoming = active
    .map((row) => ({ row, days: daysUntil(row.nextExpected, todayKey) }))
    .filter(({ days }) => days >= -3 && days <= 30);
  const nextCharge = upcoming.find(({ days }) => days >= 0) ?? upcoming[0];

  async function setPreference(row: Row, preference: Preference) {
    if (!row.accountId) return;
    const key = prefKey(row.accountId, row.id);
    const before = preferences;
    setPreferences((current) => ({ ...current, [key]: preference }));
    setSavingKey(key);
    setActionError(null);
    try {
      await saveRecurringPaymentPreference({ account_id: row.accountId, stream_key: row.id, category: preference });
    } catch {
      setPreferences(before);
      setActionError("That change couldn't be saved. Try again.");
    } finally {
      setSavingKey(null);
    }
  }

  const showAccount = accounts.length > 1;

  function renderRow(row: Row) {
    const key = prefKey(row.accountId, row.id);
    const open = expanded === key;
    const days = daysUntil(row.nextExpected, todayKey);
    const priceUp = row.previousAmount !== null && row.monthlyAmount > row.previousAmount;
    const isHidden = row.preference === "hidden";
    return (
      <li key={key} className={`recurring-item${savingKey === key ? " is-saving" : ""}${row.status !== "active" ? " is-inactive" : ""}`}>
        <div className="recurring-row">
          <button
            type="button"
            className="recurring-toggle"
            onClick={() => setExpanded(open ? null : key)}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} charge history for ${row.merchant}`}
          >
            {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
          </button>
          <div className="recurring-main">
            <strong>{row.merchant}</strong>
            <span className="recurring-meta">
              {row.status === "active" ? `Monthly, usually on the ${ordinal(row.usualDay)}` : `Last charged ${shortDate(row.lastCharged)}`}
              {showAccount ? ` · ${row.accountName}` : ""}
            </span>
            {row.previousAmount !== null ? (
              <span className={`recurring-price-change ${priceUp ? "is-up" : "is-down"}`}>
                {priceUp ? <TrendingUp size={12} aria-hidden="true" /> : <TrendingDown size={12} aria-hidden="true" />}
                Price {priceUp ? "went up" : "went down"} from {money(row.previousAmount)}
              </span>
            ) : null}
          </div>
          <div className="recurring-amount">
            <strong className="tabular-nums">{money(row.monthlyAmount)}</strong>
            <span>/month</span>
          </div>
          <div className="recurring-next">
            {row.status === "active" ? (
              <>
                <span>{days < 0 ? "Expected" : "Next"}</span>
                <strong>{monthDay(row.nextExpected)}</strong>
                <small className={days < 0 ? "recurring-late" : undefined}>
                  {days < 0 ? `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} late` : relativeDay(days)}
                </small>
              </>
            ) : (
              <>
                <span>Status</span>
                <strong>Inactive</strong>
                <small>Missed {monthDay(row.nextExpected)}</small>
              </>
            )}
          </div>
          <div className="recurring-actions">
            {isHidden ? (
              <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={() => void setPreference(row, "subscription")} disabled={!row.accountId}>
                <Eye size={13} aria-hidden="true" /> Show
              </button>
            ) : (
              <button
                type="button"
                className="recurring-icon-button"
                onClick={() => void setPreference(row, "hidden")}
                disabled={!row.accountId}
                aria-label={`Hide ${row.merchant}`}
                title="Not a repeating charge? Hide it"
              >
                <EyeOff size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        {open ? (
          <div className="recurring-history">
            {row.charges.length ? (
              <>
                <p>{row.occurrences} charges since {shortDate(row.firstCharged)}</p>
                <ul>
                  {row.charges.map((charge) => (
                    <li key={charge.id}>
                      <span>{shortDate(charge.date)}</span>
                      <span className="recurring-history-desc">{charge.description}</span>
                      <span className="tabular-nums">{money(charge.amount)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>Found by your bank's recurring-payment data: {row.occurrences} charges since {shortDate(row.firstCharged)}, last on {shortDate(row.lastCharged)}.</p>
            )}
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <section className="recurring-page surface" aria-labelledby="recurring-title">
      <header className="recurring-header">
        <div>
          <h2 id="recurring-title">Subscriptions</h2>
          <p>
            Monthly repeating charges found in your last {HISTORY_MONTHS} months of activity
            {showAccount ? ` across ${accounts.length} accounts` : ""}.
          </p>
        </div>
      </header>

      {loading ? (
        <p className="recurring-message" aria-live="polite">Looking for repeating charges…</p>
      ) : loadError ? (
        <div className="recurring-message recurring-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={() => void load(true)}>Retry</button>
        </div>
      ) : (
        <>
          <div className="recurring-summary">
            <div>
              <span>Monthly total</span>
              <strong className="tabular-nums">{money(monthlyTotal)}</strong>
              <small>{active.length} active · {inactive.length} inactive</small>
            </div>
            <div>
              <span>Yearly cost</span>
              <strong className="tabular-nums">{money(monthlyTotal * 12)}</strong>
              <small>At current prices</small>
            </div>
            <div>
              <span>Next charge</span>
              {nextCharge ? (
                <>
                  <strong className="truncate">{nextCharge.row.merchant}</strong>
                  <small className="tabular-nums">{money(nextCharge.row.monthlyAmount)} · {shortDate(nextCharge.row.nextExpected)} ({relativeDay(nextCharge.days)})</small>
                </>
              ) : <><strong>—</strong><small>Nothing due in 30 days</small></>}
            </div>
          </div>

          {upcoming.length > 0 ? (
            <div className="recurring-upcoming">
              <h3><CalendarClock size={15} aria-hidden="true" /> Coming up in the next 30 days</h3>
              <ol>
                {upcoming.slice(0, 8).map(({ row, days }) => (
                  <li key={prefKey(row.accountId, row.id)}>
                    <span className="recurring-date">{monthDay(row.nextExpected)}</span>
                    <span className="recurring-upcoming-name">{row.merchant}</span>
                    <span className="recurring-upcoming-when">{relativeDay(days)}</span>
                    <span className="tabular-nums recurring-upcoming-amount">{money(row.monthlyAmount)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {active.length + inactive.length > 0 ? (
            <ul className="recurring-list" aria-label="Monthly repeating charges">
              {active.map(renderRow)}
              {inactive.length > 0 ? (
                <li className="recurring-divider" aria-hidden="true">Inactive</li>
              ) : null}
              {inactive.map(renderRow)}
            </ul>
          ) : (
            <div className="recurring-empty">
              <Repeat2 size={22} aria-hidden="true" />
              <p>No monthly repeating charges yet. A subscription shows up here once it has charged two or three times.</p>
            </div>
          )}

          {hidden.length > 0 ? (
            <div className="recurring-hidden">
              <button type="button" className="recurring-hidden-toggle" onClick={() => setShowHidden((value) => !value)} aria-expanded={showHidden}>
                {showHidden ? "Hide" : "Show"} {hidden.length} hidden {hidden.length === 1 ? "charge" : "charges"}
              </button>
              {showHidden ? <ul className="recurring-list">{hidden.map(renderRow)}</ul> : null}
            </div>
          ) : null}
          {actionError ? <p className="recurring-message recurring-error" role="status">{actionError}</p> : null}
        </>
      )}
    </section>
  );
}
