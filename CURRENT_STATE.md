# BCH Prediction Market - Current State Report

**Last Updated:** February 18, 2026
**Status:** 🚧 In Development - Core functionality working on Chipnet
**Network:** Chipnet (testnet)
**Payment:** MUSD Stablecoin (CashToken)
**Architecture:** Market Manager (per-market HD wallets)

---

## Executive Summary

The BCH Prediction Market is a decentralized prediction market platform using Bitcoin Cash CashTokens. The platform uses **MUSD stablecoin** for all collateral and payouts, providing price stability without BCH volatility exposure.

**Key Features:**
- **MUSD Payments**: All collateral in MUSD stablecoin ($1 USD)
- **Instant Market Creation**: Markets are immediately active with pre-minted token supply
- **Pre-minted Tokens**: 1 billion YES + 1 billion NO tokens created at genesis
- **Cross-Book Matching**: Complementary YES/NO buy orders trigger token distribution
- **Secondary Market Matching**: BUY vs SELL on same token type (coordinator-mediated two-TX fill)
- **Price Sum Validation**: Guarantees 1:1 collateral (YES + NO prices = 1 MUSD)
- **Linked Binary Markets**: Multi-outcome events via multiple linked YES/NO markets
- **Multi-Outcome Market View**: Unified detail page with outcome switching and multi-line charts
- **Grouped Market Cards**: Linked markets displayed as single card with resolve-all functionality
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
│  • Secondary matching: BUY vs SELL on same token (two-TX fill)     │
│  • Atomic swaps between buy/sell covenants                         │
│  • Market orders with depth pre-computation                        │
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

### Market Manager Architecture (Per-Market Wallets)

**Status:** ✅ Implemented (January 2026)

The coordinator has been refactored from a single global wallet to a **per-market wallet** architecture using HD (Hierarchical Deterministic) key derivation. Each market (binary or linked submarket) has its own isolated wallet.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    COORDINATOR SERVICE (port 3002)                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    HD MASTER SEED (from ENV)                         │   │
│  │                 COORDINATOR_MASTER_SEED=<256-bit hex>                │   │
│  └───────────────────────────────┬─────────────────────────────────────┘   │
│                                  │                                          │
│          ┌───────────────────────┼───────────────────────┐                 │
│          │                       │                       │                  │
│          ▼                       ▼                       ▼                  │
│  ┌───────────────┐      ┌───────────────┐      ┌───────────────┐          │
│  │ MarketManager │      │ MarketManager │      │ MarketManager │          │
│  │   (binary/0)  │      │   (binary/1)  │      │   (linked/0)  │   ...    │
│  ├───────────────┤      ├───────────────┤      ├───────────────┤          │
│  │ Wallet A      │      │ Wallet B      │      │ Wallet C      │          │
│  │ m/44'/145'/   │      │ m/44'/145'/   │      │ m/44'/145'/   │          │
│  │ 0'/0/0        │      │ 0'/0/1        │      │ 1'/0/0        │          │
│  ├───────────────┤      ├───────────────┤      ├───────────────┤          │
│  │ YES tokens    │      │ YES tokens    │      │ YES tokens    │          │
│  │ NO tokens     │      │ NO tokens     │      │ NO tokens     │          │
│  │ MUSD balance  │      │ MUSD balance  │      │ MUSD balance  │          │
│  └───────────────┘      └───────────────┘      └───────────────┘          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

**HD Derivation Paths:**
```
Binary Markets:   m/44'/145'/0'/0/{index}
Linked Markets:   m/44'/145'/1'/0/{index}

Examples:
  m/44'/145'/0'/0/0  → Binary Market #1 wallet
  m/44'/145'/0'/0/1  → Binary Market #2 wallet
  m/44'/145'/1'/0/0  → Linked Submarket #1 wallet
  m/44'/145'/1'/0/1  → Linked Submarket #2 wallet
```

**Benefits:**
- **No UTXO Contention**: Each market has isolated UTXOs, eliminating race conditions
- **Horizontal Scalability**: Can support thousands of concurrent markets
- **Failure Isolation**: Issues in one market don't affect others
- **Security**: No single wallet holds ALL collateral
- **Audit Trail**: Per-market transaction history

**Key Components:**

| File | Purpose |
|------|---------|
| `src/coordinator/walletDerivation.ts` | HD wallet derivation from master seed |
| `src/coordinator/state.ts` | MarketManager registry + LinkedGroupCoordinator registry |
| `src/db/index.ts` | Derivation counter collection for atomic index allocation |

**Database Fields (per market):**
```javascript
{
  walletDerivationIndex: number,    // HD derivation index
  walletDerivationType: 'binary' | 'linked',  // Which account path
  publicKeyHash: string,            // Wallet's PKH (for covenant validation)
}
```

**Environment Configuration:**
```bash
# Master seed for HD wallet derivation (256-bit hex)
# Generate with: openssl rand -hex 32
COORDINATOR_MASTER_SEED=<your-seed>

# Enable per-market wallets (default: true when seed is set)
USE_MARKET_MANAGERS=true
```

**Frontend Integration:**

The frontend uses `market.walletPublicKeyHash` when creating BuyOrder/SellOrder covenants:

```typescript
// TradeForm.tsx
const result = await lockBuyOrder({
  tokenAmount,
  pricePerToken,
  makerPublicKey,
  tokenCategory,
  coordinatorPkh: market.walletPublicKeyHash, // Per-market PKH
});
```

This ensures covenants are created with the correct `coordinatorPkh` parameter, allowing the market-specific wallet to fill orders.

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
| `MarketDetailPage.tsx` | Individual market view (multi-outcome aware) | ✅ Working |
| `MarketDetail.tsx` | Market detail with outcome switching, multi-line charts | ✅ Working |
| `PlaygroundGroupedMarketCard.tsx` | Grouped linked market card with resolve-all | ✅ Working |
| `EditMarketModal.tsx` | Edit off-chain market metadata (category, dates, etc.) | ✅ Working |
| `RedemptionPanel.tsx` | Token redemption for resolved markets | ✅ Working |
| `TradeForm.tsx` | Order placement with outcome switching | ✅ Working |
| `OrderBook.tsx` | Live order book display | ✅ Working |
| `WalletConnect` | Wallet connection via WC v2 | ✅ Working |
| `Portfolio.tsx` | Holdings, open orders, order history (mobile-responsive) | ✅ Working |
| `Navbar.tsx` | Navigation with Portfolio link (when connected) | ✅ Working |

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
| GET | `/coordinator` | Coordinator wallet info |
| GET | `/fee-wallet` | Fee wallet address and balance |
| GET | `/markets` | List all markets |
| POST | `/markets` | Create new instant market (pre-minted tokens) |
| GET | `/markets/:id` | Get market details |
| PATCH | `/markets/:id` | Update off-chain market metadata (category, description, etc.) |
| GET | `/markets/:id/supply` | Get token supply status |
| POST | `/markets/:id/distribute` | Distribute tokens (called by orderbook) |
| POST | `/markets/:id/resolve` | Resolve market (oracle) |
| POST | `/markets/:id/redeem` | Redeem winning tokens for MUSD (coordinator-only) |
| POST | `/markets/:id/prepare-redemption` | Prepare redemption TX for user signing via WalletConnect |
| POST | `/markets/:id/prepare-consolidation` | Consolidate multiple token UTXOs into one (for batch redemption) |
| POST | `/markets/:id/secondary-fill` | Execute secondary fill (BUY vs SELL on same token) |

#### Linked Markets (Multi-Outcome)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/linked-markets` | List all linked market groups |
| POST | `/linked-markets` | Create linked markets group |
| GET | `/linked-markets/:id` | Get linked markets details |
| POST | `/linked-markets/:id/resolve` | Resolve all markets in group |

#### Sports API (Oracle Database)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/sports-api/matches` | List upcoming matches from oracle_sports_db |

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
| POST | `/orders/intent` | Create order intent (atomic lock+submit) |
| PUT | `/orders/intent/:id/confirm` | Confirm intent with covenant proof |
| GET | `/check-fee-type` | Check maker/taker fee type (legacy) |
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
  linkedOutcomeName: string | null, // Display name for outcome
  category: string | null,        // Off-chain: market category
  subcategory: string | null,     // Off-chain: market subcategory
  description: string | null,     // Off-chain: market description
  resolutionDate: number | null,  // Off-chain: expected resolution timestamp
  resolutionCriteria: string | null, // Off-chain: how outcome is determined
  groupName: string | null,       // Off-chain: linked group display name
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
  status: "intent" | "open" | "filled" | "partial" | "cancelled" | "expired",
  filledAmount: string,
  lockTxid: string | null,     // Covenant lock TX
  lockVout: number | null,
  covenantAddress: string | null,
  covenantTokenCategory: string | null,  // Token category (LE hex) used in covenant
  createdAt: number,
  // Intent fields (for atomic lock+submit flow)
  intentExpiresAt: number | null,    // TTL for intent orders (5 min)
  intentFeeType: "maker" | "taker" | null,  // Pre-determined fee type
  intentRequiredMusd: string | null  // Exact MUSD to lock in covenant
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
│   │   ├── musd.ts                  # MUSD configuration
│   │   └── coordinator.ts           # Coordinator PKH config
│   ├── coordinator/
│   │   ├── server.ts                # Coordinator API (instant creation)
│   │   ├── state.ts                 # Market registries (managerRegistry, linkedGroupRegistry)
│   │   ├── types.ts                 # StoredMarket, LinkedMarkets interfaces
│   │   ├── walletDerivation.ts      # HD wallet derivation from master seed
│   │   └── routes/
│   │       ├── markets.ts           # Binary market routes
│   │       ├── marketActions.ts     # Distribution, resolution, redemption
│   │       ├── linkedMarkets.ts     # Linked market routes
│   │       └── sportsApi.ts        # Oracle sports DB proxy (match data)
│   ├── orderbook/
│   │   ├── server.ts                # Order book API (cross-book matching, intent cleanup)
│   │   ├── OrderBook.ts             # Matching engine
│   │   └── settlement.ts            # Trade settlement
│   ├── constants/
│   │   └── categories.ts             # Market category definitions
│   ├── services/
│   │   ├── onChainCovenantScanner.ts  # DB-based orphaned covenant recovery
│   │   ├── pendingCovenantStore.ts    # localStorage safety net for locked covenants
│   │   ├── orderBookApi.ts            # Order book API client
│   │   ├── coordinatorApi.ts          # Coordinator API client (incl. updateMarketMetadata, getFeeWalletInfo)
│   │   └── frontendMintingOrderService.ts  # Frontend minting order service
│   ├── db/
│   │   └── index.ts                 # MongoDB module (markets, orders, derivationCounters)
│   └── utils/
│       └── outcomeColors.ts         # Color assignment for multi-outcome markets
├── scripts/
│   ├── mint-tmusd.ts                # Mint test MUSD on chipnet
│   ├── test-instant-market.ts       # Test instant market creation
│   ├── check-coordinator-utxos.ts   # Check coordinator wallet
│   └── common.ts                    # Wallet utilities
├── docs/
│   ├── market-manager-refactor-plan.md  # MarketManager architecture plan
│   └── claude/                          # Implementation plans and bug reports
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
- [x] **Cross-book matching for linked markets** (multi-outcome submarkets with correct token categories)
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
- [x] **Continuous chart lines** with proper start times (lines start at first trade, not 50%)
- [x] **Top Holders tab** with live data from MongoDB trades
- [x] **Per-submarket breakdown** in Volume and Top Holders tabs for multi-outcome markets
- [x] **Frontend redemption UI** with WalletConnect user signing
- [x] **Portfolio page** with holdings, open orders, and order history
- [x] **Mobile-responsive tables** in Portfolio (card layout on mobile)
- [x] **Get MUSD prompt** on Portfolio when balance is 0
- [x] **Portfolio nav link** in navbar (shows when wallet connected)
- [x] **Mobile navigation menu** with slide-out drawer (hamburger menu)
- [x] **Multi-outcome market detail view** with outcome switching, multi-line charts
- [x] **Grouped market cards** displaying linked markets as single card with resolve-all
- [x] **Multi-outcome redemption panel** with outcome selector tabs
- [x] **Electrum provider reliability** with singleton pattern and retry logic
- [x] **Resolved market indicators** showing winning outcome badge inline with title
- [x] **Market Manager Architecture** - per-market HD wallets for UTXO isolation
  - HD derivation from master seed (BIP-44 paths)
  - Auto-funding of new market wallets from coordinator
  - Per-market `walletPublicKeyHash` for covenant validation
  - Database persistence of derivation indices
  - Frontend integration passing market-specific PKH to covenants
