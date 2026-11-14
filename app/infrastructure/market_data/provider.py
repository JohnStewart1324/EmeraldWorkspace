from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class MarketQuote:
    symbol: str
    price: Decimal
    currency: str = "USD"


class MarketDataProvider:
    def latest_quote(self, symbol: str) -> MarketQuote:
        raise NotImplementedError
