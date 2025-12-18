# BCH Prediction Market - Current State Report

**Last Updated:** December 16, 2025  
**Status:** 🚧 In Development - Core functionality working on Chipnet  
**Network:** Chipnet (testnet)  
**Payment:** MUSD Stablecoin (CashToken)

---

## Executive Summary

The BCH Prediction Market is a decentralized prediction market platform using Bitcoin Cash CashTokens. The platform uses **MUSD stablecoin** for all collateral and payouts, providing price stability without BCH volatility exposure.

**Key Features:**
- **MUSD Payments**: All collateral in MUSD stablecoin ($1 USD)
- **On-the-Fly Minting**: Tokens created when first complementary trade occurs
- **Price Sum Validation**: Guarantees 1:1 collateral (YES + NO prices = 1 MUSD)
- **Linked Binary Markets**: Multi-outcome events via multiple linked YES/NO markets
- **Atomic Swaps**: Trustless covenant-to-covenant trading

---

## Architecture Overview

### On-the-Fly Minting Model

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET REGISTRATION (Off-chain)                   │
│  • Market registered with coordinator (pending status)               │
│  • Order book collects YES and NO buy orders                         │
│  • No on-chain transaction yet                                       │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼ (First complementary match)
                                  │ (MUST sum to 1 MUSD per token)
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET ACTIVATION (On-chain)                      │
│  Single atomic transaction:                                          │
│  1. Create YES token category (genesis)                              │
│  2. Create NO token category (genesis)                               │
│  3. Deploy contract with state NFT                                   │
│  4. Mint exact token amounts for matched orders                      │
│  5. Distribute tokens to YES/NO buyers                               │
│  6. Lock MUSD collateral (coordinator escrow)                        │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    TRADING (Order Book)                              │
│  • Central Limit Order Book (CLOB) for YES/NO tokens                 │
│  • Covenant-locked orders for trustless trading                      │
│  • Atomic swaps between buy/sell covenants                           │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    RESOLUTION & REDEMPTION                           │
│  • Oracle resolves market (YES or NO wins)                           │
│  • Winners redeem tokens for MUSD (1 MUSD per winning token)         │
└─────────────────────────────────────────────────────────────────────┘
```

### Linked Binary Markets (Multi-Outcome)

For events with multiple outcomes (elections, sports, etc.):

```
"Who wins the 2024 Election?" (4 candidates)

                    ┌─────────────────────────────────────┐
                    │       LINKED MARKETS GROUP          │
                    └─────────────────────────────────────┘
                                     │
     ┌──────────────┬───────────────┼───────────────┬──────────────┐
     │              │               │               │              │
     ▼              ▼               ▼               ▼              │
┌─────────┐   ┌─────────┐    ┌─────────┐    ┌─────────┐           │
│Market A │   │Market B │    │Market C │    │Market D │           │
│"A wins?"│   │"B wins?"│    │"C wins?"│    │"D wins?"│           │
│ YES/NO  │   │ YES/NO  │    │ YES/NO  │    │ YES/NO  │           │
│ 1000    │   │ 1000    │    │ 1000    │    │ 1000    │           │
│ MUSD    │   │ MUSD    │    │ MUSD    │    │ MUSD    │           │
└─────────┘   └─────────┘    └─────────┘    └─────────┘           │

