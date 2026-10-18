from fastapi import APIRouter, HTTPException, Query, status

from app.infrastructure.market_data.yahoo_finance import (
    DEFAULT_RANGE,
    VALID_RANGES,
    MarketDataUnavailableError,
    YahooFinanceProvider,
)
from app.interfaces.schemas import SecurityMarketResponse

router = APIRouter(prefix="/market", tags=["market"])
_provider = YahooFinanceProvider()


@router.get("/securities/{symbol}", response_model=SecurityMarketResponse)
def get_security_market_data(
    symbol: str,
    range_: str = Query(default=DEFAULT_RANGE, alias="range"),
) -> SecurityMarketResponse:
    if range_ not in VALID_RANGES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Range must be one of: {', '.join(sorted(VALID_RANGES))}.",
        )

    try:
        snapshot = _provider.fetch_security(symbol, range_=range_)
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not load market data from Yahoo Finance.",
        ) from exc

    return SecurityMarketResponse.from_snapshot(snapshot)