- [x] **Fresh market price display** - markets without trades show "—" instead of 50%
- [x] **Maker/Taker Trading Fees** — 0.5% maker / 1.5% taker on-chain enforcement
  - FIFO-based maker/taker determination
  - Fees embedded in BuyOrder/SellOrder covenant contracts
  - Fee type correctly propagated through buildLockBuyOrderTransaction()
- [x] **Atomic Lock+Submit** — Intent-based order flow eliminates fee race condition
  - Single-click order placement (was two-step Lock → Submit)
  - Intent reserves orderbook slot before covenant lock
  - 5-minute TTL with automatic cleanup
  - Server-side MUSD calculation for guaranteed correctness
- [x] **Price-Time Priority Matching** — Industry-standard cross-book matching order
  - Best price for taker matched first (highest surplus = most price improvement)
  - FIFO tiebreaker among equal surplus (rewards early liquidity provision)
  - Replaced previous liquidity-priority (largest fill first) sort
- [x] **BCH Auto-Refill for Market Wallets** — Prevents silent fill failures
  - Auto-refill from global coordinator when market wallet BCH drops below 10,000 sats
  - Pre-flight check uses market-specific wallet (not global coordinator)
  - Sequential fill processing with BCH change reuse between fills
- [x] **Dust MUSD Sweep** — Returns unfillable covenant dust to buyer
  - Detects when remaining MUSD is too small for even 1 more share + fee
  - Sweeps via `coordinatorCancel()` using unconfirmed TX chaining
  - Contract enforces funds go to buyer (coordinator can't redirect)
- [x] **Batch Redemption** — Consolidate + redeem in 2 signatures regardless of UTXO count
  - Token consolidation endpoint merges N winning token UTXOs into 1 (user signs once)
  - Multi-MUSD-UTXO support: redemption TX gathers fragmented MUSD from market wallet
  - Retry logic for mempool propagation between consolidation and redemption
  - Single UTXO path unchanged (1 signature, no consolidation step)
- [x] **Multi-Outcome Order Cancel** — Cancel orders from any linked submarket correctly
  - Uses order's market-specific `walletPublicKeyHash` and `tokenCategory` (not current page's)
  - StrandedOrdersPanel and MarketTabs both support multi-outcome cancel
  - Coordinator cancel endpoint uses MarketManager wallet lookup by `marketId`
- [x] **WalletConnect Covenant Signing Fix** — Proper Cashonize integration for user-signed cancel
  - `contract` field with `artifact.contractName`, `redeemScript`, and `abiFunction` for covenant detection
  - P2SH32 `lockingBytecode` (35 bytes) instead of redeemScript
  - Unlocking bytecode template with sig/pubkey placeholders + function selector + redeemScript push
  - Eliminates `rebuildTxWithFunctionSelector` post-processing hack
- [x] **Public Key Recovery from Blockchain** — No more wallet reconnect required after page refresh
  - Extracts compressed public key from on-chain P2PKH inputs in lock TX
  - Falls back to address history search (handles partial-fill scenarios)
  - Avoids `signMessage` which corrupts WalletConnect session before `signTransaction`
- [x] **CashScript RedeemScript Fix** — Correct bytecode extraction for covenant signing
  - `hexToBin(contract.bytecode)` instead of `Uint8Array.from(contract.redeemScript)`
  - `contract.redeemScript` is a Script ops array; `Uint8Array.from()` silently corrupts data pushes
- [x] **Orphaned Covenant Recovery** — DB-based recovery for locked funds after browser crash
  - Two-tier recovery: localStorage (fast path) + DB-based expired intent scan (cross-device)
  - Expired intents preserved in DB instead of deleted (status='expired')
  - Reconstructs exact covenant address from intent params (~3 Electrum calls vs 200+)
  - Portfolio "Locked Funds" tab with cancel buttons for reclaiming funds
  - TradeForm saves covenant data to localStorage immediately after broadcast
- [x] **Linked Markets Outcome Sorting** — Smart ordering for multi-outcome market cards
  - ≤3 outcomes: preserve creation order via `sortOrder` (e.g., sports matches)
  - >3 outcomes: sort by probability descending (e.g., tournament winners)
- [x] **Block Explorer URL Migration** — Updated from `chipnet.imaginary.cash` to `chipnet.chaingraph.cash`
- [x] **Secondary Market Matching** — BUY vs SELL on same token type via coordinator two-TX fill
  - Coordinator fills SellOrder (collects tokens), then fills BuyOrder (delivers tokens)
  - Coordinator is net-zero: tokens flow through, not held
  - Iterative matching with database as source of truth
  - Runs before cross-book matching on order confirmation
- [x] **Market Order Support** — Market orders with depth pre-computation
  - Intent endpoint scans opposite side of book for fillable depth
  - Only locks fillable amount at worst fill price (not unlimited)
  - MUSD budget support for BUY orders (spend limit)
  - Unfilled remainder becomes resting limit order at worst fill price
- [x] **Trading Simulator** — 8 automated chipnet test scenarios (53 assertions)
  - Programmatic trading agents with HD wallets, MUSD funding, order placement
  - Scenarios: cross-book, price improvement, cancellation, secondary, lifecycle, market orders, stress, multi-outcome
  - `npm run test:chipnet` runs all scenarios and generates timestamped markdown reports
  - Testing uncovered and fixed 5 bugs: market wallet BCH depletion, LE/BE token category mismatch, market order depth zero-value, linked market resolution, stale order tracking

- [x] **Sports API Integration** — Create markets from live sports data (oracle_sports_db)
  - `GET /sports-api/matches` proxies upcoming match data from oracle MongoDB
  - Unified "+ Create Market" button with Binary / Multi-Outcome / From API options
  - Match browser with date grouping, auto-populated 3-way linked market creation
  - Review step with editable fields before confirming
- [x] **Unified Frontpage Market Cards** — Home page and Playground share identical market card components
  - PlaygroundMarketCard and PlaygroundGroupedMarketCard reused on frontpage
  - Resolve/edit controls conditionally rendered (admin-only on Playground)
  - Route-based navigation to `/market/:id` on click (replaces in-place MarketDetail)
  - useMarkets hook exposes raw StoredMarket data and price/volume Maps
- [x] **Edit Market Metadata** — Update off-chain market fields via PATCH API
  - PATCH /markets/:id endpoint with category/subcategory validation
  - Editable fields: question, groupName, category, subcategory, description, resolutionDate, resolutionCriteria
  - Updates both in-memory registry and MongoDB
  - Group-level changes (groupName, category) propagate to all sibling markets
  - EditMarketModal component with pencil icon on Playground cards
- [x] **Fee Wallet Display** — Playground shows fee wallet address and balance
  - GET /fee-wallet endpoint returns address, PKH, and BCH balance
  - Replaced Commands info card with Fee Wallet status card
- [x] **Linked Market Outcome Index Fix** — Fixed reversed outcome ordering on market cards
  - DB persistence: outcomeIndex and outcomeName now saved to MongoDB on linked market creation
  - Frontend fallback: sort by createdAt ascending when linkedOutcomeIndex is undefined

### 📋 Future
- [ ] Production MUSD integration (mainnet)
- [ ] Trade history UI
- [ ] Production deployment
- [ ] Progressive elimination for linked markets (see below)
- [ ] Advanced UTXO management for coordinator
  - Auto-split large UTXOs into fee-sized chunks for dust sweep efficiency
  - Auto-consolidate dust UTXOs during low activity

---

## Planned Feature: Progressive Elimination for Linked Markets

### Problem Statement

For tournament-style events (World Cup, March Madness, elections with dropouts), outcomes get eliminated progressively over time. The current linked markets resolution only supports "declare the winner" - all markets must be resolved simultaneously.

**Example - World Cup 2026:**
```
32 teams start
│
├─ Group Stage Complete → 16 teams eliminated (resolve to NO)
│   └─ Remaining 16 markets stay active for trading
│
├─ Round of 16 → 8 more eliminated
├─ Quarter Finals → 4 more eliminated
├─ Semi Finals → 2 more eliminated
└─ Final → 1 winner declared
```

### Current Limitation

The `/linked-markets/:id/resolve` endpoint requires `winningOutcomeIndex` - you MUST declare a winner. The validation also blocks resolution if any markets are not `status: 'active'`:

```typescript
// src/coordinator/routes/linkedMarkets.ts:477-489
const inactiveMarkets = linked.marketIds.filter(marketId => {
  const market = marketRegistry.get(marketId);
  return market?.status !== 'active';  // Blocks if ANY market is resolved
});
```

This means:
1. Cannot resolve individual outcomes to NO while leaving others active
2. Cannot use `/linked-markets/:id/resolve` after individual resolutions

### Proposed Solution: Add "Eliminate" Endpoint

**New Endpoint:**
```
POST /linked-markets/:id/eliminate
Body: { outcomeIndices: [3, 7, 12, 15] }  // Teams knocked out this round
```

**Behavior:**
1. Resolve specified markets to `outcome = 0` (NO wins)
2. Keep remaining markets active for continued trading
3. Update group status to track eliminated count
4. When only 1 market remains active → auto-resolve as winner (optional)

**Implementation Notes:**

1. **New route in `src/coordinator/routes/linkedMarkets.ts`:**
   ```typescript
   linkedMarketRoutes.post('/:id/eliminate', async (c) => {
     const { outcomeIndices } = await c.req.json();
     // Validate indices are within range
     // Validate those markets are still active (not already eliminated)
     // For each index: resolve market with outcome = 0
     // Update linked group metadata (eliminatedCount, remainingActive)
     // Optionally: if only 1 remains, auto-resolve as winner
   });
   ```

2. **Update linked group schema:**
   ```typescript
   interface LinkedMarketsGroup {
     // ... existing fields ...
     eliminatedIndices: number[];      // Track which outcomes are eliminated
     remainingActiveCount: number;     // Quick check for auto-resolution
   }
   ```

3. **Modify validation in `/linked-markets/:id/resolve`:**
   - Allow resolution even if some markets are already resolved (eliminated)
   - Only require the winning market to be active
   - Skip already-resolved markets in the resolution loop

4. **Frontend changes:**
   - Add "Eliminate" button for tournament-style markets
   - Show eliminated outcomes with strikethrough/greyed styling
   - Display elimination round/date in market history

5. **Smart contract compatibility:**
   - No changes needed - each market is independent
   - Resolution to NO works the same as resolution to YES
   - Redemption of NO tokens returns 0 MUSD (losers get nothing)

**Alternative: "Eliminate One" vs "Eliminate Batch"**

For simpler UX, could offer both:
- `POST /linked-markets/:id/eliminate/:outcomeIndex` - Eliminate single outcome
- `POST /linked-markets/:id/eliminate` with body - Batch eliminate

**Edge Cases to Handle:**
- What if user tries to eliminate the last remaining active outcome?
- Should elimination trigger automatic price adjustments in remaining markets?
- How to handle partially-filled orders on eliminated outcomes?

---

## Known Challenges

### Coordinator Cancellation Fee Overhead

**Issue:** The `coordinatorCancel()` function in BuyOrder/SellOrder contracts enforces `require(tx.outputs.length == 1)`, meaning no change output is allowed. This causes ALL satoshis from both inputs (covenant + fee UTXO) to become miner fee, minus the 800 sats dust output.

**Example:**
```
Inputs:  Covenant UTXO (1,000 sats) + Fee UTXO (39,500 sats) = 40,500 sats
Output:  800 sats (dust for token return)
Miner fee: 39,700 sats (everything else burned!)
```

**Current Mitigation:** The coordinator now selects the **smallest sufficient** BCH UTXO instead of any arbitrary one, reducing waste from ~40,000 sats to ~2,000-3,000 sats per cancellation.

**Long-term Options:**
1. **Pre-split coordinator BCH** into small UTXOs (~2,500 sats each) for fee purposes
2. **Modify contracts** to allow 2 outputs (maker return + coordinator change) - requires recompile and redeploy

**Files involved:**
- `src/coordinator/server.ts` - Fee UTXO selection logic (lines 3931-3938)
- `contracts/BuyOrder.cash` - `coordinatorCancel()` function
- `contracts/SellOrder.cash` - `coordinatorCancel()` function

### Multi-UTXO Redemption (One Signature Per UTXO)

**Status: ✅ RESOLVED** (February 2026) — Implemented consolidate-then-redeem flow.

**Previous Issue:** When a user held winning tokens across multiple UTXOs (e.g., 4 purchases = 4 UTXOs), sequential per-UTXO redemptions would fail because the market wallet's MUSD change from one redemption wasn't visible for the next.

**How It Was Fixed:**
1. `POST /markets/:id/prepare-consolidation` — New endpoint merges N token UTXOs into 1 (user signs once)
2. `POST /markets/:id/prepare-redemption` — Now gathers multiple MUSD UTXOs from market wallet (was single-UTXO lookup)
3. Frontend detects multi-UTXO scenario and runs consolidation first, then redemption (2 signatures total)
4. Retry logic handles mempool propagation delay between consolidation and redemption TXs

**Two bugs were fixed:**
- **Token fragmentation**: Contract's `redeem()` only checks `tx.inputs[1]`, so multiple token UTXOs can't be in one TX → solved by consolidating tokens first
- **MUSD fragmentation**: Each fill creates a separate MUSD UTXO in market wallet; no single one large enough → solved by gathering multiple MUSD UTXOs as TX inputs

**Files involved:**
- `components/RedemptionPanel.tsx` — Consolidate-then-redeem flow with step-by-step UI
- `src/coordinator/routes/marketActions.ts` — `prepare-consolidation` endpoint + multi-MUSD-UTXO redemption

### Market Order Depth Race Condition

**Issue:** Market orders pre-compute fill depth at intent creation, then lock a covenant for the fillable amount only. If the orderbook changes between depth pre-computation and covenant confirmation (e.g., another user fills the resting sell orders), the market order may have a small unfilled remainder locked at the worst fill price.

**Behavior:** The remainder becomes a resting limit order at the worst fill price (a real market price, not an exploitable high price). This is acceptable since the worst fill price was already within the book's range when the user placed the order.

**Mitigation:** This is a narrow race window (typically <5 seconds between intent and confirm). The resting order can be cancelled by the user if desired.

**Files involved:**
- `src/orderbook/routes/orders.ts` — `POST /orders/intent` computes depth, `PUT /orders/intent/:id/confirm` triggers matching
- `src/db/index.ts` — `computeMarketOrderDepth()` scans opposite side of book
- `components/TradeForm.tsx` — Frontend shows depth-limited explanation to user

### Single Coordinator Wallet Scalability (Future)

**Issue:** The coordinator wallet currently holds ALL assets for ALL markets in a single hot wallet:
- Pre-minted tokens (1B YES + 1B NO per market)
- MUSD collateral collected from all trades
- State NFTs for each market
- BCH for transaction fees

At scale (100+ markets, millions in volume), this creates several challenges:

**1. UTXO Management Explosion**
```
Current (5 markets):     ~50 UTXOs
At scale (100 markets):  ~5,000+ UTXOs
High volume:             ~50,000+ UTXOs

UTXO selection time: O(n) → O(n²) for optimal selection
Transaction building becomes slow and memory-intensive
```

**2. Transaction Throughput Bottleneck**
- Sequential signing limits throughput (~10-50 tx/second max)
- Cross-book matches require coordinator to build AND sign transactions
- High-activity periods could cause order execution delays
- BCH block time (10 min avg) adds confirmation latency

**3. Hot Wallet Security Risk**
- Single private key controls ALL collateral across ALL markets
- High-value target: $10M+ in MUSD = significant attack incentive
- Key compromise = total loss (no recovery possible)
- No multisig protection in current architecture

**4. UTXO Contention / Race Conditions**
```
Thread A: Select UTXO #123 for Market A distribution
Thread B: Select UTXO #123 for Market B distribution (same UTXO!)
→ One transaction fails with "UTXO already spent"
```
- Concurrent operations may select same UTXOs
- Need UTXO locking/reservation mechanism
- Failed transactions require retry logic

**5. Centralization & Trust**
- Users must trust coordinator to:
  - Not steal funds (rug pull risk)
  - Properly distribute tokens (no "accidents")
  - Handle redemptions honestly
  - Not censor specific users/orders
- Regulatory risk: Single entity holding user funds

**6. Token Category Confusion**
- Each market has unique YES/NO token categories (64-char hex strings)
- Coordinator must track which tokens belong to which market
- Mix-up could send wrong tokens to users
- No on-chain enforcement of market-token mapping

**Potential Solutions:**

| Solution | Complexity | Security Benefit | Scalability Benefit |
|----------|------------|------------------|---------------------|
| Market-Specific Wallets | Medium | High (isolation) | High |
| HD Wallet (derived keys) | Low | Medium | Medium |
| Multi-Coordinator Nodes | High | Medium | Very High |
| Multisig Cold Storage | Medium | Very High | Low |
| Covenant-Based Escrow | High | Very High | Medium |
| UTXO Pre-splitting | Low | None | Medium |

**Recommended Phased Approach:**

**Phase 1 (Near-term):** UTXO Management
- Implement UTXO reservation/locking to prevent race conditions
- Pre-split BCH UTXOs during low activity for fee payments
- Add UTXO consolidation job for dust cleanup

**Phase 2 (Medium-term):** Market Isolation
- HD wallet structure: `m/44'/145'/0'/market_index'/0`
- Each market gets derived address for its tokens + collateral
- Single seed backup, isolated failure domains

**Phase 3 (Long-term):** Decentralization
- Multisig cold storage for majority of MUSD collateral
- Hot wallet holds only "working capital" (e.g., 10% of total)
- Consider covenant-based escrow for trustless collateral management
- Explore multi-coordinator architecture for horizontal scaling

**Files involved:**
- `scripts/common.ts` - Coordinator wallet initialization
- `src/coordinator/server.ts` - All token/MUSD operations
- `src/sdk/MarketFactory.ts` - Market creation and token distribution

### In-Memory Only Market State (Data Loss on Restart)

**Issue:** Several `StoredMarket` fields are only maintained in the in-memory `marketRegistry` and NOT persisted to MongoDB. On server restart, these fields are lost or reset to default values.

**Affected Fields:**

| Field | Purpose | Impact of Loss |
|-------|---------|----------------|
| `tokenAddress` | CashTokens-aware contract address | Low - derivable from `contractAddress` |
| `genesisTxid` | Token genesis transaction ID | Low - same as `yesCategoryTxid` |
| `totalSupply` | Total pre-minted supply (1B) | Low - constant value |
| `yesCirculating` | YES tokens distributed to users | **Medium** - lost distribution count |
| `noCirculating` | NO tokens distributed to users | **Medium** - lost distribution count |
| `musdCollateral` | MUSD collected from distributions | **Medium** - lost collateral tracking |
| `yesMintedSupply` | Legacy: total minted YES | Low - legacy field |
| `noMintedSupply` | Legacy: total minted NO | Low - legacy field |

