"""Generate believable, entirely fictional demo data for presentations.

Writes three CSVs in the importer's formats:
  Chase checking activity, Fidelity brokerage activity, and a Fidelity
  positions snapshot. Trades use real daily closing prices (Yahoo), so live
  quotes in the app agree with the history. Names, merchants' amounts, account
  numbers, and balances are invented. A fixed seed makes output reproducible.

Usage:
  python scripts/generate-presentation-data.py OUTPUT_DIR [--end YYYY-MM-DD]
"""

from __future__ import annotations

import argparse
import csv
import random
import sys
from datetime import date, timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.infrastructure.market_data.yahoo_finance import YahooFinanceProvider  # noqa: E402

CENT = Decimal("0.01")
SHARE = Decimal("0.001")
CHECKING_NUMBER = "000000215498"  # displays as ...5498
SAVINGS_NUMBER = "000000218821"   # displays as ...8821
BROKERAGE_NUMBER = "Z39207067"    # displays as ...7067
SEED = 20261115

SECURITIES = {
    "VTI": ("VANGUARD TOTAL STOCK MARKET ETF", "ETF"),
    "VXUS": ("VANGUARD TOTAL INTERNATIONAL STOCK ETF", "ETF"),
    "BND": ("VANGUARD TOTAL BOND MARKET ETF", "ETF"),
    "SCHD": ("SCHWAB US DIVIDEND EQUITY ETF", "ETF"),
    "AAPL": ("APPLE INC", "Stock"),
    "MSFT": ("MICROSOFT CORP", "Stock"),
}
# Approximate per-share distributions and the months they are paid.
DIVIDENDS = {
    "VTI": (Decimal("0.93"), {3, 6, 9, 12}),
    "VXUS": (Decimal("0.78"), {3, 6, 9, 12}),
    "SCHD": (Decimal("0.26"), {3, 6, 9, 12}),
    "BND": (Decimal("0.23"), set(range(1, 13))),
    "AAPL": (Decimal("0.26"), {2, 5, 8, 11}),
    "MSFT": (Decimal("0.91"), {3, 6, 9, 12}),
}
INITIAL_BUYS = {"VTI": 20, "VXUS": 45, "BND": 40, "SCHD": 90, "AAPL": 8, "MSFT": 5}
MONTHLY_SPLIT = {"VTI": Decimal("0.55"), "VXUS": Decimal("0.20"), "BND": Decimal("0.15"), "SCHD": Decimal("0.10")}


def money(value: Decimal) -> str:
    sign = "-" if value < 0 else ""
    return f"{sign}${abs(value):,.2f}"


def signed_money(value: Decimal) -> str:
    return f"{'+' if value >= 0 else '-'}${abs(value):,.2f}"


def load_prices() -> dict[str, dict[date, Decimal]]:
    provider = YahooFinanceProvider()
    prices: dict[str, dict[date, Decimal]] = {}
    for symbol in SECURITIES:
        snapshot = provider.fetch_security(symbol, range_="1y")
        prices[symbol] = {point.date: Decimal(str(point.close)).quantize(CENT) for point in snapshot.history}
    return prices


def trading_day_on_or_after(prices: dict[date, Decimal], day: date) -> date:
    """The first trading day on or after ``day``; past the price history, ``day`` itself
    (callers skip anything after the end date)."""
    last = max(prices)
    while day not in prices and day <= last:
        day += timedelta(days=1)
    return day


def business_day_on_or_after(day: date) -> date:
    while day.weekday() >= 5:
        day += timedelta(days=1)
    return day


def month_starts(start: date, end: date):
    current = date(start.year, start.month, 1)
    while current <= end:
        yield current
        current = date(current.year + (current.month == 12), current.month % 12 + 1, 1)