Resolution: If B wins → Market B: YES wins, Markets A/C/D: NO wins
```

Benefits:
- Reuses proven `ConditionalTokensMVP` contract
- Each market has independent 1:1 collateral
- Arbitrage keeps prices balanced across outcomes
- Simpler than complex multi-outcome contracts

---

## Economic Model (MUSD Stablecoin)

| Parameter | Value |
|-----------|-------|
| MUSD Value | 1 MUSD = $1.00 USD (stablecoin) |
| MUSD Decimals | 6 (1,000,000 base units = 1 MUSD) |
| Share Value | 1 token = 1 MUSD max payout |
| Token Scale | 1 token = 1 MUSD at redemption |

### Price Sum Validation (1:1 Collateral Guarantee)

Markets only activate when YES + NO prices sum to exactly 1 MUSD per token:

```
✅ Valid:   YES @ $0.65 + NO @ $0.35 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.40 + NO @ $0.60 = $1.00 (1:1 ratio)
❌ Invalid: YES @ $0.60 + NO @ $0.60 = $1.20 (over-funded, rejected)
❌ Invalid: YES @ $0.40 + NO @ $0.40 = $0.80 (under-funded, rejected)
```

This validation is enforced at:
1. **Order Book**: When matching complementary buy orders for activation
2. **MarketFactory**: As a double-check during market activation

**Example Trade:**
- Buy 1000 YES @ $0.65 = 650 MUSD
- Buy 1000 NO @ $0.35 = 350 MUSD
- Total collateral: 1000 MUSD = 1000 tokens (guaranteed 1:1)

**Advantages of MUSD:**
- No BCH/USD conversion needed
- Prices stable in USD terms
- No exposure to BCH volatility
- **Guaranteed 1 MUSD payout per winning token**

---

## System Components

### Backend Services

| Service | Port | Purpose | Status |
|---------|------|---------|--------|
| **Coordinator** | 3002 | Market registration, activation, resolution, redemption | ✅ Working |
| **Order Book** | 3003 | Order matching, price discovery, trade execution | ✅ Working |
| **MongoDB** | 27017 | Market/trade persistence, price history | ✅ Working |

### Frontend

| Component | Purpose | Status |
|-----------|---------|--------|
| `Playground.tsx` | Main market browser and testing UI | ✅ Working |
| `MarketDetailPage.tsx` | Individual market view | ✅ Working |
| `TradeForm.tsx` | Order placement (buy/sell YES/NO) | ✅ Working |
| `OrderBook.tsx` | Live order book display | ✅ Working |
| `WalletConnect` | Wallet connection via WC v2 | ✅ Working |

### Smart Contracts

| Contract | Purpose | Status |
|----------|---------|--------|
| `ConditionalTokensMVP.cash` | Binary market (YES/NO tokens, MUSD collateral) | ✅ Working |
| `MintingOrder.cash` | Pre-activation orders (MUSD locked for minting) | ✅ Tested |
| `BuyOrder.cash` | Covenant-locked buy orders (MUSD → tokens) | ✅ Working |
| `SellOrder.cash` | Covenant-locked sell orders (tokens → MUSD) | ✅ Working |

All contracts use `bytes32 musdCategory` parameter for MUSD token validation.

### SDK

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Market creation, activation, token distribution | ✅ Working |
| `OrderCovenant.ts` | Covenant-locked order creation, fill, cancel, atomic swap | ✅ Working |
| `MintingOrderCovenant.ts` | Pre-activation covenant operations | ✅ Tested |
| `types.ts` | TypeScript interfaces for orders, markets, tokens | ✅ Complete |
| `musd.ts` | MUSD configuration and utilities | ✅ Working |

---

## API Endpoints

### Coordinator (port 3002)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check |
| GET | `/markets` | List all binary markets |
| POST | `/markets` | Register new pending market |
| GET | `/markets/:id` | Get market details |
| POST | `/markets/:id/activate` | Activate market with MUSD collateral |
| POST | `/markets/:id/resolve` | Resolve market (oracle) |
| POST | `/markets/:id/redeem` | Redeem winning tokens for MUSD |

#### Linked Markets (Multi-Outcome)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/linked-markets` | List all linked market groups |
| POST | `/linked-markets` | Create linked markets group |
| GET | `/linked-markets/:id` | Get linked markets details |
| POST | `/linked-markets/:id/resolve` | Resolve all markets in group |

### Order Book (port 3003)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/markets` | List all markets |
| POST | `/markets` | Register market with order book |
| GET | `/markets/:id` | Get market details |
| GET | `/markets/:id/price` | Get last traded prices |
| GET | `/markets/:id/trades` | Get trade history |
| GET | `/markets/:id/orderbook/:token` | Get YES/NO order book |
| GET | `/markets/:id/fillable` | Get fillable covenant orders |
| GET | `/markets/:id/matches` | Get matchable covenant pairs |
| POST | `/orders` | Submit signed order |
| POST | `/orders/:id/fill` | Record covenant fill |
| POST | `/orders/:id/cancel-covenant` | Record covenant cancel |

---

## Database Schema

**Database:** MongoDB at `mongodb://localhost:27017/bchpredict`