**Example Scenario:**
```
1. Market created: totalSupply=1B, yesCirculating=0, noCirculating=0
2. User buys 1000 YES tokens → yesCirculating=1000
3. User buys 500 NO tokens → noCirculating=500
4. Server restarts
5. Market loaded from DB: yesCirculating=undefined, noCirculating=undefined
   → Lost tracking of 1500 distributed tokens!
```

**Current Behavior:**
- On restart, markets load from DB with `undefined` for these fields
- Distribution operations don't track cumulative totals
- No validation that coordinator has sufficient tokens to distribute

**Why This Isn't Critical (Yet):**
1. **Token balances are on-chain** - The blockchain is the source of truth for who holds what tokens
2. **Pre-minted supply is huge** - 1 billion tokens per type, unlikely to exhaust
3. **Collateral is on-chain** - MUSD balances tracked by CashToken protocol, not memory
4. **Market Manager architecture helps** - Per-market wallets isolate token pools

**When This Will Matter:**
- High-volume markets approaching token supply limits
- Audit/reporting requiring distribution history
- Coordinator balance validation before distributions
- Multi-coordinator setups needing synchronized state

**Potential Future Solutions:**

1. **Persist all fields to DB**
   - Update `createMarket`/`activateMarket` to store supply fields
   - Increment counters on each distribution
   - Medium complexity, good for audit trail

2. **Derive from blockchain**
   - Query coordinator wallet token balances on startup
   - Calculate circulating = totalSupply - currentBalance
   - Low complexity, always accurate, but slow startup

3. **Hybrid approach**
   - Persist to DB for fast loading
   - Periodic reconciliation against blockchain
   - Best accuracy with good performance

**Files involved:**
- `src/coordinator/types.ts` - `StoredMarket` interface (lines 54-64)
- `src/coordinator/state.ts` - `marketRegistry` in-memory Map
- `src/coordinator/server.ts` - Market loading from DB (lines 351-380)
- `src/db/index.ts` - `MarketDoc` interface (missing these fields)

### Maker/Taker Fee Race Condition (Pre-flight Check)

**Status: ✅ RESOLVED** (February 2026) — Implemented atomic lock+submit flow.

The intent-based flow (`POST /orders/intent` → lock → `PUT /orders/intent/:id/confirm`) reserves a slot on the orderbook before the user locks their covenant, guaranteeing the fee type. See "February 6, 2026" in Recent Changes for details.

**Previous Issue:** When locking a BuyOrder covenant, the fee type (maker 0.5% vs taker 1.5%) was checked via a pre-flight API call, but the on-chain covenant lock took 10-30s (wallet approval). During this window, another order could arrive changing the maker/taker status, causing the covenant to lock the wrong MUSD amount.

**How It Was Fixed:**
1. `POST /orders/intent` creates an order with `status: 'intent'` — visible to future fee checks but not matchable
2. Intent returns the guaranteed `feeType` and exact `requiredMusd` amount
3. User locks covenant with the exact MUSD amount from the intent
4. `PUT /orders/intent/:id/confirm` validates the covenant and transitions intent → open
5. Intents expire after 5 minutes with automatic cleanup

**Files involved:**
- `src/orderbook/routes/orders.ts` - `POST /orders/intent`, `PUT /orders/intent/:id/confirm`
- `src/db/index.ts` - `createIntent()`, `confirmIntent()`, `cleanExpiredIntents()`
- `components/TradeForm.tsx` - `handlePlaceActiveOrder()` (single-click flow)
- `src/services/frontendActiveOrderService.ts` - Fixed feeType propagation bug

---

## Recent Changes

### February 18, 2026: Sports API Integration & Create Market Modal Refactor

**Feature: Sports API Integration**

Added a new route module (`src/coordinator/routes/sportsApi.ts`) that connects to a separate `oracle_sports_db` MongoDB instance and exposes upcoming match data to the frontend. The oracle database is populated by a standalone data pipeline that syncs English Premier League fixtures from The Odds API.

**New Endpoint:**
- `GET /sports-api/matches` — Returns upcoming scheduled matches, sorted by commence time
  - Optional `?sportKey=soccer_epl` filter
  - Optional `?includeAll=true` to include completed matches

**Feature: Unified Create Market Modal**

Refactored the Playground's market creation UI from two separate quick-action buttons ("+ Binary" and "+ Multi") into a single "+ Create Market" button that opens a three-option modal.

**Step 1: Choose Type**
- Binary — Simple YES/NO question (unchanged)
- Multi-Outcome — Custom multiple outcomes (unchanged)
- From API — Browse real sports fixtures from the oracle database (new)

**Step 2 (From API): Match Browser**
- Fetches matches from `/sports-api/matches`
- Groups matches by date with time and league badge
- Clickable cards to select a match

**Step 3 (From API): Review & Confirm**
- Auto-populates a 3-way linked market: Home team / Draw / Away team
- Sets category to "Sports", subcategory to "Football", competition to the sport key
- Resolution date set to match kickoff + 3 hours
- Auto-generated resolution criteria referencing team names and data source
- All fields editable before confirming
- Calls existing `POST /linked-markets` to create the market (no new creation logic needed)

**Frontend API Client:**
- `getSportsMatches()` function and `SportsMatch` interface in `coordinatorApi.ts`

**Files Created:**
- `src/coordinator/routes/sportsApi.ts` — Oracle sports DB route with lazy connection
- `docs/claude/create-market-modal-refactor-plan.md` — Implementation plan

**Files Modified:**
- `src/coordinator/server.ts` — Import and mount `sportsApiRoutes` at `/sports-api`
- `src/services/coordinatorApi.ts` — `SportsMatch` interface, `getSportsMatches()` client
- `pages/Playground.tsx` — Unified "+ Create Market" button, 3-option Step 1, From API match browser (Step 2), review & confirm (Step 3), new state variables for sports flow

---

### February 17, 2026: Unified Market Cards, Metadata Editing & Fee Wallet

**Feature: Unified Frontpage Market Cards**

The Home page now uses the same market card components as the Playground (`PlaygroundMarketCard`, `PlaygroundGroupedMarketCard`). This ensures identical look and functionality across both views. Admin controls (resolve, edit) are conditionally rendered only on the Playground.

**Key Changes:**
- `pages/Home.tsx` rewritten to use Playground card components instead of the old `MarketCard`
- `PlaygroundMarketCard` and `PlaygroundGroupedMarketCard` updated with optional `onResolve`, `isResolving`, and `onEdit` props
- `useMarkets` hook now exposes raw `StoredMarket[]`, `Map<string, MarketPrice>`, and `Map<string, MarketVolume>` for data consumers
- Card clicks navigate to `/market/:id` (replaced in-page MarketDetail)

**Feature: Edit Off-Chain Market Metadata**

Added ability to edit off-chain market fields from the Playground via pencil icon on market cards.

**Editable Fields:**
| Field | Scope |
|-------|-------|
| question | Per-market |
| groupName | Group-level (propagates to siblings) |
| category | Group-level (propagates to siblings) |
| subcategory | Per-market |
| description | Per-market |
| resolutionDate | Per-market |
| resolutionCriteria | Per-market |

**Stack:**
- `src/db/index.ts` — New `updateMarketMetadata()` DB function
- `src/coordinator/routes/markets.ts` — New `PATCH /markets/:id` endpoint with field validation and sibling propagation
- `src/services/coordinatorApi.ts` — New `updateMarketMetadata()` frontend API client
- `components/EditMarketModal.tsx` — New modal component with category picker and date input
- `pages/Playground.tsx` — Wired `onEdit` handler and modal state

**Feature: Fee Wallet Display**

Replaced the "Commands" info card in the Playground with a "Fee Wallet" display showing the fee wallet's address and BCH balance.

- `src/coordinator/routes/health.ts` — New `GET /fee-wallet` endpoint
- `src/services/coordinatorApi.ts` — New `getFeeWalletInfo()` client function
- `pages/Playground.tsx` — Fee wallet status card with auto-refresh

**Fix: Linked Market Outcome Index Persistence**

Multi-outcome market cards were displaying outcomes in reversed order after server restart because `outcomeIndex` and `outcomeName` were not persisted to MongoDB.

- `src/coordinator/routes/linkedMarkets.ts` — Added `outcomeIndex` and `outcomeName` to `dbCreateMarket()` call
- `components/PlaygroundGroupedMarketCard.tsx` — Added `createdAt` ascending fallback sort for markets without `linkedOutcomeIndex`

**Files Created:**
- `components/EditMarketModal.tsx` — Market metadata editing modal

**Files Modified:**
- `components/PlaygroundGroupedMarketCard.tsx` — Optional resolve/edit props, outcome sort fix
- `components/PlaygroundMarketCard.tsx` — Optional resolve/edit props, pencil icon
- `pages/Home.tsx` — Rewritten to use Playground card components
- `pages/Playground.tsx` — Edit modal integration, fee wallet display
- `src/coordinator/routes/health.ts` — Fee wallet endpoint
- `src/coordinator/routes/markets.ts` — PATCH metadata endpoint
- `src/coordinator/routes/linkedMarkets.ts` — outcomeIndex DB persistence
- `src/db/index.ts` — `updateMarketMetadata()` function
- `src/services/coordinatorApi.ts` — `updateMarketMetadata()`, `getFeeWalletInfo()` clients
- `src/hooks/useMarkets.ts` — Expose storedMarkets, marketPrices, marketVolumes

---

### February 17, 2026: Trading Simulator & Automated Chipnet Test Runner

**Feature: Trading Simulator Infrastructure**

Built an automated trading simulator that runs real transactions on BCH chipnet. Programmatic trading agents with HD wallets place orders, cancel, and verify balances through the coordinator and orderbook APIs — no mocks, no frontend needed.

**8 Scenarios, 53 Assertions — All Passing:**

