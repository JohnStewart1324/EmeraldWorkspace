import { describe, expect, it } from "vitest";
import {
  findRecurringPurchases,
  merchantKey,
  mergePlaidStreams,
  nextMonthlyDate,
  ordinal
} from "./recurringPurchases";
import type { RecurringPayment, Transaction } from "../types/portfolio";

const TODAY = "2026-11-14";

function transaction(id: string, description: string, date: string, amount: number, category: string | null = null, accountId = "chk"): Transaction {
  return {
    id,
    account_id: accountId,
    account_name: "Checking",
    symbol: null,
    transaction_type: "purchase",
    category,
    trade_date: date,
    settle_date: null,
    quantity: null,
    price: null,
    amount: { amount, currency: "USD" },
    fees: { amount: 0, currency: "USD" },
    description
  };
}

function monthly(description: string, amounts: number[], startMonth = 6, day = 5, category: string | null = null) {
  return amounts.map((amount, index) => transaction(
    `${description}-${index}`, description, `2026-${String(startMonth + index).padStart(2, "0")}-${String(day).padStart(2, "0")}`, -amount, category
  ));
}

const detect = (transactions: Transaction[]) => findRecurringPurchases(transactions, { today: TODAY });

describe("merchant normalization", () => {
  it("strips processor prefixes, ids, phone numbers and domains", () => {
    expect(merchantKey("SQ *BLUE BOTTLE 0423 OAKLAND CA")).toBe("blue bottle oakland");
    expect(merchantKey("NETFLIX.COM 866-579-7172 CA")).toBe("netflix");
    expect(merchantKey("PAYPAL *SPOTIFY")).toBe("spotify");
    expect(merchantKey("Netflix")).toBe("netflix");
  });
});

