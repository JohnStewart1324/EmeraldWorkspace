# Architecture

The project follows Clean Architecture with Domain Driven Design boundaries.

## Backend Layers

- `domain`: pure business concepts such as accounts, securities, holdings, transactions, money, and portfolio calculations.
- `application`: use cases that orchestrate domain behavior through ports.
- `infrastructure`: database models, repository implementations, market data providers, and Fidelity Access provider adapters.
- `interfaces`: FastAPI routes and transport schemas.

Domain code must not import FastAPI, SQLAlchemy, HTTP clients, or vendor SDKs.

## Aggregates

- `BrokerageAccount`: an account authorized through Fidelity Access.
- `Security`: a tradable instrument such as a stock, ETF, mutual fund, or money market fund.
- `Holding`: a point-in-time owned position.
- `InvestmentTransaction`: a normalized brokerage transaction.
- `PortfolioSnapshot`: a calculated view of account value, allocation, and performance metrics.

## Fidelity Access Boundary

Fidelity Access is represented as an application port. The initial infrastructure adapter is named for Plaid because Plaid can broker Fidelity Access for investment holdings and transactions. The domain does not know that Plaid exists.

## Data Flow

1. Frontend asks the backend for a link token.
2. User authorizes Fidelity through the provider's secure flow.
3. Backend exchanges the provider token and stores encrypted integration metadata.
4. Backend syncs raw provider data into normalized domain tables.
5. Portfolio queries read from local normalized state.