| Scenario | Agents | Assertions | What it Tests |
|----------|--------|------------|---------------|
| crossBookBasic | 2 | 8 | YES+NO cross-book minting, maker/taker fees |
| priceImprovement | 2 | 6 | Surplus distribution when prices sum > $1 |
| orderCancellation | 2 | 7 | Buy + sell covenant cancel, MUSD/token return |
| secondaryTrading | 3 | 6 | BUY vs SELL matching on same token type |
| fullLifecycle | 2 | 6 | Trade → resolve → verify resolution status |
| marketOrders | 4 | 4 | Multi-level depth sweeping with market orders |
| stressTest | 5 | 4 | 15 rounds of random actions, stability validation |
| multiOutcome | 3 | 12 | 3-outcome linked market creation + resolution |

**Feature: Chipnet Test Runner (`npm run test:chipnet`)**

Bash script that runs all 8 scenarios back-to-back, polls status, and generates a detailed timestamped markdown report in `test-reports/chipnet/`.

**5 Bugs Discovered and Fixed:**

1. **Market wallet BCH depletion** (`src/coordinator/routes/marketActions.ts`) — Cancel TX consumed market wallet BCH; pre-flight check blocked subsequent matching. Added `POST /markets/:id/fund-wallet` endpoint.
2. **Sell order token UTXO lookup** (`src/simulator/agent.ts`) — LE/BE byte-order mismatch in `buildAndBroadcastSellLock`. Convert with `binToHex(hexToBin(tokenCategory).reverse())`.
3. **Market order depth zero-value** (`src/db/index.ts`) — `maxTokens=0n` treated as "0 remaining" instead of "unlimited" in `computeMarketOrderDepth()`.
4. **Linked markets resolution** (`src/coordinator/routes/linkedMarkets.ts`) — `oracle.signSchnorr` doesn't exist; replaced with `signResolution()` helper.
5. **Stale order tracking** (`src/simulator/scenarios/orderCancellation.ts`) — Cross-book buy filled async but agent's `openOrders` not updated; fixed assertion to filter by side.

**Files Created:**
- `src/simulator/` — Engine, agents, logger, types, 8 scenario files
- `scripts/run-chipnet-tests.sh` — Automated test runner
- `test-reports/chipnet/` — Report output directory
- `docs/claude/simulator-chipnet-testing-report.md` — Detailed testing report

**Files Modified:**
- `src/coordinator/routes/marketActions.ts` — `POST /:id/fund-wallet` endpoint
- `src/coordinator/routes/linkedMarkets.ts` — Fixed resolution with `signResolution()`
- `src/coordinator/server.ts` — Simulator route mounting
- `src/db/index.ts` — Fixed `computeMarketOrderDepth()` zero-value handling
- `package.json` — Added `test:chipnet` script
- `.gitignore` — Exclude test report markdown files

---

### February 15, 2026: Depth Warning Dialog, PKH Fallback Warning & Docker Env Fix

**Fix: Depth-Limited Market Order Warning Dialog**

Market orders that exceed available liquidity now show a `window.confirm()` dialog before locking the covenant, informing the user of the reduced fill amount:
> "Insufficient liquidity: Only 4 of 16.7 shares available. You'll spend ~2.44 MUSD instead of 10 MUSD. Continue with partial fill?"

Also added a zero-depth error when no orders exist on the opposite side of the book.

**Fix: Market-Specific PKH Fallback Warning**

Added `console.warn` in TradeForm when `market.walletPublicKeyHash` is not set, making it visible when the global coordinator fallback is used instead of a per-market wallet.

**Fix: Docker Compose Missing Environment Variables (Critical)**

`docker-compose.yml` was not passing `USE_MARKET_MANAGERS` and `COORDINATOR_MASTER_SEED` to the coordinator container. Even with correct `.env` values, the coordinator never saw them and always used the legacy global wallet. Added both env vars to the coordinator service's `environment` block.

**Files Changed:**
- `components/TradeForm.tsx` — Depth warning dialog, zero-depth error, PKH fallback warning
- `docker-compose.yml` — Added `USE_MARKET_MANAGERS` and `COORDINATOR_MASTER_SEED` to coordinator service
- `docs/claude/depth-warning-and-pkh-fix.md` — Analysis report for Feb 15 secondary fill test

---

### February 15, 2026: Secondary Market Matching & Market Order Bug Fixes

**Feature: Secondary Market Matching (BUY vs SELL on Same Token)**

Implemented coordinator-mediated secondary fills between BUY and SELL orders on the same outcome token. Previously, only cross-book matching (YES BUY + NO BUY) was supported. Now when a user places a BUY order and a resting SELL order exists on the same token at a compatible price, they are matched via a two-transaction fill:

```
Secondary Fill Flow (BUY 10 YES @ $0.60 vs SELL 10 YES @ $0.55):

  TX1: Coordinator fills SellOrder covenant
  ├── Input 0: SellOrder (10 YES tokens locked)
  ├── Input 1: Coordinator MUSD (5.5 MUSD)
  ├── Output 0: MUSD to seller ($5.5 - fees)
  └── Output 1: YES tokens to coordinator (intermediate)

  TX2: Coordinator fills BuyOrder covenant
  ├── Input 0: BuyOrder (6.03 MUSD locked)
  ├── Input 1: Coordinator YES tokens (from TX1)
  ├── Output 0: YES tokens to buyer
  └── Output 1: MUSD to coordinator ($6.0 - fees)

  Net: Coordinator is net-zero (tokens and MUSD flow through)
```

**Feature: Market Order Depth Pre-computation**

Market orders now pre-compute fillable depth at intent creation. The intent endpoint scans the opposite side of the book, determines how many tokens can be filled at what prices, and only locks the fillable amount at the worst fill price. This prevents users from locking more MUSD than necessary.

For market BUY orders, a `musdBudget` field limits spending. The depth computation respects both token limits and MUSD budget, breaking early when either is exhausted.

**Bug Fix: Market BUY Amount Conversion (Critical)**

The UI label says "Amount (MUSD)" for market BUY orders, but the code was treating the input as a token count. Entering "6" (meaning 6 MUSD) would send 600,000 raw tokens (6 tokens) instead of converting to the correct token count based on price (6 MUSD / $0.60 = 10 tokens).

**Bug Fix: Depth Computation Buy Branch (Moderate)**

`computeMarketOrderDepth()` had two issues in the buy branch:
1. Break condition only checked `remainingMusd`, ignoring `remainingTokens`
2. `remainingTokens` was never decremented in the buy branch

Both limits are now checked and decremented correctly.

**Bug Fix: Frontend Always Uses Covenant Path**

Changed `requiresCovenant` from conditional (`orderType === 'limit'`) to `true` for all orders. Market orders were falling through to the legacy direct-submit path that doesn't support covenant locking or matching.

**Files Changed:**
- `src/db/index.ts` — `findSecondaryMatches()`, `computeMarketOrderDepth()` dual-limit fix
- `src/coordinator/routes/marketActions.ts` — `POST /markets/:id/secondary-fill` endpoint
- `src/orderbook/helpers/distribution.ts` — `executeSecondaryFillFromDb()` helper
- `src/orderbook/routes/orders.ts` — `runSecondaryMatching()`, market order depth in intent, `musdBudget` support
- `src/services/orderBookApi.ts` — `musdBudget` field in `CreateIntentRequest`
- `components/TradeForm.tsx` — `requiresCovenant=true`, MUSD→token conversion fix, `musdBudget` in intent

---

### February 14, 2026: Orphaned Covenant Recovery, Explorer Migration & Outcome Sorting

**Feature: DB-Based Orphaned Covenant Recovery**

Replaced the unreliable on-chain brute-force scanner (200+ Electrum calls, WebSocket drops) with a fast DB-based recovery system. The intent flow guarantees a database record exists before any covenant is locked on-chain, so we can reconstruct the exact covenant address from intent params instead of scanning the entire chain.

**Two-Tier Recovery Architecture:**
```
Tier 1: localStorage (fast, same device)
  - TradeForm saves covenant data immediately after lock TX broadcast
  - Available on Portfolio "Locked Funds" tab without network calls
  - Cleared on successful order submission

Tier 2: DB-based expired intents (cross-device)
  - Expired intents preserved (status='expired') instead of deleted
  - Reconstructs covenant address from intent params + market data
  - ~3 Electrum calls vs 200+ (no WebSocket issues)
  - Works on any device — data is server-side in MongoDB
```

**Key Changes:**
- `cleanExpiredIntents()` now uses `updateMany` (set status='expired') instead of `deleteMany`
- New `getExpiredIntents(maker)` API client fetches expired intents for recovery
- `onChainCovenantScanner.ts` replaced with `checkExpiredIntentsForOrphans()` — reconstructs covenant from intent params
- Portfolio "Locked Funds" tab with cancel buttons, scan button, progress display
- `cancelOrphanedCovenant()` in useCovenantLocking recovers public key from blockchain

**Improvement: Linked Markets Outcome Sorting**

Multi-outcome market cards now sort outcomes intelligently:
- ≤3 outcomes (sports matches): preserve creation order via `sortOrder` from `linkedOutcomeIndex`
- >3 outcomes (tournaments): sort by probability descending so leading candidates appear first

**Maintenance: Block Explorer URL Migration**

Updated all explorer links from `chipnet.imaginary.cash` to `chipnet.chaingraph.cash` across 23 files (SDK, coordinator, components, scripts, docs).

**Files Changed:**
- `src/db/index.ts` — `cleanExpiredIntents()` preserves expired intents, 'expired' status type
- `src/orderbook/routes/orders.ts` — History endpoint supports `status=expired` filter
- `src/services/orderBookApi.ts` — `ExpiredIntent` interface, `getExpiredIntents()` client
- `src/services/onChainCovenantScanner.ts` (NEW) — DB-based orphan recovery scanner
- `src/services/pendingCovenantStore.ts` (NEW) — localStorage safety net for locked covenants
- `src/wallet/useCovenantLocking.ts` — `cancelOrphanedCovenant()`, public key recovery
- `pages/Portfolio.tsx` — "Locked Funds" tab with recovery UI
- `components/TradeForm.tsx` — localStorage save/clear, orphan warning banner
- `components/MarketCard.tsx` — Outcome sorting logic for linked markets
- `src/services/coordinatorApi.ts` — `sortOrder` field from `linkedOutcomeIndex`
- 23 files — Explorer URL migration (`chipnet.imaginary.cash` → `chipnet.chaingraph.cash`)

---

### February 9, 2026: Multi-Outcome Cancel & WalletConnect Covenant Signing Fix

**Fix: Multi-Outcome Order Cancel (Critical)**

Cancelling orders placed on linked market submarkets was failing because the cancel logic used the current page's token category and coordinator PKH instead of the order's originating market. For example, viewing "Trump wins?" and cancelling an order placed on "Biden wins?" would reconstruct the wrong covenant address.