def build_brokerage(prices, start: date, end: date, deposits: list[date]):
    rows: list[dict] = []
    holdings = {symbol: Decimal("0") for symbol in SECURITIES}
    cost = {symbol: Decimal("0") for symbol in SECURITIES}
    cash = Decimal("0")

    def add(day: date, action: str, symbol: str = "", quantity: Decimal | None = None,
            price: Decimal | None = None, amount: Decimal = Decimal("0")):
        description = SECURITIES[symbol][0] if symbol else action
        rows.append({
            "date": day, "Account": BROKERAGE_NUMBER, "Action": action, "Symbol": symbol,
            "Description": description, "Type": "Cash",
            "Quantity": f"{quantity:.3f}" if quantity is not None else "",
            "Price": money(price) if price is not None else "",
            "Commission": "$0.00", "Fees": "$0.00", "Accrued Interest": "$0.00",
            "Amount": money(amount),
            "Settlement Date": (day + timedelta(days=1)).strftime("%m/%d/%Y"),
        })

    def buy(day: date, symbol: str, quantity: Decimal):
        nonlocal cash
        trade_day = trading_day_on_or_after(prices[symbol], day)
        price = prices[symbol][trade_day]
        total = (price * quantity).quantize(CENT, ROUND_HALF_UP)
        holdings[symbol] += quantity
        cost[symbol] += total
        cash -= total
        add(trade_day, "You bought", symbol, quantity, price, -total)

    opening = trading_day_on_or_after(prices["VTI"], start)
    cash += Decimal("22000.00")
    add(opening, "Electronic Funds Transfer Received", amount=Decimal("22000.00"))
    for symbol, quantity in INITIAL_BUYS.items():
        buy(opening, symbol, Decimal(quantity))

    for deposit_day in deposits:
        received = deposit_day + timedelta(days=1)
        if received > end:
            break
        cash += Decimal("750.00")
        add(received, "Electronic Funds Transfer Received", amount=Decimal("750.00"))
        for symbol, share in MONTHLY_SPLIT.items():
            trade_day = trading_day_on_or_after(prices[symbol], received + timedelta(days=1))
            if trade_day > end:
                continue
            budget = Decimal("750.00") * share
            quantity = (budget / prices[symbol][trade_day]).quantize(SHARE, ROUND_DOWN)
            if quantity > 0:
                buy(trade_day, symbol, quantity)

    for month in month_starts(start, end):
        for symbol, (per_share, months) in DIVIDENDS.items():
            if month.month not in months:
                continue
            pay_day = trading_day_on_or_after(prices[symbol], business_day_on_or_after(month + timedelta(days=24)))
            if pay_day > end or pay_day <= opening:
                continue
            quantity = holdings_on(rows, symbol, pay_day)
            amount = (quantity * per_share).quantize(CENT, ROUND_HALF_UP)
            if amount > 0:
                cash += amount
                add(pay_day, "Dividend Received", symbol, amount=amount)
        interest_day = business_day_on_or_after(month + timedelta(days=27))
        if opening < interest_day <= end:
            interest = Decimal(random.randint(40, 190)) / 100
            cash += interest
            add(interest_day, "Interest Earned", amount=interest)

    rows.sort(key=lambda row: (row["date"], row["Action"] != "Electronic Funds Transfer Received"))
    return rows, holdings, cost, cash


def holdings_on(rows: list[dict], symbol: str, day: date) -> Decimal:
    return sum(
        (Decimal(row["Quantity"]) for row in rows
         if row["Symbol"] == symbol and row["Action"] == "You bought" and row["date"] < day),
        Decimal("0"),
    )


