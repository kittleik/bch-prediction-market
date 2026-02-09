# Implementation Plan: Kalshi Fee Model (DEPRECATED)

> **NOTE: This plan has been superseded by the Flat Redemption Fee Model.**
> See [flat-redemption-fee-plan.md](./flat-redemption-fee-plan.md) for the current implementation.

## Why Deprecated?

The profit-based (Kalshi) model requires tracking user positions to calculate cost basis.
However, CashTokens can be transferred between wallets off-platform, which:

1. **Breaks position tracking** - Tokens moving outside our system aren't tracked
2. **Creates fee avoidance loophole** - Buy tokens → transfer to new wallet → redeem with no cost basis = no fee

The flat redemption fee model avoids these issues by charging a simple percentage of gross payout,
with no position tracking required.

---

*Original plan content preserved below for historical reference.*

---

## Original Overview

Replace the current (non-functional) maker/taker trading fee model with the Kalshi-style "fee on net profit at resolution" model.

### Why Change?

The current trading fee model doesn't work for fully-collateralized prediction markets:
- YES + NO = $1.00 is locked in collateral
- Every MUSD sent to coordinator must go somewhere (tokens cost money)
- Fees can't be "retained" during trading - they get returned as price improvement

### Kalshi Model (Deprecated)

- **NO fees during trading** - Users trade freely
- **Fee charged at resolution** on net profit only
- **Only winners pay**, and only on their actual profit
- **Losers pay nothing** (their tokens are worthless)

### Fee Structure (Deprecated)

| Scenario | Fee |
|----------|-----|
| Profit on winning position | **5% of net profit** |
| Break-even or loss | **$0** |
| Losing side of market | **$0** |

---

*Deprecated: February 2026*
*Replaced by: flat-redemption-fee-plan.md*