### Markets Collection
```javascript
{
  _id: "market_xxx",
  question: string,
  status: "pending" | "active" | "resolved",
  yesCategory: string | null,
  noCategory: string | null,
  contractAddress: string | null,
  musdCollateral: string | null,  // MUSD locked (bigint as string)
  outcome: "yes" | "no" | null,   // Resolution outcome
  lastYesPrice: number | null,
  lastNoPrice: number | null,
  linkedGroupId: string | null,   // For linked markets
  linkedOutcomeIndex: number | null,
  createdAt: number,
  activatedAt: number | null,
  resolvedAt: number | null
}
```

### Orders Collection
```javascript
{
  _id: string,
  marketId: string,
  side: "buy" | "sell",
  tokenType: "yes" | "no",
  amount: string,              // Token amount (bigint as string)
  price: string,               // MUSD per token (bigint as string)
  maker: string,
  makerPk: string,
  signature: string,
  nonce: string,
  expiry: number,
  status: "open" | "filled" | "partial" | "cancelled",
  filledAmount: string,
  lockTxid: string | null,     // Covenant lock TX
  lockVout: number | null,
  covenantAddress: string | null,
  createdAt: number
}
```

---

## File Structure

```
bch-prediction-market/
├── contracts/
│   ├── ConditionalTokensMVP.cash    # Binary market contract (MUSD)
│   ├── BuyOrder.cash                # Buy order covenant (MUSD)
│   └── SellOrder.cash               # Sell order covenant (MUSD)
├── artifacts/                       # Compiled contract artifacts
├── src/
│   ├── sdk/
│   │   ├── MarketFactory.ts         # Market lifecycle (MUSD)
│   │   ├── OrderCovenant.ts         # Covenant orders + atomic swaps
│   │   └── types.ts                 # TypeScript interfaces
│   ├── config/
│   │   └── musd.ts                  # MUSD configuration
│   ├── coordinator/
│   │   └── server.ts                # Coordinator API
│   ├── orderbook/
│   │   ├── server.ts                # Order book API
│   │   ├── OrderBook.ts             # Matching engine
│   │   └── settlement.ts            # Trade settlement
│   └── db/
│       └── index.ts                 # MongoDB module
├── scripts/
│   ├── mint-tmusd.ts                # Mint test MUSD on chipnet
│   ├── test-musd-binary-market.ts   # Binary market test
│   ├── test-linked-markets.ts       # Linked markets test
│   ├── test-musd-orders.ts          # Covenant order tests
│   └── common.ts                    # Wallet utilities
└── CURRENT_STATE.md                 # This file
```

---

## Running the System

### Prerequisites

