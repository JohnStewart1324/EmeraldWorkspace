"""Unusual statement contents must never break the API or another page.

Each case is uploaded through the real endpoint, then the pages that read the
imported data are loaded, so a bad row cannot slip through to a 500 later.
"""

import pytest

from app.tests.test_user_isolation import authenticated_api, engine  # noqa: F401  (fixtures)

HEADER = "Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number,Account Name\n"


def _row(date="11/01/2026", description="COFFEE", amount="-5.00", balance="100.00"):
    return f"{date},{description},Debit,{amount},{balance},,000000211234,Checking\n"


CASES = {
    "valid": HEADER + _row(),
    "impossible_date": HEADER + _row(date="13/45/2026") + _row(),
    "text_amount": HEADER + _row(amount="abc") + _row(),
    "nan_amount": HEADER + _row(amount="NaN", balance="Infinity") + _row(),
    "huge_amount": HEADER + _row(amount="-9" + "9" * 60 + ".00", balance="1e400") + _row(),
    "empty_amount": HEADER + _row(amount="") + _row(),
    "formula_description": HEADER + _row(description='"=HYPERLINK(""http://x"")"'),
    "far_future_date": HEADER + _row(date="01/01/9999") + _row(),
    "ancient_date": HEADER + _row(date="01/01/0001") + _row(),
    "header_only": HEADER,
    "empty_file": "",
}

READ_PAGES = [
    "/api/accounts",
    "/api/portfolio/dashboard",
    "/api/portfolio/transactions",
    "/api/portfolio/activity-months",
    "/api/portfolio/checking-statements",
    "/api/import/inbox",
]
ACCOUNT_PAGES = [
    "/api/portfolio/dashboard?account_id={id}",
    "/api/portfolio/transactions?account_id={id}",
    "/api/portfolio/activity-months?account_id={id}",
    "/api/portfolio/recurring-payments?account_id={id}",
    "/api/portfolio/checking-statements?account_id={id}",
]


@pytest.mark.parametrize("case", sorted(CASES))
def test_unusual_statement_rows_never_cause_server_errors(authenticated_api, case):  # noqa: F811
    client, token, _ = authenticated_api
    headers = {"Authorization": f"Bearer {token(f'edge-{case}')}"}
    upload = client.post(
        "/api/import/csv",
        headers=headers,
        data={"institution": "Chase"},
        files=[("files", (f"Chase1234_Activity_{case}.csv", CASES[case].encode(), "text/csv"))],
    )
    assert upload.status_code in (200, 400), upload.text
    accounts = client.get("/api/accounts", headers=headers).json()
    pages = READ_PAGES + [page.format(id=account["id"]) for account in accounts for page in ACCOUNT_PAGES]
    for path in pages:
        response = client.get(path, headers=headers)
        assert response.status_code == 200, f"{path}: {response.status_code} {response.text[:200]}"
    for transaction in client.get("/api/portfolio/transactions", headers=headers).json():
        amount = transaction["amount"]["amount"]
        assert isinstance(amount, (int, float)) and abs(amount) < 1e12, transaction


@pytest.mark.parametrize(
    ("case", "expected"),
    [
        ("ancient_date", "outside the supported range"),
        ("far_future_date", "outside the supported range"),
        ("huge_amount", "invalid amount"),
    ],
)
def test_impossible_dates_and_amounts_reject_the_file_with_a_clear_message(authenticated_api, case, expected):  # noqa: F811
    client, token, _ = authenticated_api
    headers = {"Authorization": f"Bearer {token(f'reject-{case}')}"}
    client.post(
        "/api/import/csv",
        headers=headers,
        data={"institution": "Chase"},
        files=[("files", (f"Chase1234_Activity_{case}.csv", CASES[case].encode(), "text/csv"))],
    )
    items = client.get("/api/import/inbox", headers=headers).json()["items"]
    assert items and items[0]["status"] == "error"
    assert expected in items[0]["message"]
    assert client.get("/api/portfolio/transactions", headers=headers).json() == []