def build_savings(start: date, end: date):
    """A high-yield savings account fed by monthly transfers from checking.

    Returns the savings rows and the matching entries for the checking side,
    so both accounts show the same transfers. Uses its own random generator so
    adding savings leaves the existing checking and brokerage data unchanged.
    """
    rng = random.Random(SEED + 1)
    apy = Decimal("0.041")
    balance = Decimal("11260.00")
    entries: list[tuple[date, str, Decimal]] = []
    checking_side: list[tuple[date, str, Decimal]] = []
    for month in month_starts(start, end):
        transfer_day = business_day_on_or_after(date(month.year, month.month, 4))
        if start <= transfer_day <= end:
            amount = Decimal("400.00")
            entries.append((transfer_day, "ONLINE TRANSFER FROM CHK ...5498 TRANSACTION#: 2" + f"{rng.randint(10**8, 10**9 - 1)}", amount))
            checking_side.append((transfer_day, "ONLINE TRANSFER TO SAV ...8821 TRANSACTION#: 2" + f"{rng.randint(10**8, 10**9 - 1)}", -amount))
        last_day = date(month.year + (month.month == 12), month.month % 12 + 1, 1) - timedelta(days=1)
        if start <= last_day <= end:
            entries.append((last_day, "INTEREST PAYMENT", None))  # amount filled in with the running balance
    # Two withdrawals back to checking: the summer trip and the holidays.
    for when, amount in ((date(2026, 7, 8), Decimal("1200.00")), (date(2025, 12, 15), Decimal("600.00"))):
        if start <= when <= end:
            entries.append((when, "ONLINE TRANSFER TO CHK ...5498 TRANSACTION#: 2" + f"{rng.randint(10**8, 10**9 - 1)}", -amount))
            checking_side.append((when, "ONLINE TRANSFER FROM SAV ...8821 TRANSACTION#: 2" + f"{rng.randint(10**8, 10**9 - 1)}", amount))

    entries.sort(key=lambda item: (item[0], item[1] == "INTEREST PAYMENT"))
    rows = []
    for when, text, amount in entries:
        if amount is None:
            amount = (balance * apy / 12).quantize(CENT, ROUND_HALF_UP)
        balance += amount
        rows.append({
            "Posting Date": when.strftime("%m/%d/%Y"), "Description": text,
            "Type": "Credit" if amount > 0 else "Debit", "Amount": f"{amount:.2f}",
            "Balance": f"{balance:.2f}", "Check or Slip #": "",
            "Account Number": SAVINGS_NUMBER, "Account Name": "Chase Savings",
        })
    return rows, checking_side