describe("monthly detection", () => {
  it("finds a fixed monthly subscription with its next charge and usual day", () => {
    const [item] = detect(monthly("Netflix", [15.49, 15.49, 15.49, 15.49, 15.49], 6, 14));
    expect(item.merchant).toBe("Netflix");
    expect(item.category).toBe("subscription");
    expect(item.monthlyAmount).toBe(15.49);
    expect(item.usualDay).toBe(14);
    expect(item.lastCharged).toBe("2026-10-14");
    expect(item.nextExpected).toBe("2026-11-14");
    expect(item.status).toBe("active");
    expect(item.charges.map((charge) => charge.date)[0]).toBe("2026-10-14");
  });

  it("keeps tracking through a price increase and reports it", () => {
    const [item] = detect(monthly("Spotify", [10.99, 10.99, 11.99, 11.99, 11.99], 6, 3));
    expect(item.monthlyAmount).toBe(11.99);
    expect(item.previousAmount).toBe(10.99); // changed 3 charges ago: still reported
    const [settled] = detect([
      ...monthly("Spotify", [9.99, 9.99, 9.99, 9.99], 1, 3),
      ...monthly("Spotify", [10.99, 10.99, 10.99, 10.99, 10.99], 5, 3)
    ].map((entry, index) => ({ ...entry, id: `sp-${index}` })));
    expect(settled.previousAmount).toBeNull(); // changed more than 4 charges ago
    const [changed] = detect(monthly("Spotify", [10.99, 10.99, 10.99, 10.99, 11.99], 6, 3));
    expect(changed.previousAmount).toBe(10.99);
  });

  it("tracks bills whose amount varies month to month", () => {
    const [item] = detect(monthly("PG&E Electric", [92.1, 118.4, 131.0, 104.75, 88.3], 6, 20, "RENT_AND_UTILITIES"));
    expect(item.category).toBe("bill");
    expect(item.monthlyAmount).toBe(88.3);
  });

  it("separates a monthly subscription from one-off purchases at the same merchant", () => {
    const items = detect([
      ...monthly("Amazon Prime", [14.99, 14.99, 14.99, 14.99], 7, 9),
      transaction("a1", "Amazon Prime", "2026-07-21", -63.12),
      transaction("a2", "Amazon Prime", "2026-09-02", -8.5),
      transaction("a3", "Amazon Prime", "2026-10-30", -212.4)
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].monthlyAmount).toBe(14.99);
    expect(items[0].occurrences).toBe(4);
  });

  it("keeps fixed-amount rent as a bill", () => {
    const [item] = detect(monthly("Rent Payment", [1650, 1650, 1650], 8, 1, "RENT_AND_UTILITIES"));
    expect(item.category).toBe("bill");
    expect(item.monthlyAmount).toBe(1650);
  });

  it("does not treat variable spending at irregular times as recurring", () => {
    expect(detect([
      transaction("1", "Corner Bistro", "2026-05-03", -42),
      transaction("2", "Corner Bistro", "2026-05-19", -58),
      transaction("3", "Corner Bistro", "2026-07-30", -37)
    ])).toHaveLength(0);
  });

  it("excludes weekly and annual charges", () => {
    expect(detect([
      transaction("1", "Weekly Service", "2026-10-01", -10),
      transaction("2", "Weekly Service", "2026-10-08", -10),
      transaction("3", "Weekly Service", "2026-10-15", -10),
      transaction("4", "Annual Service", "2025-05-01", -120),
      transaction("5", "Annual Service", "2026-05-01", -120)
    ])).toHaveLength(0);
  });

  it("ignores credit-card payments, transfers and ATM withdrawals", () => {
    expect(detect([
      ...monthly("AUTOMATIC PAYMENT - THANK YOU", [400, 400, 400], 7, 3, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
      ...monthly("Zelle to Sam", [200, 200, 200], 7, 4, "TRANSFER_OUT"),
      ...monthly("ATM WITHDRAWAL", [100, 100, 100], 7, 6)
    ])).toHaveLength(0);
  });

  it("tolerates a missed month", () => {
    const [item] = detect([
      transaction("1", "Streaming Service", "2026-05-05", -14.99),
      transaction("2", "Streaming Service", "2026-06-05", -14.99),
      transaction("3", "Streaming Service", "2026-08-05", -14.99),
      transaction("4", "Streaming Service", "2026-09-05", -14.99),
      transaction("5", "Streaming Service", "2026-10-05", -14.99)
    ]);
    expect(item.occurrences).toBe(5);
  });

  it("trusts two charges only for known services charged recently", () => {
    expect(detect(monthly("Hulu", [17.99, 17.99], 9, 20))).toHaveLength(1);
    expect(detect(monthly("Local Florist", [30, 30], 9, 20))).toHaveLength(0);
  });

  it("marks a subscription ended once a payment is more than 10 days late", () => {
    const [item] = detect(monthly("Disney Plus", [13.99, 13.99, 13.99], 6, 1));
    expect(item.lastCharged).toBe("2026-08-01");
    expect(item.nextExpected).toBe("2026-09-01");
    expect(item.status).toBe("ended");
  });

  it("keeps the same merchant on different accounts separate", () => {
    const items = detect([
      ...monthly("Netflix", [15.49, 15.49, 15.49], 8, 14).map((entry) => ({ ...entry, account_id: "chk" })),
      ...monthly("Netflix", [15.49, 15.49, 15.49], 8, 14).map((entry) => ({ ...entry, id: `${entry.id}-card`, account_id: "card" }))
    ]);
    expect(items.map((item) => item.accountId).sort()).toEqual(["card", "chk"]);
  });
});

describe("Plaid streams", () => {
  const stream = (overrides: Partial<RecurringPayment>): RecurringPayment => ({
    id: "s1", merchant: "Netflix", description: "NETFLIX.COM", category: "ENTERTAINMENT", frequency: "MONTHLY",
    average_amount: { amount: 15.49, currency: "USD" }, latest_amount: { amount: 15.49, currency: "USD" },
    first_charged: "2026-01-14", last_charged: "2026-10-14", next_payment_date: "2026-11-16",
    occurrences: 10, active: true, status: "MATURE", ...overrides
  });

  it("refines the next charge date of a detected series", () => {
    const detected = detect(monthly("Netflix", [15.49, 15.49, 15.49, 15.49, 15.49], 6, 14));
    const [item] = mergePlaidStreams(detected, [{ accountId: "chk", accountName: "Checking", payment: stream({}) }], TODAY);
    expect(item.nextExpected).toBe("2026-11-16");
    expect(item.source).toBe("history");
  });

  it("does not duplicate a bank-history subscription that Plaid names slightly differently", () => {
    const detected = detect(monthly("NETFLIX.COM 866-579-7172 CA", [15.49, 15.49, 15.49, 17.99, 17.99], 6, 14));
    const merged = mergePlaidStreams(detected, [{ accountId: "chk", accountName: "Checking", payment: stream({}) }], TODAY);
    expect(merged).toHaveLength(1);
    expect(merged[0].merchant).toBe("Netflix");
    expect(merged[0].monthlyAmount).toBe(17.99);
  });

  it("adds monthly streams that history missed and skips non-monthly ones", () => {
    const merged = mergePlaidStreams([], [
      { accountId: "chk", accountName: "Checking", payment: stream({ merchant: "Adobe", description: "ADOBE", average_amount: { amount: 22.99, currency: "USD" }, latest_amount: null }) },
      { accountId: "chk", accountName: "Checking", payment: stream({ id: "s2", merchant: "Costco Membership", frequency: "ANNUALLY" }) }
    ], TODAY);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ merchant: "Adobe", monthlyAmount: 22.99, source: "plaid", status: "active" });
  });
});

describe("date helpers", () => {
  it("clamps the next charge to the end of shorter months", () => {
    expect(nextMonthlyDate("2026-01-31", 31)).toBe("2026-02-28");
    expect(nextMonthlyDate("2026-12-15", 15)).toBe("2027-01-15");
  });

  it("formats ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 31].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "31st"]);
  });
});