**Root Cause:** `cancelOrderUserSigned()` and `cancelOrderFromApi()` used global coordinator config and the current page's `yesTokenCategory`/`noTokenCategory`, but each linked submarket has its own token categories and HD wallet (with unique `walletPublicKeyHash`).

**Fix:**
1. `MarketTabs` and `StrandedOrdersPanel` now look up `orderMarket = allMarkets.find(m => m.id === order.marketId)` and pass the order's market-specific `walletPublicKeyHash` and `tokenCategory`
2. `cancelOrderUserSigned()` and `cancelOrderFromApi()` accept optional `marketCoordinatorPkh` parameter
3. Coordinator `POST /cancel` endpoint accepts `marketId`, looks up `getMarketWallet(marketId)` for correct signing key

**Fix: WalletConnect Covenant Signing (Critical)**

User-signed covenant cancel was failing because the WalletConnect transaction was incorrectly structured for Cashonize's signing pipeline.

**Previous Approach (broken):** Empty `unlockingBytecode`, redeemScript as `lockingBytecode`, then post-process signed TX with `rebuildTxWithFunctionSelector()` to inject function selector.

**New Approach (correct):** Provide Cashonize with everything it needs:
- `lockingBytecode`: P2SH32 hash (35 bytes) — the actual on-chain script
- `unlockingBytecode`: Complete template with `0x41`+65-zero sig placeholder, `0x21`+33-zero pubkey placeholder, `OP_2` function selector, and `OP_PUSHDATA2` redeemScript push
- `contract` field: `{ artifact: { contractName: 'BuyOrder' }, redeemScript, abiFunction: { name: 'cancel', inputs: [...] } }`
- `valueSatoshis` and `token.amount` as BigInt (Cashonize expects `<bigint: Nn>` format)

Cashonize's `wcSigning.ts` detects the `contract.artifact.contractName`, scans `unlockingBytecode` for sig/pubkey placeholders, replaces them with actual values, and uses `contract.redeemScript` as `coveredBytecode` for sighash computation.

**Fix: Public Key Recovery from Blockchain (Moderate)**

After page refresh, WalletConnect session restores addresses but loses the cached public key. Previously required wallet reconnect. Now extracts the compressed public key from on-chain transaction inputs:

1. Fetches the order's `lockTxid` raw transaction
2. Decodes and scans P2PKH inputs for `<push 0x21> <33-byte compressed pubkey>`
3. Verifies `hash160(pubkey) === expectedPKH` from the user's address
4. Falls back to searching last 10 TXs in address history (handles partial fills where `lockTxid` points to a coordinator TX)

**Fix: CashScript RedeemScript Corruption (Critical)**

`Uint8Array.from(contract.redeemScript)` was silently producing corrupted bytecode. CashScript's `contract.redeemScript` is a Script ops array (opcodes + Uint8Array data pushes), NOT raw bytecode. `Uint8Array.from()` converts Uint8Array data push objects to `0`, destroying the contract bytecode. Fixed to use `hexToBin(contract.bytecode)` which returns actual raw bytecode.

**Fix: Linked Market Genesis UTXO Selection (Minor)**

During linked market creation, the funding UTXO filter excluded UTXOs by txid alone (`u.txid !== yesPreGenesisTxid`). This incorrectly excluded change outputs from pre-genesis TXs. Fixed to filter by txid+vout pair (`!(u.txid === yesPreGenesisTxid && u.vout === 0)`).

**Files Changed:**
- `components/MarketDetail.tsx` — Pass `relatedMarkets` to StrandedOrdersPanel
- `components/MarketTabs.tsx` — Multi-outcome cancel with order market lookup
- `components/StrandedOrdersPanel.tsx` — Multi-outcome cancel, error banner, `relatedMarkets` prop
- `src/services/frontendActiveOrderService.ts` — Proper Cashonize WC transaction structure, redeemScript fix
- `src/wallet/useCovenantLocking.ts` — Public key recovery, market-specific PKH, removed `rebuildTxWithFunctionSelector`
- `src/coordinator/routes/orders.ts` — MarketManager wallet lookup for cancel
- `src/coordinator/routes/linkedMarkets.ts` — UTXO filter by txid+vout
- `src/services/coordinatorApi.ts` — Added `marketId` to cancel request
- `tsconfig.json` — Added incremental builds, proper include/exclude
- `package.json` — Added `@types/react`

---

### February 6, 2026: Batch Redemption (Consolidate + Redeem)

**Fix: Multi-UTXO Redemption Failure (Critical)**

When a user held winning tokens across multiple UTXOs (e.g., 4 separate purchases), the per-UTXO sequential redemption failed on the second call because the Electrum provider hadn't indexed the MUSD change from the first redemption. Two separate issues were identified and fixed:

**1. Token Consolidation** — New `POST /markets/:id/prepare-consolidation` endpoint
- Merges N winning token UTXOs into 1 via a pure P2PKH transaction
- User signs all token inputs via WalletConnect; coordinator provides BCH for miner fee
- No covenant involvement — just a standard token merge
- Output: single consolidated UTXO at user's token address

**2. Multi-MUSD-UTXO Redemption** — Fixed `prepare-redemption` endpoint
- Each cross-book minting fill creates a separate MUSD UTXO in the market wallet
- Old code used `.find()` for a single UTXO large enough — failed when MUSD was fragmented
- New code collects all MUSD UTXOs, sorts largest-first, accumulates until payout is covered
- Adds multiple MUSD inputs to the redemption TX (contract allows unrestricted inputs beyond position 1)

**Frontend Flow:**
```
User clicks "Redeem" with 4 winning token UTXOs:
  │
  ├─ Step 1: Consolidate (1 signature)
  │   └─ 4 token UTXOs → 1 merged UTXO
  │
  ├─ Wait 3s for mempool propagation
  │
  └─ Step 2: Redeem (1 signature)
      └─ Gathers 8 MUSD UTXOs from market wallet → pays out to user
```
- If only 1 UTXO: skips consolidation, direct redemption (1 signature)
- Retry logic (3 attempts, 3s apart) for mempool propagation of consolidated UTXO

**Chipnet Verification:**
- Market with 25 shares across 4 fills (4 token UTXOs, 8 MUSD UTXOs after first partial redemption)
- Consolidation TX merged 3 remaining token UTXOs into 1
- Redemption TX gathered all 8 MUSD UTXOs (totaling 20 MUSD) for payout
- 2 wallet signatures total, both broadcast successfully

**Files Changed:**
- `src/coordinator/routes/marketActions.ts` — New `prepare-consolidation` endpoint (~120 lines), multi-MUSD-UTXO gathering in `prepare-redemption`
- `components/RedemptionPanel.tsx` — Consolidate-then-redeem flow with step-by-step UI progress

---

### February 6, 2026: Multi-Fill Improvements (Price Priority, Auto-Refill, Dust Sweep)

**Improvement: Price-Time Priority Matching**

Cross-book matching now uses industry-standard **price-time priority** instead of liquidity-priority (largest fill first). The taker sweeps from best available price to worst, maximizing price improvement on early fills.

```
Before: $0.60 → $0.55 → $0.65 (largest amount first)
After:  $0.65 → $0.60 → $0.55 (best price first)
```

Sort changed from `matchAmount descending` to `price surplus descending + FIFO tiebreaker`. Higher surplus = maker posted a more aggressive price = taker gets better effective price. Among equal surplus, the earlier maker matches first (rewards early liquidity).

**Fix: BCH Auto-Refill for Market Wallets (Critical)**

Market wallets have limited BCH (~15,000 sats after market creation). Each fill TX consumes ~5,000-6,000 sats. After 6+ fills, wallets would silently fail. Now:
- Auto-refill (50,000 sats) from global coordinator when BCH drops below 10,000 sats
- Pre-flight check uses market-specific wallet (was checking global coordinator)
- Pre-flight only requires 1 fee UTXO (fills are sequential with BCH change reuse)
- Exported `fundMarketWallet()` for reuse across routes

**Fix: Dust MUSD Sweep to Buyer (Moderate)**

After price-improved fills, small MUSD "dust" remains in covenants (too little for even 1 more share). The `sweepDustCovenant()` helper detects unfillable dust and returns it to the buyer via the contract's `coordinatorCancel()` function:
- Uses unconfirmed TX chaining (spends continuation covenant immediately after fill)
- Contract enforces funds go to `makerPkh` (buyer) — coordinator can't redirect
- Uses global coordinator BCH for sweep fee (not market wallet)
- Falls back to standard partial fill notification if sweep fails

**Chipnet Verification (4 distributions, 8 on-chain TXs):**

| Distribution | YES | NO Effective | Surplus | Shares |
|-------------|-----|-------------|---------|--------|
| 1st | $0.65 (maker) | $0.35 (taker) | $0.10 | 5 |
| 2nd | $0.60 (maker) | $0.40 (taker) | $0.05 | 10 |
| 3rd | $0.55 (maker) | $0.45 (taker) | $0.00 | 5 |
| 4th | $0.55 (taker) | $0.45 (maker) | $0.00 | 5 |

- Total: 25 shares, $25 MUSD collateral, $0.2325 fees collected
- BCH auto-refill triggered on 4th distribution (market wallet at 8,000 sats)
- Dust sweep triggered on 4th distribution (37,500 MUSD returned to buyer)
- All on-chain values verified — zero discrepancies

**Files Changed:**
- `src/db/index.ts` — Price-time priority sort in `findCrossBookMatches()`
- `src/coordinator/routes/marketActions.ts` — Auto-refill, fee-utxos endpoint, `sweepDustCovenant()` helper, dust detection at both YES/NO fill sites
- `src/coordinator/routes/markets.ts` — Exported `fundMarketWallet()`
- `src/orderbook/routes/orders.ts` — Pass marketId to pre-flight check, simplified threshold

---

### February 6, 2026: Atomic Lock+Submit & Maker/Taker Fees

**Major: Atomic Lock+Submit Order Flow**

Replaced the race-prone two-step order flow (Lock → Submit) with an intent-based atomic flow that eliminates the maker/taker fee race condition and consolidates to a single user click.

**New Flow (3 Steps, 1 Click):**
1. `POST /orders/intent` — Reserve slot, determine feeType, calculate requiredMusd
2. `lockBuyOrder({ feeType })` — User approves in wallet with exact MUSD amount
3. `PUT /orders/intent/:id/confirm` — Validate covenant, transition intent → open, match

