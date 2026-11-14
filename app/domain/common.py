from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal


@dataclass(frozen=True)
class Money:
    amount: Decimal
    currency: str = "USD"

    @classmethod
    def usd(cls, value: Decimal | int | float | str) -> "Money":
        return cls(Decimal(str(value)), "USD")

    def rounded(self) -> "Money":
        return Money(self.amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), self.currency)

    def as_float(self) -> float:
        return float(self.rounded().amount)