def build_checking(start: date, end: date, extra_entries=()):
    entries: list[tuple[date, str, Decimal]] = list(extra_entries)
    deposits: list[date] = []

    payday = start + timedelta(days=(4 - start.weekday()) % 7)
    while payday <= end:
        entries.append((payday, "NORTHWIND SYSTEMS PAYROLL PPD ID: 9101453377", Decimal("2846.17")))
        payday += timedelta(days=14)

    for month in month_starts(start, end):
        def on(day: int) -> date:
            return business_day_on_or_after(date(month.year, month.month, min(day, 28)))

        def bill(day: int, text: str, amount: Decimal):
            when = on(day)
            if start <= when <= end:
                entries.append((when, text, -amount))

        bill(1, "BRIGHTON APARTMENTS RENT PPD ID: 4410298811", Decimal("2150.00"))
        transfer_day = on(3)
        if start <= transfer_day <= end:
            entries.append((transfer_day, "FID BKG SVC LLC MONEYLINE PPD ID: 1035141383", Decimal("-750.00")))
            deposits.append(transfer_day)
        bill(8, "PG&E ELECTRIC WEB ONLINE PPD ID: 9100126101", Decimal(random.randint(6800, 14800)) / 100)
        bill(12, "COMCAST XFINITY 800-266-2278 CA", Decimal("79.99"))
        bill(14, "VERIZON WIRELESS PAYMENTS PPD ID: 2223344556", Decimal("72.00"))
        bill(20, "CHASE CREDIT CRD AUTOPAY PPD ID: 4760039224", Decimal(random.randint(60000, 110000)) / 100)
        # Subscriptions
        netflix = Decimal("17.99") if month >= date(2026, 6, 1) else Decimal("15.49")
        bill(5, "NETFLIX.COM 866-579-7172 CA", netflix)
        bill(9, "SPOTIFY USA 877-778-1161 NY", Decimal("11.99"))
        bill(16, "APPLE.COM/BILL 866-712-7753 CA", Decimal("2.99"))
        bill(18, "AMAZON PRIME MEMBERSHIP AMZN.COM/BILL WA", Decimal("14.99"))
        bill(22, "OPENAI *CHATGPT SUBSCR SAN FRANCISCO CA", Decimal("20.00"))
        if month <= date(2026, 7, 1):
            bill(15, "PLANET FITNESS CLUB FEES 844-880-7180 NH", Decimal("24.99"))
        if month >= date(2026, 9, 1):
            bill(11, "HULU.COM/BILL 877-824-4858 CA", Decimal("9.99"))

    day = start
    groceries = ["TRADER JOE'S #118 SAN JOSE CA", "SAFEWAY #1739 SAN JOSE CA", "COSTCO WHSE #0423 SAN JOSE CA", "WHOLE FOODS MKT SAN JOSE CA"]
    dining = ["CHIPOTLE 1452 SAN JOSE CA", "STARBUCKS STORE 05876 SAN JOSE CA", "DOORDASH*THAI SPICE SAN FRANCISCO CA", "PANERA BREAD #601 SAN JOSE CA", "IN-N-OUT SAN JOSE #188 SAN JOSE CA"]
    gas = ["SHELL OIL 57444612 SAN JOSE CA", "CHEVRON 0209451 SAN JOSE CA"]
    while day <= end:
        if day.weekday() in (5, 6) and random.random() < 0.8:
            store = random.choice(groceries)
            low, high = (9000, 24000) if "COSTCO" in store else (3500, 11500)
            entries.append((day, store, -Decimal(random.randint(low, high)) / 100))
        if random.random() < 0.32:
            entries.append((day, random.choice(dining), -Decimal(random.randint(650, 4800)) / 100))
        if day.weekday() == 2 and random.random() < 0.55:
            entries.append((day, random.choice(gas), -Decimal(random.randint(3800, 6400)) / 100))
        if random.random() < 0.09:
            entries.append((day, "AMAZON MKTPL*2B7XY1 AMZN.COM/BILL WA", -Decimal(random.randint(1200, 8900)) / 100))
        if day.weekday() == 6 and random.random() < 0.35:
            entries.append((day, "TARGET 00027 SAN JOSE CA", -Decimal(random.randint(2500, 9500)) / 100))
        if day.day == 17 and random.random() < 0.7:
            entries.append((day, "CVS/PHARMACY #09822 SAN JOSE CA", -Decimal(random.randint(900, 4200)) / 100))
        if day.weekday() in (4, 5) and random.random() < 0.18:
            entries.append((day, "UBER *TRIP HELP.UBER.COM CA", -Decimal(random.randint(1400, 3800)) / 100))
        if day.weekday() == 5 and day.day <= 7 and random.random() < 0.6:
            entries.append((day, "AMC MOVIE THEATRES ONLINE 888-440-4262 KS", -Decimal(random.randint(2200, 4600)) / 100))
        if day.month == 12 and 5 <= day.day <= 20 and random.random() < 0.25:
            entries.append((day, random.choice(["NORDSTROM #0412 SAN JOSE CA", "BEST BUY 00010 SAN JOSE CA", "TARGET 00027 SAN JOSE CA"]), -Decimal(random.randint(4500, 21000)) / 100))
        day += timedelta(days=1)

    # A summer trip.
    for when, text, amount in (
        (date(2026, 7, 10), "UNITED AIRLINES 0162 HOUSTON TX", "486.40"),
        (date(2026, 7, 24), "MARRIOTT SEATTLE WATERFRONT WA", "742.18"),
        (date(2026, 7, 26), "UBER *TRIP HELP.UBER.COM CA", "41.75"),
    ):
        if start <= when <= end:
            entries.append((when, text, -Decimal(amount)))
    entries.sort(key=lambda item: (item[0], item[2] < 0))
    balance = Decimal("3418.52")
    rows = []
    for when, text, amount in entries:
        balance += amount
        rows.append({
            "Posting Date": when.strftime("%m/%d/%Y"), "Description": text,
            "Type": "Credit" if amount > 0 else "Debit", "Amount": f"{amount:.2f}",
            "Balance": f"{balance:.2f}", "Check or Slip #": "",
            "Account Number": CHECKING_NUMBER, "Account Name": "Checking",
        })
    return rows, deposits