```
User clicks "Place Order"
  │
  ├─ 1. POST /orders/intent         (instant, no wallet)
  │    → Returns intentId, feeType, requiredMusd
  │    → Intent is VISIBLE to future fee checks (prevents race)
  │    → Intent is NOT matchable (can't be filled yet)
  │
  ├─ 2. lockBuyOrder(requiredMusd)   (wallet approval, on-chain TX)
  │    → User approves TX in wallet
  │    → Covenant locks exact MUSD from step 1
  │
  └─ 3. PUT /orders/intent/:id/confirm   (instant)
       → Validates covenant UTXO on-chain
       → Transitions intent → open
       → Triggers cross-book matching
       → Returns matches
```

**Key Changes:**
- New order status: `'intent'` (visible to fee checks, not matchable)
- Intent TTL: 5 minutes with automatic cleanup every 60s
- Server-side MUSD calculation eliminates frontend/backend discrepancies
- `checkForCrossBookMatch()` now considers active intents via `$or` query
- Extracted `runCrossBookMatching()` reusable function from POST /orders

**Bug Fix: feeType Propagation**

`buildLockBuyOrderTransaction()` was ignoring the `feeType` parameter and always defaulting to taker (1.5%). Fixed to pass `feeType` through to `calculateMusdForBuyOrder()`.

**Chipnet Verification:**
- YES BUY 10 @ $0.55 (maker): Locked 5,527,500 MUSD, fee 27,500 (0.5%)
- NO BUY 10 @ $0.45 (taker): Locked 4,567,500 MUSD, fee 67,500 (1.5%)
- Total collateral: 10 MUSD, total fees: 95,000 MUSD ($0.095)

**Files Changed:**
- `src/db/index.ts` — Intent CRUD, modified checkForCrossBookMatch
- `src/orderbook/routes/orders.ts` — POST /orders/intent, PUT /orders/intent/:id/confirm
- `src/orderbook/server.ts` — Intent TTL cleanup interval
- `src/services/frontendActiveOrderService.ts` — feeType propagation fix
- `src/wallet/useCovenantLocking.ts` — Pass feeType to build function
- `src/services/orderBookApi.ts` — createOrderIntent(), confirmOrderIntent()
- `components/TradeForm.tsx` — Single-action handlePlaceActiveOrder

---

### January 21, 2026: Market Manager Architecture & Fresh Market Prices

**Major: Market Manager Architecture Implementation**

The coordinator has been refactored from a single global wallet to a **per-market wallet** architecture using HD (Hierarchical Deterministic) key derivation. Each market (binary or linked submarket) now has its own isolated wallet.

**Key Changes:**

1. **HD Wallet Derivation** (`src/coordinator/walletDerivation.ts`)
   - Derive per-market wallets from master seed using BIP-44 paths
   - Binary markets: `m/44'/145'/0'/0/{index}`
   - Linked submarkets: `m/44'/145'/1'/0/{index}`
   - Atomic derivation index allocation via MongoDB counter collection

2. **Per-Market Token Isolation**
   - Each market's tokens held in its own wallet
   - No UTXO contention between markets
   - Market-specific `walletPublicKeyHash` for covenant validation

3. **Auto-Funding New Market Wallets**
   - Coordinator automatically sends BCH from its main wallet to new market wallets
   - Ensures each market wallet has funds for transaction fees

4. **Frontend Integration**
   - `TradeForm.tsx` passes `market.walletPublicKeyHash` to covenants
   - Ensures BuyOrder/SellOrder covenants use correct coordinator PKH parameter

**Bug Fix: Fresh Market Price Display**

Markets without trades now correctly display "—" instead of "50%/50%".

**Root Cause:**
- `dbActivateMarket` was called with hardcoded `0.5, 0.5` prices for new markets
- `useMarkets.ts` was falling back to `0.5` when API returned null prices

**Fix:**
- Made `yesPrice`/`noPrice` parameters optional with null defaults in `activateMarket`
- Removed `?? 0.5` fallbacks in `useMarkets.ts` and `coordinatorApi.ts`
- Fresh markets now show "—" until first trade sets actual prices

**Files Changed:**
- `src/coordinator/walletDerivation.ts` - NEW: HD derivation utilities
- `src/coordinator/state.ts` - Updated: MarketManager registry
- `src/coordinator/types.ts` - Updated: Added wallet derivation fields
- `src/coordinator/routes/markets.ts` - Updated: Use MarketManager, pass status to DB
- `src/coordinator/routes/marketActions.ts` - Updated: Use per-market wallets
- `src/coordinator/routes/linkedMarkets.ts` - Updated: Use per-submarket wallets
- `src/coordinator/server.ts` - Updated: Load wallet derivation fields on startup
- `src/db/index.ts` - Updated: Accept null prices, status parameter
- `src/hooks/useMarkets.ts` - Updated: Preserve null prices
- `src/services/coordinatorApi.ts` - Updated: Accept null prices in transform
- `types.ts` - Updated: walletPublicKeyHash field
- `.env.example` - Updated: COORDINATOR_MASTER_SEED documentation

**Documentation Updated:**
- `docs/market-manager-refactor-plan.md` - Added Implementation Status section
- `CURRENT_STATE.md` - Added Market Manager Architecture section

---

### January 7-8, 2026: Multi-Outcome Redemption & UI Polish

**Feature: Multi-Outcome Redemption Panel**

The RedemptionPanel now supports multi-outcome (linked) markets with outcome selector tabs, allowing users to redeem tokens from any submarket in a group.

**Implementation:**
- Added `relatedMarkets` prop to pass sibling markets
- Added `selectedMarketId` state for outcome switching
- Market selector tabs match TradeForm styling (full-width grid with indicator bars)
- Winner marked with trophy icon, losers shown with "Lost" status
- Holdings auto-refresh when switching between outcomes

**UI:**
```
┌────────────────────────────────────┐
│        🏆 Draw Won                 │
│       Market Resolved              │
├────────────────────────────────────┤
│  [Fulham] [Draw 🏆] [Chelsea]      │  ← Outcome tabs
├────────────────────────────────────┤
│  Your Position: 5 YES tokens       │
│  [Redeem button]                   │
└────────────────────────────────────┘
```

**Feature: Electrum Provider Reliability**

Fixed WebSocket connection failures when fetching token holdings in RedemptionPanel.

**Changes:**
- Use `getElectrumProvider()` singleton instead of creating new provider each time
- Added retry logic with exponential backoff (1s, 2s, 4s delays)
- Graceful error handling after 3 failed attempts

**Feature: Resolved Market Status Badge**

The market detail page now shows the resolution status inline with the market title.

**Display:**
- Trophy icon with winning outcome label (e.g., "🏆 Draw Wins")
- For binary markets: Shows "YES" or "NO"
- For multi-outcome markets: Shows winning outcome label
- Styled with emerald accent and rounded-lg shape

**Fix: Dropdown Portal Stacking Context**

Fixed interaction bug where clicking inside dropdowns would close them.

**Root Cause:** Backdrop was portaled to document.body, but dropdown content remained inside nav's stacking context (created by `backdrop-filter`).

**Fix:** Portal BOTH backdrop AND dropdown content to document.body with calculated positioning.

**Fix: YES/NO Wins Badge Sizing**

Made "YES wins" and "NO wins" badges in market cards consistent width (80px) so text doesn't wrap to multiple lines.

**Fix: Dynamic Footer Year**

Changed footer from hardcoded "2025" to `{new Date().getFullYear()}` for automatic year updates.

**Files Changed:**
- `components/RedemptionPanel.tsx` - Multi-outcome support, Electrum retry logic
- `components/MarketDetail.tsx` - Pass relatedMarkets to RedemptionPanel, resolved status badge
- `components/Navbar.tsx` - Portal both backdrop and dropdown content
- `components/PortfolioDropdown.tsx` - Portal both backdrop and dropdown content
- `components/PlaygroundGroupedMarketCard.tsx` - Badge sizing (w-[80px])
- `components/MarketCard.tsx` - Badge sizing (w-[80px])
- `App.tsx` - Dynamic footer year

---

### January 6, 2026: Continuous Price Charts & Per-Submarket Tabs

**Feature: Continuous Price Chart Lines**

The price chart for live markets now displays **continuous lines** instead of disconnected dots. Previously, charts only showed data points for time buckets where trades actually occurred, leaving gaps between sparse trades.

**Backend Changes (`src/db/index.ts`):**
- `getMarketPriceHistory()` now generates ALL time buckets from first trade to current time
- Forward-fills prices for buckets without trades (uses last known price)
- Ensures continuous line rendering in the chart

**Frontend Changes (`components/MarketDetail.tsx`):**
- Each submarket line starts at its **actual first trade price** (not arbitrary 50%)
- Lines only render from the first trade timestamp onwards
- No line drawn before a market becomes active

**Example:**
```
                    X                    X+1
"Fulham"    o------------------------------------  (starts at first trade)
"Draw"                                 o---------  (starts at its first trade)
```

**Feature: Per-Submarket Breakdown in Volume and Top Holders Tabs**

For multi-outcome markets, the Volume and Top Holders tabs now show data broken down by submarket.

**Changes:**
- Volume tab shows total volume plus per-submarket breakdown
- Top Holders tab shows holders grouped by which outcome they hold
- Filtering enabled to view specific submarket data

**Files Changed:**
- `src/db/index.ts` - Continuous time bucket generation
- `components/MarketDetail.tsx` - Chart data building with first-trade detection
- `components/MarketTabs.tsx` - Per-submarket breakdown in tabs

---

### January 5, 2026: Cross-Book Matching Fix for Linked Markets

**Major: Fixed Covenant UTXO Not Found Error on Multi-Outcome Markets**

Cross-book matching (YES BUY + NO BUY) now works correctly for linked (multi-outcome) markets.

**Root Cause:**
When a user selected a submarket in a linked group (e.g., "Leicester" from "Tottenham vs Leicester vs Draw"), the frontend was still passing the **parent market's** token categories to the TradeForm instead of the selected submarket's categories. This caused the BuyOrder covenant to be created with the wrong token category, resulting in a different covenant address. When the coordinator tried to fill the covenant, it couldn't find the UTXO.

**The Fix:**

1. **Market Type Enhancement** (`types.ts`)
   - Added `yesCategoryTxid` and `noCategoryTxid` fields to Market type
   - These store the big-endian txid format token categories per submarket

2. **MarketDetailPage Transform** (`pages/MarketDetailPage.tsx`)
   - `storedMarketToMarket()` now populates `yesCategoryTxid` and `noCategoryTxid`

