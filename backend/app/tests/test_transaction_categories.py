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

    assert categorize_checking_transaction(
        "State estimated tax payment",
        "purchase",
        Decimal("-125.00"),
    ) == "taxes"
    assert categorize_checking_transaction("ZELLE TAX PAYMENT", "purchase", Decimal("-80.00")) == "taxes"
    assert categorize_checking_transaction("Tax refund", "credit", Decimal("125.00")) == "taxes"
    assert categorize_checking_transaction("Taxi ride", "purchase", Decimal("-35.00")) != "taxes"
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


def test_rent_payments_are_classified_as_rent() -> None:
    assert (
        categorize_checking_transaction(
            "ACH PAYMENT PROPERTY MANAGEMENT RENT",
            "payment",
            Decimal("-1800.00"),
        )
        == "rent"
    )


def test_high_confidence_gas_and_housing_signals_are_prioritized() -> None:
    assert (
        categorize_checking_transaction(
            "Card Purchase Costco Gas Pomona CA",
            "purchase",
            Decimal("-55.00"),
        )
        == "gas"
    )
    assert (
        categorize_checking_transaction(
            "ACH PAYMENT SOUTHERN CALIFORNIA EDISON",
            "payment",
            Decimal("-140.00"),
        )
        == "bills_utilities"
    )
    assert (
        categorize_checking_transaction(
            "Monthly mortgage payment",
            "payment",
            Decimal("-2400.00"),
        )
        == "housing"
    )


def test_gas_word_in_unrelated_merchant_does_not_force_gas_category() -> None:
    assert (
        categorize_checking_transaction(
            "Gaslight Theater ticket",
            "purchase",
            Decimal("-35.00"),
        )
        != "gas"
    )


def test_plaid_categories_are_normalized_for_legacy_transactions() -> None:
    from app.application.transaction_categories import resolve_checking_category

    assert (
        resolve_checking_category(
            "Card Purchase Trader Joe's",
            "purchase",
            Decimal("-48.00"),
            "FOOD_AND_DRINK",
        )
        == "groceries"
    )
    assert (
        resolve_checking_category(
            "Monthly rent payment",
            "payment",
            Decimal("-1800.00"),
            "RENT_AND_UTILITIES",
        )
        == "rent"
    )
    assert (
        resolve_checking_category(
            "Unknown merchant",
            "purchase",
            Decimal("-12.00"),
            "GENERAL_MERCHANDISE",
        )
        == "retail"
    )


def test_custom_category_preserves_user_label() -> None:
    from app.application.transaction_categories import resolve_checking_category

    assert (
        resolve_checking_category(
            "Venmo payment",
            "purchase",
            Decimal("-25.00"),
            "Venmo",
        )
        == "Venmo"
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


def test_food_keywords_catch_common_restaurant_statement_variants() -> None:
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/03 Tacos El Rancho Pomona CA Card 3733",
            "purchase",
            Decimal("-18.75"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/04 BJ's Restaurant Brewhouse Chino CA Card 3733",
            "purchase",
            Decimal("-42.10"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/03 Innovation Brew Works Pomona CA Card 3733",
            "purchase",
            Decimal("-25.86"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/12 Tst*Raising Cane's Claremont CA Card 3733",
            "purchase",
            Decimal("-14.29"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/08 Sq *Pho Saigon Noodle Pomona CA Card 3733",
            "purchase",
            Decimal("-22.40"),
        )
        == "eating_out"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/10 Local Kitchen Pomona CA Card 3733",
            "purchase",
            Decimal("-31.15"),
        )
        == "eating_out"
    )


def test_grocery_keywords_catch_markets_and_food_stores() -> None:
    assert (
        categorize_checking_transaction(
            "Card Purchase 09/18 Neighborhood Market Pomona CA Card 3733",
            "purchase",
            Decimal("-12.00"),
        )
        == "groceries"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase With Pin 09/02 Stater Bros Markets #144",
            "purchase",
            Decimal("-64.18"),
        )
        == "groceries"
    )
    assert (
        categorize_checking_transaction(
            "Card Purchase With Pin 09/06 Food 4 Less #348 Pomona CA Card",
            "purchase",
            Decimal("-47.90"),
        )
        == "groceries"
    )


def test_personal_rows_are_rescored_when_rules_improve() -> None:
    from app.application.transaction_categories import resolve_checking_category

    assert (
        resolve_checking_category(
            "Card Purchase 09/10 Local Kitchen Pomona CA Card 3733",
            "purchase",
            Decimal("-31.15"),
            "other",
        )
        == "eating_out"
    )
    assert (
        resolve_checking_category(
            "Card Purchase 09/18 Neighborhood Market Pomona CA Card 3733",
            "purchase",
            Decimal("-12.00"),
            "personal",
        )
        == "groceries"
    )
    assert (
        resolve_checking_category(
            "Whole Foods Market",
            "purchase",
            Decimal("-20.00"),
            "retail",
        )
        == "retail"
    )
    assert (
        resolve_checking_category(
            "Local Kitchen",
            "buy",
            Decimal("-15.00"),
            None,
        )
        is None
    )
