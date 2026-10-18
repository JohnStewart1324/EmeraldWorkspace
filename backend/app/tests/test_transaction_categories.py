from decimal import Decimal

from app.application.transaction_categories import categorize_checking_transaction


def test_seeded_merchant_dictionary_matches_common_statement_variants() -> None:
    assert (
        categorize_checking_transaction(
            "Card Purchase With Pin 05/15 Costco Whse #1015 San Dimas CA Card",
            "purchase",
            Decimal("-156.45"),
        )
        == "groceries"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 01/02 The Home Depot #6617 Glendora CA Card",
            "purchase",
            Decimal("-22.13"),
        )
        == "retail"
    )
    assert (
        categorize_checking_transaction(
            "Irs Usataxpymt 240650393630115 Web ID: 3387702000",
            "purchase",
            Decimal("-500.00"),
        )
        == "taxes"
    )
    assert (
        categorize_checking_transaction(
            "Fid Bkg Svc LLC Moneyline Z337070671H0Alv Web ID: 1035141383",
            "purchase",
            Decimal("-10000.00"),
        )
        == "transfer"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 06/13 Tst*Biggies Burgers- San Clemente CA Card",
            "purchase",
            Decimal("-38.97"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 02/15 Py *Vincenzo's Terrazza San Dimas CA Card",
            "purchase",
            Decimal("-68.52"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase With Pin 03/15 Winco Foods #57 Winco9 Pomona CA Card",
            "purchase",
            Decimal("-51.32"),
        )
        == "groceries"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase With Pin 05/14 Target T-0767 San Dimas CA Card 3733",
            "purchase",
            Decimal("-10.38"),
        )
        == "retail"
    )
    assert (
        categorize_checking_transaction(
            "Zelle Payment To John Smith Jpm99Abcd123",
            "purchase",
            Decimal("-42.30"),
        )
        == "zelle"
    )
    assert (
        categorize_checking_transaction(
            "Zelle Payment From Nicholas Lopez Jpm99Cgbmlpz",
            "deposit",
            Decimal("26.00"),
        )
        == "zelle"
    )
    assert (
        categorize_checking_transaction(
            "Online Transfer From Chk 1234 Confirmation 987654",
            "deposit",
            Decimal("500.00"),
        )
        == "transfer"
    )


def test_village_payments_are_classified_as_housing() -> None:
    assert (
        categorize_checking_transaction(
            "Card Purchase 01/06 Village 909-869-2950 CA Card 3733",
            "purchase",
            Decimal("-1389.00"),
        )
        == "housing"
    )


def test_uncategorized_expense_falls_back_to_other() -> None:
    assert (
        categorize_checking_transaction(
            "Unrecognized Local Merchant 123",
            "purchase",
            Decimal("-12.00"),
        )
        == "other"
    )