1. **Node.js** v18+
2. **MongoDB** running locally (`mongodb://localhost:27017`)
3. **Chipnet BCH** for test wallets (faucet: https://tbch.googol.cash/)
4. **tMUSD tokens** (run `npm run mint:tmusd` to create)

### Start Backend Services

```bash
# Terminal 1: Coordinator Server
npm run coordinator

# Terminal 2: Order Book Server
npm run orderbook
```

### Start Frontend

```bash
# Terminal 3: Vite Dev Server
npm run dev
```

### Run Tests

```bash
# Test MUSD binary market lifecycle
npm run test:musd-binary

# Test linked markets (multi-outcome)
npm run test:linked-markets

# Test covenant orders and atomic swaps
npm run test:musd-orders

# Mint test MUSD tokens
npm run mint:tmusd
```

### Access
- Frontend: http://localhost:3000
- Coordinator API: http://localhost:3002
- Order Book API: http://localhost:3003

---

## Test Wallets (Chipnet)

| Wallet | Purpose | Address |
|--------|---------|---------|
| Coordinator | Market ops, escrow | `bchtest:qr22waedklejd424gha7m9p7r8gth7e9dqmv53v2dg` |
| Alice | Test buyer (YES) | `bchtest:qqftcumd36cyhfwtjp9qnjfuhl0j8wcfruejntd2xt` |
| Bob | Test buyer (NO) | `bchtest:qqw2eecy8ksd547zcyjajeg3rrqqh7y8usrn0wqaaz` |
| Oracle | Market resolution | `bchtest:qpz4wh04x689muttv06a35q76yvdz7awjglyqf6ds9` |

**Faucet:** https://tbch.googol.cash/

---

## Development Status

### ✅ Completed
- [x] MUSD stablecoin integration (all contracts)
- [x] Binary market lifecycle (create, activate, resolve, redeem)
- [x] Covenant-locked orders (BuyOrder, SellOrder)
- [x] MintingOrder covenants for pre-activation orders (prevents ghost orders)
- [x] Atomic swaps between covenants
- [x] Price sum validation (1:1 collateral guarantee)
- [x] Linked binary markets (multi-outcome via linked YES/NO)
- [x] MongoDB persistence
- [x] Order book with matching engine
- [x] Partial fills for market activation (different amounts supported)
- [x] Multi-order aggregation at same price level
- [x] Price improvement for overlapping orders (FIFO priority)
- [x] Automatic order migration post-activation
- [x] WalletConnect address prefix handling
- [x] Automatic order migration to active market post-activation
- [x] MintingOrder cancel flow (users can reclaim MUSD)
- [x] Frontend covenant locking UI for pending markets (MintingOrder)
- [x] Frontend covenant locking UI for active markets (BuyOrder/SellOrder)

### 🚧 In Progress
- [ ] Linked markets test script fixes (pending market object issue)

### 📋 Future
- [ ] Production MUSD integration (mainnet)
- [ ] Price charts and trade history UI
- [ ] Mobile-responsive design
- [ ] Production deployment

---

## Recent Changes (December 14-18, 2025)

1. **MUSD Stablecoin Integration** - All contracts now use MUSD instead of BCH
2. **Price Sum Validation** - Markets only activate when prices sum to 1 MUSD
3. **Linked Binary Markets** - Multi-outcome events via linked YES/NO markets
4. **Atomic Swaps** - Trustless covenant-to-covenant trading
5. **tMUSD Minting** - Script to create test MUSD on chipnet
6. **Coordinator Escrow** - MUSD held by coordinator during market lifecycle
7. **Enhanced Order Matching** - Partial fills, multi-order aggregation, automatic migration:
   - Orders no longer require exact amount matching for activation
   - Multiple orders at same price level are aggregated
   - Remaining orders automatically migrate to active market orderbook
8. **Price Improvement (FIFO)** - Orders matching when `yesPrice + noPrice >= $1.00`
   - First-in order gets their exact limit price
   - Later order gets price improvement (pays less)
   - Example: YES @ $0.65 + NO @ $0.40 → YES executes at $0.65, NO at $0.35
9. **WalletConnect Address Fix** - Proper `bchtest:` prefix handling for chipnet
10. **UI Liquidity Warnings** - Shows price source (Ask/Bid/Last) with low liquidity alerts
11. **MintingOrder Covenants** - Prevents ghost orders by requiring on-chain MUSD locks:
    - New `MintingOrder.cash` contract for pre-activation orders
    - Orderbook validates covenant UTXOs before accepting orders
    - Users can cancel and reclaim MUSD at any time
    - Coordinator fills covenants atomically during market activation
    - Test scripts: `test-minting-order.ts`, `test-minting-order-match.ts`, `test-minting-order-cancel.ts`
12. **Frontend Covenant Integration** - Full covenant locking support for all market types:
    - **Pending Markets (MintingOrder)**: `frontendMintingOrderService.ts` builds lock transactions
    - **Active Markets (BuyOrder/SellOrder)**: `frontendActiveOrderService.ts` builds lock transactions
    - `useCovenantLocking.ts` hook with `lockMusd`, `lockBuyOrder`, `lockSellOrder`, `cancelActiveOrder`
    - WalletConnect transaction format updated for Cashonize compatibility (stringified Uint8Array)
    - Public key recovery from signatures when wallet doesn't provide it
    - TradeForm shows step-by-step locking flow for both pending and active markets
13. **Dynamic Price Source Labels** - Limit order form shows price origin:
    - "Ask: $X.XX" when using best ask from orderbook
    - "Bid: $X.XX" when using best bid from orderbook
    - "Last: $X.XX" when using last trade price (orderbook empty)
    - "Est: $X.XX" when using initial market probability (no trades)
14. **Fresh Market Warning** - New info banner for pending markets with no activity

---

*Report generated: December 18, 2025*
