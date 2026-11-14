import { useEffect, useMemo, useState } from "react";
import type { RecurringPayment, Transaction } from "../types/portfolio";
import {
  fetchRecurringPaymentPreferences,
  fetchRecurringPayments,
  saveRecurringPaymentPreference
} from "../lib/api";
import { formatMoney } from "../lib/format";
import { findRecurringPurchases, mergeRecurringPurchases, type RecurringPurchase } from "../lib/recurringPurchases";

const BILL_TERMS = /rent|mortgage|housing|utility|electric|water|sewer|gas|insurance|internet|wireless|cell|phone|loan|hoa|property_tax|daycare|childcare/i;

export function SubscriptionsPanel({
  accountId,
  accountProvider,
  transactions
}: {
  accountId: string | null;
  accountProvider: string | null | undefined;
  transactions: Transaction[];
}) {
  const transactionHistoryItems = useMemo(() => findRecurringPurchases(transactions), [transactions]);
  const [plaidItems, setPlaidItems] = useState<RecurringPurchase[] | null>(null);
  const [plaidLoading, setPlaidLoading] = useState(false);
  const [plaidUnavailable, setPlaidUnavailable] = useState(false);
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, RecurringPurchase["category"]>>({});
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!accountId || accountProvider !== "fidelity_access") {
      setPlaidItems(null);
      setPlaidLoading(false);
      setPlaidUnavailable(false);
      return () => { cancelled = true; };
    }

    setPlaidLoading(true);
    setPlaidUnavailable(false);
    fetchRecurringPayments(accountId)
      .then((response) => {
        if (cancelled) return;
        setPlaidItems(response.source === "plaid" ? response.payments.map(toRecurringPurchase) : null);
        setPlaidUnavailable(response.source === "unavailable");
      })
      .catch(() => {
        if (!cancelled) {
          setPlaidItems(null);
          setPlaidUnavailable(true);
        }
      })
      .finally(() => {
        if (!cancelled) setPlaidLoading(false);
      });

    return () => { cancelled = true; };
  }, [accountId, accountProvider]);

  useEffect(() => {
    let cancelled = false;
    if (!accountId) {
      setCategoryOverrides({});
      return () => { cancelled = true; };
    }
    fetchRecurringPaymentPreferences(accountId)
      .then((preferences) => {
        if (!cancelled) {
          setCategoryOverrides(Object.fromEntries(preferences.map((item) => [item.stream_key, item.category])));
        }
      })
      .catch(() => {
        if (!cancelled) setPreferenceError("Your category changes could not be loaded.");
      });
    return () => { cancelled = true; };
  }, [accountId]);

  // Plaid's recurring endpoint is authoritative when available, but it can
  // omit legitimate streams while its model catches up. Keep the local
  // transaction detector as a supplement instead of replacing it.
  const baseItems = plaidItems === null
    ? transactionHistoryItems
    : mergeRecurringPurchases(plaidItems, transactionHistoryItems);
  const subscriptions = baseItems.map((item) => ({
    ...item,
    category: categoryOverrides[item.id] ?? item.category
  }));
  const bills = subscriptions.filter((item) => item.category === "bill");
  const subscriptionItems = subscriptions.filter((item) => item.category === "subscription");
  const activeSubscriptions = subscriptions.filter((item) => item.status === "active");
  const inactiveSubscriptions = subscriptions.filter((item) => item.status === "inactive");
  const orderItems = (items: typeof subscriptions) => [...items].sort((left, right) => {
    if (left.status !== right.status) return left.status === "active" ? -1 : 1;
    if (left.status === "inactive") return right.lastCharged.localeCompare(left.lastCharged);
    return right.monthlyAmount - left.monthlyAmount;
  });
  const orderedBills = orderItems(bills);
  const orderedSubscriptions = orderItems(subscriptionItems);
  const monthlyTotal = activeSubscriptions.reduce((sum, item) => sum + item.monthlyAmount, 0);

  const moveItem = async (itemId: string, category: RecurringPurchase["category"]) => {
    const item = subscriptions.find((candidate) => candidate.id === itemId);
    if (!accountId || !item || item.category === category) return;
    const previousOverrides = categoryOverrides;
    setCategoryOverrides((current) => ({ ...current, [itemId]: category }));
    setSavingItemId(itemId);
    setPreferenceError(null);
    try {
      await saveRecurringPaymentPreference({ account_id: accountId, stream_key: itemId, category });
    } catch {
      setCategoryOverrides(previousOverrides);
      setPreferenceError("Your category change could not be saved. Try again.");
    } finally {
      setSavingItemId(null);
      setDraggedItemId(null);
    }
  };

  return (
    <section className="subscriptions-page surface">
      <div className="subscriptions-heading">
        <div>
          <h2>Recurring payments</h2>
        </div>
        <div className="subscriptions-total">
          <span>Active monthly total</span>
          <strong>{formatMoney({ amount: monthlyTotal, currency: "USD" })}</strong>
          <small>{activeSubscriptions.length} active · {inactiveSubscriptions.length} inactive</small>
        </div>
      </div>
      {plaidLoading ? <p className="subscriptions-empty">Loading recurring payments from your linked account…</p> : subscriptions.length ? (
        <div className="subscriptions-sections">
          <RecurringCategory
            title="Bills"
            category="bill"
            items={orderedBills}
            draggedItemId={draggedItemId}
            savingItemId={savingItemId}
            onDragStart={setDraggedItemId}
            onDragEnd={() => setDraggedItemId(null)}
            onDrop={moveItem}
          />
          <RecurringCategory
            title="Subscriptions"
            category="subscription"
            items={orderedSubscriptions}
            draggedItemId={draggedItemId}
            savingItemId={savingItemId}
            onDragStart={setDraggedItemId}
            onDragEnd={() => setDraggedItemId(null)}
            onDrop={moveItem}
          />
        </div>
      ) : <p className="subscriptions-empty">{plaidUnavailable ? "Recurring payment data is temporarily unavailable. Your transaction history is still used when possible." : "No recurring payments were found for this account yet."}</p>}
      {preferenceError ? <p className="subscriptions-error" role="status">{preferenceError}</p> : null}
    </section>
  );
}