def write_positions(path: Path, prices, holdings, cost, cash, as_of: date):
    total = cash
    lines = []
    for symbol, quantity in holdings.items():
        days = sorted(day for day in prices[symbol] if day <= as_of)
        last, prior = prices[symbol][days[-1]], prices[symbol][days[-2]]
        value = (quantity * last).quantize(CENT)
        total += value
        lines.append((symbol, quantity, last, prior, value))
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["Account Number", "Account Name", "Symbol", "Description", "Quantity", "Last Price",
                         "Last Price Change", "Current Value", "Today's Gain/Loss Dollar",
                         "Today's Gain/Loss Percent", "Total Gain/Loss Dollar", "Total Gain/Loss Percent",
                         "Percent Of Account", "Cost Basis", "Cost Basis Per Share", "Type"])
        writer.writerow([BROKERAGE_NUMBER, "Brokerage", "SPAXX**", "HELD IN MONEY MARKET", "", "", "",
                         money(cash), "", "", "", "", f"{cash / total * 100:.2f}%", "", "", "Cash"])
        for symbol, quantity, last, prior, value in lines:
            change = last - prior
            today = (change * quantity).quantize(CENT)
            gain = value - cost[symbol]
            writer.writerow([
                BROKERAGE_NUMBER, "Brokerage", symbol, SECURITIES[symbol][0], f"{quantity:.3f}", money(last),
                signed_money(change), money(value), signed_money(today), f"{change / prior * 100:+.2f}%",
                signed_money(gain), f"{gain / cost[symbol] * 100:+.2f}%", f"{value / total * 100:.2f}%",
                money(cost[symbol]), money((cost[symbol] / quantity).quantize(CENT)), "Cash",
            ])
    return total


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=None)
    args = parser.parse_args()
    random.seed(SEED)
    prices = load_prices()
    last_close = max(prices["VTI"])
    end = args.end or last_close
    start = min(prices["VTI"]) + timedelta(days=3)
    args.output.mkdir(parents=True, exist_ok=True)

    savings_rows, savings_transfers = build_savings(start, end)
    checking_rows, deposits = build_checking(start, end, savings_transfers)
    with (args.output / "Chase5498_Activity_demo.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(checking_rows[0]))
        writer.writeheader()
        writer.writerows(checking_rows)
    with (args.output / "Chase8821_Savings_demo.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(savings_rows[0]))
        writer.writeheader()
        writer.writerows(savings_rows)
    print(f"savings rows: {len(savings_rows)}, ending balance {savings_rows[-1]['Balance']}")

    brokerage_rows, holdings, cost, cash = build_brokerage(prices, start, end, deposits)
    with (args.output / f"Accounts_History_{end:%Y%m%d}.csv").open("w", newline="", encoding="utf-8") as handle:
        fields = ["Run Date", "Account", "Action", "Symbol", "Description", "Type", "Quantity", "Price",
                  "Commission", "Fees", "Accrued Interest", "Amount", "Settlement Date"]
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for row in brokerage_rows:
            writer.writerow({"Run Date": row["date"].strftime("%m/%d/%Y"), **{k: row[k] for k in fields[1:]}})

    snapshot_day = min(end, last_close)
    total = write_positions(args.output / f"Portfolio_Positions_{snapshot_day:%Y%m%d}.csv", prices, holdings, cost, cash, snapshot_day)
    print(f"checking rows: {len(checking_rows)}, ending balance {checking_rows[-1]['Balance']}")
    print(f"brokerage rows: {len(brokerage_rows)}, cash {cash:.2f}, total value {total:.2f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
