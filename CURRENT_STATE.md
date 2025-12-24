# BCH Prediction Market - Current State Report

**Last Updated:** December 24, 2025  
**Status:** 🚧 In Development - Core functionality working on Chipnet  
**Network:** Chipnet (testnet)  
**Payment:** MUSD Stablecoin (CashToken)

---

## Executive Summary

The BCH Prediction Market is a decentralized prediction market platform using Bitcoin Cash CashTokens. The platform uses **MUSD stablecoin** for all collateral and payouts, providing price stability without BCH volatility exposure.

**Key Features:**
- **MUSD Payments**: All collateral in MUSD stablecoin ($1 USD)
- **Instant Market Creation**: Markets are immediately active with pre-minted token supply
- **Pre-minted Tokens**: 1 billion YES + 1 billion NO tokens created at genesis
- **Cross-Book Matching**: Complementary YES/NO buy orders trigger token distribution
- **Price Sum Validation**: Guarantees 1:1 collateral (YES + NO prices = 1 MUSD)
- **Linked Binary Markets**: Multi-outcome events via multiple linked YES/NO markets
- **Atomic Swaps**: Trustless covenant-to-covenant trading

---

## Architecture Overview

### Instant Market Creation (Pre-mint Model)

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET CREATION (Instant)                        │
│  Coordinator creates market in a single atomic transaction:        │
│  1. Create YES token category (genesis) - 1 billion tokens         │
│  2. Create NO token category (genesis) - 1 billion tokens          │
│  3. Deploy contract with state NFT                                 │
│  4. All tokens held by coordinator for distribution                │
│  → Market is IMMEDIATELY ACTIVE for trading                        │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    CROSS-BOOK MATCHING                              │
│  When YES BUY + NO BUY orders sum to >= $1.00:                     │
│  1. Orderbook detects complementary match                          │
│  2. Coordinator distributes tokens from pre-minted supply          │
│  3. Both buyers receive their tokens                               │
│  4. MUSD collateral collected (tracked for redemption)             │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    SECONDARY TRADING (Order Book)                   │
│  • Central Limit Order Book (CLOB) for YES/NO tokens               │
│  • Covenant-locked orders for trustless trading                    │
│  • Atomic swaps between buy/sell covenants                         │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    RESOLUTION & REDEMPTION                          │
│  • Oracle resolves market (YES or NO wins)                         │
│  • Winners redeem tokens for MUSD (1 MUSD per winning token)       │
└─────────────────────────────────────────────────────────────────────┘
```

### Why Pre-mint Instead of On-the-Fly Minting?

**CashToken Limitation:** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time.

**Solution:** Pre-mint the full token supply (1 billion of each type) at market creation and distribute tokens on demand when matching orders are found.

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
| TOKEN_SCALE | 100,000 raw units = 1 share |
| PRICE_SCALE | 100,000,000 = $1.00 USD |
| Total Token Supply | 1 billion per outcome (YES/NO) |

### Price Sum Validation (1:1 Collateral Guarantee)

Cross-book matching only occurs when YES + NO buy prices sum to >= $1.00:

```
✅ Valid:   YES @ $0.65 + NO @ $0.35 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.60 + NO @ $0.40 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.70 + NO @ $0.40 = $1.10 (price improvement!)
❌ No match: YES @ $0.60 + NO @ $0.30 = $0.90 (under-funded)
```

**Price Improvement (FIFO):** When prices sum to > $1.00:
- First order gets their exact limit price
- Later order gets price improvement (pays less)
- Example: YES @ $0.65 (first) + NO @ $0.40 (second) → YES @ $0.65, NO @ $0.35

**Example Trade:**
- Buy 10 YES @ $0.60 = 6 MUSD
- Buy 10 NO @ $0.40 = 4 MUSD
- Total collateral: 10 MUSD = 10 token pairs (guaranteed 1:1)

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
| **Coordinator** | 3002 | Market creation, token distribution, resolution, redemption | ✅ Working |
| **Order Book** | 3003 | Order matching, cross-book detection, price discovery | ✅ Working |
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
| `BuyOrder.cash` | Covenant-locked buy orders (MUSD → tokens) | ✅ Working |
| `SellOrder.cash` | Covenant-locked sell orders (tokens → MUSD) | ✅ Working |
| `MintingOrder.cash` | Pre-activation orders (legacy, kept for reference) | ⚠️ Deprecated |

All contracts use `bytes32 musdCategory` parameter for MUSD token validation.

### SDK

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Market creation, resolution, redemption | ✅ Working |
| `OrderCovenant.ts` | Covenant-locked order creation, fill, cancel, atomic swap | ✅ Working |
| `types.ts` | TypeScript interfaces for orders, markets, tokens | ✅ Complete |
| `musd.ts` | MUSD configuration and utilities | ✅ Working |

---

## API Endpoints

### Coordinator (port 3002)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check |
| GET | `/config` | Get coordinator config (addresses, MUSD category) |
| GET | `/markets` | List all markets |
| POST | `/markets` | Create new instant market (pre-minted tokens) |
| GET | `/markets/:id` | Get market details |
| GET | `/markets/:id/supply` | Get token supply status |
| POST | `/markets/:id/distribute` | Distribute tokens (called by orderbook) |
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
  status: "active" | "resolved",  // No more "pending" state
  yesCategory: string,
  noCategory: string,
  contractAddress: string,
  tokenSupply: string,            // Pre-minted supply (1B)
  yesCirculating: string,         // Distributed YES tokens
  noCirculating: string,          // Distributed NO tokens
  musdCollateral: string,         // MUSD collected from distributions
  outcome: "yes" | "no" | null,   // Resolution outcome
  lastYesPrice: number | null,
  lastNoPrice: number | null,
  linkedGroupId: string | null,   // For linked markets
  linkedOutcomeIndex: number | null,
  createdAt: number,
  activatedAt: number,            // Same as createdAt (instant)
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

### Trades Collection
```javascript
{
  _id: ObjectId,
  marketId: string,
  side: "yes" | "no",
  price: number,
  amount: number,
  maker: string,
  taker: string | null,
  txHash: string | null,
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
│   │   └── server.ts                # Coordinator API (instant creation)
│   ├── orderbook/
│   │   ├── server.ts                # Order book API (cross-book matching)
│   │   ├── OrderBook.ts             # Matching engine
│   │   └── settlement.ts            # Trade settlement
│   └── db/
│       └── index.ts                 # MongoDB module
├── scripts/
│   ├── mint-tmusd.ts                # Mint test MUSD on chipnet
│   ├── test-instant-market.ts       # Test instant market creation
│   ├── check-coordinator-utxos.ts   # Check coordinator wallet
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
# Test instant market creation
npx tsx scripts/test-instant-market.ts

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
| Coordinator | Market ops, token distribution | `bchtest:qr22waedklejd424gha7m9p7r8gth7e9dqmv53v2dg` |
| Alice | Test buyer (YES) | `bchtest:qqftcumd36cyhfwtjp9qnjfuhl0j8wcfruejntd2xt` |
| Bob | Test buyer (NO) | `bchtest:qqw2eecy8ksd547zcyjajeg3rrqqh7y8usrn0wqaaz` |
| Oracle | Market resolution | `bchtest:qpz4wh04x689muttv06a35q76yvdz7awjglyqf6ds9` |

**Faucet:** https://tbch.googol.cash/

---

## Development Status

### ✅ Completed
- [x] MUSD stablecoin integration (all contracts)
- [x] **Instant market creation** (pre-minted tokens)
- [x] **Cross-book matching** (YES BUY + NO BUY → distribution)
- [x] **Covenant MUSD collection** (coordinator fills BuyOrder covenants, collects MUSD)
- [x] Token distribution from coordinator
- [x] Price tracking and last trade display
- [x] Binary market lifecycle (create, resolve, redeem)
- [x] Covenant-locked orders (BuyOrder, SellOrder)
- [x] Atomic swaps between covenants
- [x] Price sum validation (1:1 collateral guarantee)
- [x] Linked binary markets (multi-outcome via linked YES/NO)
- [x] MongoDB persistence
- [x] Order book with matching engine
- [x] Partial fills for orders
- [x] Price improvement for overlapping orders (FIFO priority)
- [x] WalletConnect address prefix handling
- [x] Frontend limit order covenant locking (BuyOrder/SellOrder)
- [x] **Live price history charts** (aggregated from trade data)
- [x] **Top Holders tab** with live data from MongoDB trades

### 📋 Future
- [ ] Frontend redemption UI
- [ ] Production MUSD integration (mainnet)
- [ ] Trade history UI
- [ ] Mobile-responsive design
- [ ] Production deployment

---

## Recent Changes

### December 24, 2025: Live Price History Charts & Top Holders

**Major: Live Price History Charts**

The "Probability History" chart now displays real price data aggregated from MongoDB trades instead of mock random-walk data.

**Implementation:**
1. **Database Aggregation** (`src/db/index.ts`)
   - Added `getMarketPriceHistory()` function with MongoDB aggregation pipeline
   - Groups trades by time bucket (default: 60 minutes)
   - Computes volume-weighted average price per side (YES/NO)
   - Returns normalized probabilities (0-1)

2. **API Endpoint** (`src/orderbook/server.ts`)
   - Added `GET /markets/:id/price-history` endpoint
   - Query params: `bucket` (minutes), `limit` (max data points)

3. **Frontend Integration** (`components/MarketDetail.tsx`)
   - Fetches live price history on market load
   - Transforms data for chart display
   - Shows empty state for markets without trades
   - Auto-refreshes every 60 seconds

**Top Holders Tab:**
- Now shows live holder data from MongoDB trades
- Displays YES/NO token holders with amounts

---

### December 22, 2025: Decimal Price Precision & Public Key Recovery

**Major: Support for Decimal Prices ($0.55, $0.45, etc.)**

Two critical fixes enabling proper handling of decimal prices and correct token distribution:

**1. Contract Formula Change (BuyOrder.cash, SellOrder.cash)**
- Changed parameter from `pricePerToken` to `pricePerShare`
- New formula: `musdAmount = (fillAmount * pricePerShare) / 10000000`
- Division happens AFTER multiplication to preserve precision
- Supports prices like $0.55/$0.45 without truncation errors

**2. Public Key Recovery Fix (walletconnect.ts)**
- Fixed Bitcoin message hash format (was missing prefix length byte)
- Correct format: `varint(24) + "Bitcoin Signed Message:\n" + varint(msg_len) + msg`
- Added verification to ensure recovered key matches signing address
- Tries all 4 recovery IDs if needed to find correct key

**Example - Decimal Prices Now Work:**
```
YES BUY @ $0.55 + NO BUY @ $0.45 = $1.00 match
   │
   ├─► Coordinator fills YES BuyOrder: 5.5 MUSD collected ✓
   └─► Coordinator fills NO BuyOrder: 4.5 MUSD collected ✓

Total: 10 MUSD collected, tokens distributed to correct addresses
```

---

### December 22, 2025: Covenant MUSD Collection Fix

**Major: Cross-Book Matching with Covenant MUSD Collection**

The coordinator now properly collects MUSD from BuyOrder covenants when matching complementary YES/NO orders.

**Issues Fixed:**

1. **Token Category Format** - MUSD token category must be used directly from the covenant UTXO (`covenantUtxo.token!.category`) rather than constants, ensuring exact byte-for-byte match for TransactionBuilder validation.

2. **Address Encoding Return Type** - libauth's `encodeCashAddress()` returns an object `{ address: '...' }` rather than a string directly. Fixed by extracting the `.address` property.

3. **BCH Change Validation** - Added validation to prevent negative BCH change amounts from being passed to transaction outputs.

**Working Flow:**
```
YES BUY @ $0.60 + NO BUY @ $0.40 = $1.00 match
   │
   ├─► Coordinator fills YES BuyOrder covenant
   │   └─► Collects 6 MUSD, distributes YES tokens to buyer
   │
   └─► Coordinator fills NO BuyOrder covenant
       └─► Collects 4 MUSD, distributes NO tokens to buyer

Total: 10 MUSD collected, 1M YES + 1M NO tokens distributed
```

### December 21, 2025: Instant Market Creation

**Major: Instant Market Creation with Pre-minted Supply**

1. **Eliminated Pending Market State** - Markets are now instantly active upon creation
2. **Pre-minted Token Supply** - 1 billion YES + 1 billion NO tokens minted at genesis
3. **Coordinator Token Holding** - All tokens held by coordinator, distributed on demand
4. **Cross-Book Matching** - When YES BUY + NO BUY orders sum to >= $1.00:
   - Orderbook detects the match
   - Coordinator distributes tokens from pre-minted supply
   - Trade prices recorded for UI display
5. **Removed MintingOrder Dependency** - No longer needed since markets are instant

**Bug Fixes:**

6. **MUSD Calculation Fix** - Formula was dividing by 10B instead of 10M (1000x error)
7. **Market Database Registration** - Active markets now properly created in MongoDB
8. **Price Tracking** - Last traded prices recorded and displayed on YES/NO buttons
9. **Fresh Market UI** - Simplified info text for new markets without trades

**Architecture Simplification:**

10. **Simplified Market States** - Only "active" and "resolved" (no "pending")
11. **Simplified Frontend** - Removed all pending market logic from TradeForm
12. **Unified Order Flow** - All orders use the same BuyOrder/SellOrder covenants

---

*Report generated: December 24, 2025*