3. **Submarket Category Passing** (`components/MarketDetail.tsx`)
   - TradeForm now receives `selectedSubmarket.yesCategoryTxid || yesTokenCategory`
   - Ensures the correct submarket's categories are used when creating covenants

4. **Covenant Token Category Storage** (Full stack update)
   - Added `covenantTokenCategory` field to:
     - `BookOrder` type (`src/orderbook/types.ts`)
     - `OrderDoc` interface (`src/db/index.ts`)
     - Order submission route (`src/orderbook/routes/orders.ts`)
     - Distribution helper (`src/orderbook/helpers/distribution.ts`)
   - TradeForm passes `covenantTokenCategory` when submitting orders

5. **Coordinator Covenant Reconstruction** (`src/coordinator/routes/marketActions.ts`)
   - Uses passed `tokenCategory` for covenant reconstruction (instead of parent market's category)
   - Uses stored `covenantAddress` for UTXO lookup (instead of reconstructing)

**Data Flow:**
```
User selects "Leicester" in TradeForm dropdown
    │
    └── TradeForm receives Leicester's yesCategoryTxid
            │
            └── BuyOrder covenant created with correct category
                    │
                    └── Order submitted with covenantTokenCategory
                            │
                            └── Coordinator uses stored category for fill
                                    │
                                    └── UTXO found → Tokens distributed ✓
```

**Files Changed:**
- `types.ts` - Added yesCategoryTxid, noCategoryTxid to Market
- `pages/MarketDetailPage.tsx` - Populate category fields in transform
- `components/MarketDetail.tsx` - Use selected submarket's categories
- `components/TradeForm.tsx` - Pass covenantTokenCategory on submit
- `src/orderbook/types.ts` - Added covenantTokenCategory to BookOrder
- `src/db/index.ts` - Store covenantTokenCategory in OrderDoc
- `src/orderbook/routes/orders.ts` - Pass covenantTokenCategory to DB
- `src/orderbook/helpers/distribution.ts` - Include tokenCategory in covenant data
- `src/coordinator/routes/marketActions.ts` - Use passed tokenCategory for reconstruction

---

### January 4, 2026: Multi-Outcome Market Detail View & Grouped Cards

**Feature: Multi-Outcome Market Detail View**

When viewing a linked market (part of a group like "Tottenham vs. Sunderland"), the detail page now shows all outcomes together with seamless switching.

**Components:**
- **PriceChart**: Shows all outcomes on one multi-line chart with distinct colors
- **TradeForm**: Allows switching between outcomes without navigating away
- **OrderBook**: Updates per selected outcome
- **MarketTabs**: Aggregates data across all submarkets

**Implementation:**
- `MarketDetailPage.tsx` fetches sibling markets when viewing linked market
- `MarketDetail.tsx` manages `selectedSubmarketId` state for outcome switching
- `src/utils/outcomeColors.ts` provides consistent color assignment (special handling for "Draw")
- Price history fetched for all markets in group and merged by timestamp

**Feature: Grouped Market Cards (Playground)**

Linked markets now display as a single card in Playground instead of individual cards.

**Components:**
- `PlaygroundGroupedMarketCard.tsx`: Displays all outcomes in compact list
- Shows category/subcategory with Tag icon
- "Resolve All" functionality to settle entire group at once
- Winner banner when all outcomes resolved

**Data Flow:**
```
MarketDetailPage (URL: /market/:id)
    │
    ├── getMarket(id) → StoredMarket
    │
    ├── if isPartOfGroup && groupId:
    │       listMarkets() → filter by groupId → siblings
    │
    └── storedMarketToMarket() → Market + relatedMarkets[]
            │
            └── MarketDetail
                  ├── PriceChart (all outcomes, multi-line)
                  ├── MarketTabs (aggregated, with filter)
                  ├── TradeForm (selected submarket)
                  └── OrderBook (selected submarket)
```

**Bug Fix:** Fixed null pointer error in TradeForm when `probYes`/`probNo` are null (markets without trades). Added `?? 0.5` fallback.

**Files Changed:**
- `src/utils/outcomeColors.ts` (NEW) - Color assignment utility
- `components/PlaygroundGroupedMarketCard.tsx` (NEW) - Grouped market card
- `pages/MarketDetailPage.tsx` - Sibling market fetching
- `components/MarketDetail.tsx` - Multi-outcome chart, selectedSubmarketId state
- `components/TradeForm.tsx` - Null pointer fix
- `pages/Playground.tsx` - Grouping logic for market display
- `src/services/coordinatorApi.ts` - Added linkedOutcomeIndex to StoredMarket

---

### January 3, 2026: Mobile Navigation Menu

**Feature: Slide-out Mobile Navigation Drawer**

Implemented a fully functional mobile navigation menu that slides out from the right when the hamburger icon is tapped.

**Features:**
- Slide-out drawer with smooth animation (`animate-in slide-in-from-right`)
- Backdrop overlay with blur effect
- Navigation links: Markets, Playground, Portfolio (when connected)
- Wallet section with address display, copy, and disconnect
- Get MUSD button (when connected)
- Connect Wallet button (when not connected)

**Auto-close Behavior:**
- Closes on backdrop tap
- Closes on X button tap
- Closes when navigating to a new page
- Closes when wallet successfully connects

**Desktop Elements Hidden on Mobile:**
- Portfolio dropdown
- Get MUSD button
- Wallet address dropdown
- Connect button

All wallet/navigation functionality moved into the mobile drawer for clean mobile UX.

**Files Changed:**
- `components/Navbar.tsx` - Mobile menu implementation

---

### January 2, 2026: Portfolio Page & Navigation

**Major: Full Portfolio Page Implementation**

Added a comprehensive Portfolio page accessible via navbar link (when wallet connected).

**Features:**

1. **Holdings Tab**
   - MUSD balance display with visual feedback (green when positive, amber when zero)
   - "Get tMUSD" button when balance is 0 (triggers faucet claim)
   - Token holdings list with market context

2. **Open Orders Tab**
   - All active covenant-locked orders across markets
   - Cancel functionality with confirmation dialog
   - Explorer links for transaction verification
   - Mobile-responsive card layout

3. **Order History Tab**
   - Filled and cancelled orders with timestamps
   - Separate entries for partial fills and cancellations
   - Status indicators (Filled, Partial, Cancelled)

4. **Navigation Integration**
   - Portfolio link in navbar (only visible when connected)
   - Portfolio dropdown in header with quick balance view

**Mobile Responsiveness:**
- Card-based layout on mobile (`md:hidden`)
- Table layout on desktop (`hidden md:grid`)
- Custom grid column widths for optimal spacing

**Files Changed:**
- `pages/Portfolio.tsx` - Full portfolio implementation
- `components/Navbar.tsx` - Added Portfolio nav link
- `README.md` - Updated project structure and features

---

### December 31, 2025: Order History Event Timestamps & Separate Entries

**Enhancement: Detailed Order History with Event Timestamps**

Orders now track individual event timestamps, allowing the order history to display separate entries for partial fills and cancellations. Previously, an order that was partially filled then cancelled would show as a single entry. Now it shows as two distinct events.

**Changes:**

1. **Database Layer** (`src/db/index.ts`)
   - Added `last_filled_at` timestamp to `Order` interface
   - Added `cancelled_at` timestamp to `Order` interface
   - `updateOrderStatus()` now sets `lastFilledAt` when fill amount changes
   - `updateOrderStatus()` now sets `cancelledAt` when status becomes 'cancelled'
   - `updateOrderCovenantUtxo()` sets `lastFilledAt` on partial fills

2. **API Layer** (`src/services/orderBookApi.ts`, `src/orderbook/routes/orders.ts`)
   - `HistoricalOrder` interface includes `lastFilledAt` and `cancelledAt`
   - `/orders/history` endpoint returns event timestamps

3. **Frontend** (`components/MarketTabs.tsx`)
   - Added `historyEntries` transformation via `useMemo`
   - Orders with both fills and cancellations expand into separate entries
   - Each entry shows its specific event type and timestamp
   - Entries sorted by event date (most recent first)

**Result:**
```
Before: "Cancelled BUY YES 10/20 $0.60 12/31/2025" (single entry)
After:  "Partial Fill BUY YES 10/20 $0.60 12/30/2025" (fill entry)
        "Cancelled BUY YES 10/20 $0.60 12/31/2025"   (cancel entry)
```

---

### December 28, 2025: Frontend Redemption UI with WalletConnect

**Major: Production-Ready Redemption Flow**

Users can now redeem winning tokens directly from the frontend using their own wallet (Cashonize) via WalletConnect.

**Implementation:**

1. **New Coordinator Endpoint** (`src/coordinator/server.ts`)
   - Added `POST /markets/:id/prepare-redemption` endpoint
   - Builds redemption transaction with coordinator signing inputs 0, 2, 3
   - Uses CashScript `placeholderP2PKHUnlocker()` for user's token input
   - Returns `WcTransactionObject` for WalletConnect signing

2. **Frontend Component** (`components/RedemptionPanel.tsx`)
   - Displays winning/losing token holdings
   - Shows MUSD payout amount (1 MUSD per winning share)
   - Sends transaction to wallet via WalletConnect `signTransaction`
   - Handles multi-UTXO redemption sequentially

3. **MUSD Calculation Fix**
   - Fixed formula: `musdPayoutAmount = redeemAmount * 10n`
   - 1 share (100,000 token units) = 1 MUSD (1,000,000 base units)

**Redemption Flow:**
```
1. User clicks "Redeem" in resolved market UI
2. Frontend calls prepare-redemption endpoint
3. Coordinator builds tx with placeholder for user signature
4. Transaction sent to Cashonize via WalletConnect
5. User signs in wallet, tx broadcasts
6. User receives MUSD payout
```

**Files Changed:**
- `src/coordinator/server.ts` - New prepare-redemption endpoint
- `components/RedemptionPanel.tsx` - Redemption UI component
- `pages/MarketDetailPage.tsx` - Integrated RedemptionPanel
- `components/MarketDetail.tsx` - Show redemption for resolved markets

---

### December 25, 2025: Coordinator Cancel Fee Optimization

**Fix: Reduced coordinator cancellation fee waste**

The coordinator was burning large amounts of BCH as miner fees when cancelling orders because it selected any available fee UTXO regardless of size. Now uses the smallest sufficient UTXO.

See "Known Challenges" section above for full details.

---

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

*Report generated: February 18, 2026*