function toRecurringPurchase(payment: RecurringPayment): RecurringPurchase {
  const signal = `${payment.merchant} ${payment.description} ${payment.category ?? ""}`;
  return {
    id: payment.id,
    merchant: payment.merchant,
    category: BILL_TERMS.test(signal) ? "bill" : "subscription",
    monthlyAmount: normalizeMonthlyAmount(payment.average_amount.amount, payment.frequency),
    lastCharged: payment.last_charged,
    occurrences: payment.occurrences,
    averageIntervalDays: intervalDays(payment.frequency),
    status: payment.active ? "active" : "inactive"
  };
}

function normalizeMonthlyAmount(amount: number, frequency: RecurringPayment["frequency"]) {
  const multiplier = {
    WEEKLY: 52 / 12,
    BIWEEKLY: 26 / 12,
    SEMI_MONTHLY: 2,
    MONTHLY: 1,
    ANNUALLY: 1 / 12,
    UNKNOWN: 1
  }[frequency];
  return amount * multiplier;
}

function intervalDays(frequency: RecurringPayment["frequency"]) {
  return {
    WEEKLY: 7,
    BIWEEKLY: 14,
    SEMI_MONTHLY: 15,
    MONTHLY: 30,
    ANNUALLY: 365,
    UNKNOWN: 30
  }[frequency];
}

function RecurringCategory({
  title,
  category,
  items,
  draggedItemId,
  savingItemId,
  onDragStart,
  onDragEnd,
  onDrop
}: {
  title: string;
  category: RecurringPurchase["category"];
  items: RecurringPurchase[];
  draggedItemId: string | null;
  savingItemId: string | null;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDrop: (id: string, category: RecurringPurchase["category"]) => void;
}) {
  return (
    <section
      className={`subscriptions-category ${draggedItemId ? "is-drop-target" : ""}`}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (draggedItemId) void onDrop(draggedItemId, category);
      }}
    >
      <div className="subscriptions-category-heading">
        <h3>
          {title === "Bills" || title === "Subscriptions" ? `${title}: ${items.length}` : title}
        </h3>
        {title === "Bills" || title === "Subscriptions" ? null : <span>{items.length}</span>}
      </div>
      {items.length ? <div className="subscriptions-table-wrap">
        <table className="subscriptions-table">
          <thead><tr><th>Merchant</th><th>Monthly amount</th><th>Last charged</th><th>Charges</th><th>Status</th></tr></thead>
          <tbody>{items.map((item) => (
            <tr
              key={item.id}
              draggable
              className={savingItemId === item.id ? "is-saving" : undefined}
              onDragStart={() => onDragStart(item.id)}
              onDragEnd={onDragEnd}
            >
              <td><strong>{item.merchant}</strong><small>About every {item.averageIntervalDays} days</small></td>
              <td>{formatMoney({ amount: item.monthlyAmount, currency: "USD" })}</td>
              <td>{formatDate(item.lastCharged)}</td>
              <td>{item.occurrences}</td>
              <td><span className={`subscription-status subscription-status-${item.status}`}>{item.status}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div> : null}
    </section>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${value.slice(0, 10)}T12:00:00`));
}
