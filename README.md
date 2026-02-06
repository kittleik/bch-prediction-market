# BCH Prediction Market

A decentralized prediction market platform built on Bitcoin Cash using CashTokens.

## Overview

BCH Prediction Market enables users to trade on the outcomes of events using YES/NO shares backed by **MUSD stablecoin** collateral. The platform uses Bitcoin Cash's native CashTokens for tokenized positions and CashScript smart contracts for trustless settlement.

**Status:** 🚧 In Development - Core functionality working on Chipnet (testnet)  
**Payment:** MUSD stablecoin (CashToken) - stable $1 USD pricing

## Key Features

- **MUSD Stablecoin Payments**: All collateral and payouts in MUSD (stable $1 USD) - no BCH price volatility
- **Instant Market Creation**: Markets are immediately active with pre-minted token supply (1 billion each)
- **Cross-Book Matching**: Complementary YES/NO buy orders automatically trigger token distribution
- **Market Manager Architecture**: Per-market HD-derived wallets for UTXO isolation and scalability
- **CashTokens Integration**: Native BCH fungible tokens for YES/NO positions
- **Smart Contract Settlement**: CashScript contracts hold collateral and enable trustless redemption
- **Central Limit Order Book**: Professional-grade CLOB for price discovery
- **WalletConnect v2**: Connect any compatible BCH wallet
- **Persistent Orders**: Orders survive server restarts (MongoDB storage)
- **Multi-Outcome Events**: Support for events with multiple mutually exclusive outcomes via **linked binary markets**
- **Multi-Outcome Market View**: Unified detail page for linked markets with outcome switching, multi-line price charts, and aggregated tabs
- **Maker/Taker Fees**: 0.5% maker / 1.5% taker fees enforced on-chain via covenants
- **Atomic Lock+Submit**: Intent-based single-click order placement (no fee race condition)
- **Atomic Swaps**: Trustless covenant-to-covenant order matching for secondary trading

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET CREATION (Instant)                        │
│  Coordinator creates market with pre-minted token supply:           │
│  • 1 billion YES tokens + 1 billion NO tokens at genesis            │
│  • Contract deployed with state NFT                                 │
│  • All tokens held by coordinator for distribution                  │
│  → Market IMMEDIATELY ACTIVE for trading                            │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    CROSS-BOOK MATCHING                              │
│  When YES BUY + NO BUY orders sum to >= $1.00:                      │
│  • Orderbook detects complementary match                            │
│  • Coordinator distributes tokens from pre-minted supply            │
│  • Both buyers receive their outcome tokens                         │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    SECONDARY TRADING (Order Book)                   │
│  • Central Limit Order Book for YES/NO tokens                       │
│  • Covenant-locked orders for trustless trading                     │
│  • Atomic swaps between buy/sell orders                             │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    RESOLUTION & REDEMPTION                          │
│  • Oracle resolves market (YES or NO wins)                          │
│  • Winners redeem tokens for MUSD (1 MUSD per token)                │
└─────────────────────────────────────────────────────────────────────┘
```

## Economic Model (MUSD Stablecoin)

| Parameter | Value |
|-----------|-------|
| MUSD Value | 1 MUSD = $1.00 USD (stablecoin) |
| MUSD Decimals | 6 (1,000,000 base units = 1 MUSD) |
| Share Value | 1 token = 1 MUSD max payout |
| Token Supply | 1 billion per outcome type |

**Price Sum Validation (1:1 Collateral Guarantee):**

Cross-book matching only occurs when YES + NO prices sum to >= $1.00:

```
✅ Valid:   YES @ $0.65 + NO @ $0.35 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.60 + NO @ $0.40 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.70 + NO @ $0.40 = $1.10 (price improvement!)
❌ No match: YES @ $0.60 + NO @ $0.30 = $0.90 (under-funded)
```

**Price Improvement (FIFO):** When prices sum to > $1.00, the later order gets a better price.

**Example Trade:**
- Buy 10 YES @ $0.60 = 6 MUSD
- Buy 10 NO @ $0.40 = 4 MUSD
- Total collateral: 10 MUSD = 10 token pairs (guaranteed 1:1)

**Advantages of MUSD:**
- No BCH/USD conversion needed
- Prices stable in USD terms
- No exposure to BCH volatility
- **Guaranteed 1 MUSD payout per winning token**

## Multi-Outcome Events (Linked Binary Markets)

For events with multiple mutually exclusive outcomes (elections, World Cup, etc.), we use **linked binary markets** instead of a complex multi-outcome contract.

```
"Who wins the 2024 Election?" (4 candidates)

                        ┌─────────────────────────────────────┐
                        │       LINKED MARKETS GROUP          │
                        └─────────────────────────────────────┘
                                       │
                                       ▼
              ┌──────────────────┬──────────────────┬──────────────────┐
              ▼                  ▼                  ▼                  ▼
   ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
   │     Market A     │ │     Market B     │ │     Market C     │ │     Market D     │
   │    "A wins?"     │ │    "B wins?"     │ │    "C wins?"     │ │    "D wins?"     │
   │     YES/NO       │ │     YES/NO       │ │     YES/NO       │ │      YES/NO      │
   └──────────────────┘ └──────────────────┘ └──────────────────┘ └──────────────────┘

Resolution: If B wins → Market B: YES wins, Markets A/C/D: NO wins
```

**Benefits:**
- ✅ Reuses proven `ConditionalTokensMVP` contract
- ✅ Each market has independent 1:1 MUSD collateral
- ✅ Arbitrage opportunities naturally balance prices
- ✅ No complex multi-outcome validation required
- ✅ Markets are instantly active

## Getting Started

### Prerequisites

- Node.js 18+
- MongoDB (local or remote)
- BCH wallet with Chipnet funds

### Installation

```bash
npm install
```

### Environment Setup

Create a `.env` file in the project root:

```bash
VITE_WALLETCONNECT_PROJECT_ID=b56e18d47c72ab683b10814fe9495694
MONGO_URI=mongodb://10.0.0.114:27027/bchpredict
```

### Start MongoDB

**Option 1: Homebrew (macOS)**
```bash
brew tap mongodb/brew
brew install mongodb-community
brew services start mongodb-community
```

**Option 2: Docker**
```bash
docker run -d -p 27017:27017 --name mongo-local mongo:latest
```

By default, the app connects to `mongodb://localhost:27017/bchpredict`. To use a different MongoDB server, set the `MONGO_URI` environment variable:
```bash
export MONGO_URI=mongodb://your-server:27017/bchpredict
```

### Start Backend Services

```bash
# Terminal 1: Order Book Server (port 3003)
npm run orderbook

# Terminal 2: Coordinator Server (port 3002)
npm run coordinator
```

### Start Frontend

```bash
# Terminal 3: Vite Dev Server (port 3001)
npm run dev
```

### Access Points

| Service | URL |
|---------|-----|
| Frontend | http://localhost:3001 |
| Coordinator API | http://localhost:3002 |
| Order Book API | http://localhost:3003 |

## Docker Deployment

Deploy all services with Docker Compose.

### Quick Start

```bash
# Copy and configure environment
cp .env.example .env
# Edit .env with your MONGO_URI and VITE_WALLETCONNECT_PROJECT_ID

# Development (Vite hot reload)
docker compose up

# Production (nginx static build)
docker compose --profile production up
```

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `MONGO_URI` | Yes | - | MongoDB connection string |
| `VITE_WALLETCONNECT_PROJECT_ID` | Yes | - | WalletConnect project ID |
| `FRONTEND_PORT` | No | 3001 | Frontend dev server port |
| `COORDINATOR_PORT` | No | 3002 | Coordinator API port |
| `ORDERBOOK_PORT` | No | 3003 | Orderbook API port |
| `FRONTEND_PROD_PORT` | No | 80 | Production frontend port |

### Services

| Service | Dev Port | Prod Port | Description |
|---------|----------|-----------|-------------|
| frontend | 3001 | 80 | React UI (Vite dev / nginx prod) |
| coordinator | 3002 | 3002 | Market management API |
| orderbook | 3003 | 3003 | Trading engine API |

### Files

- `Dockerfile` - Multi-stage build (backend + nginx frontend)
- `docker-compose.yml` - Service orchestration
- `nginx.conf` - SPA routing for production
- `.env.example` - Environment template

## Project Structure

```
bch-prediction-market/
├── contracts/
│   ├── ConditionalTokensMVP.cash    # Binary market smart contract
│   ├── BuyOrder.cash                # Covenant buy order
│   └── SellOrder.cash               # Covenant sell order
├── src/
│   ├── sdk/
│   │   ├── MarketFactory.ts         # Market creation/resolution
│   │   ├── OrderCovenant.ts         # Covenant orders & atomic swaps
│   │   └── types.ts                 # TypeScript interfaces
│   ├── coordinator/
│   │   └── server.ts                # Coordinator API (instant markets)
│   ├── orderbook/
│   │   ├── server.ts                # Order book API (cross-book matching)
│   │   └── OrderBook.ts             # Order book logic
│   ├── db/
│   │   └── index.ts                 # MongoDB (markets, orders, trades)
│   ├── utils/
│   │   └── outcomeColors.ts         # Color assignment for multi-outcome markets
│   └── wallet/
│       ├── walletconnect.ts         # WalletConnect v2 integration
│       └── useOrderSigning.ts       # Order signing React hook
├── components/
│   ├── TradeForm.tsx                # Order placement UI with outcome switching
│   ├── OrderBook.tsx                # Order book display
│   ├── MarketDetail.tsx             # Market detail view (multi-outcome aware)
│   ├── PlaygroundGroupedMarketCard.tsx  # Grouped linked market card
│   └── RedemptionPanel.tsx          # Token redemption UI
├── pages/
│   ├── Playground.tsx               # Main testing UI
│   ├── MarketDetailPage.tsx         # Market detail page
│   └── Portfolio.tsx                # Portfolio with holdings, orders, history
└── scripts/
    ├── mint-tmusd.ts                # Mint test MUSD on chipnet
    ├── test-instant-market.ts       # Test instant market creation
    └── common.ts                    # Wallet utilities
```

## API Endpoints

### Coordinator (port 3002)

**Markets:**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check & coordinator info |
| GET | `/config` | Get coordinator config |
| POST | `/markets` | Create instant market (pre-minted tokens) |
| GET | `/markets/:id` | Get market details |
| GET | `/markets/:id/supply` | Get token supply status |
| POST | `/markets/:id/distribute` | Distribute tokens (from orderbook) |
| POST | `/markets/:id/resolve` | Resolve market with oracle signature |
| POST | `/markets/:id/redeem` | Redeem winning tokens for MUSD (coordinator-only) |
| POST | `/markets/:id/prepare-redemption` | Prepare redemption TX for user WalletConnect signing |

**Linked Binary Markets (Multi-Outcome):**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/linked-markets` | Create linked binary markets group |
| GET | `/linked-markets` | List all linked market groups |
| GET | `/linked-markets/:id` | Get linked markets details |
| POST | `/linked-markets/:id/resolve` | Resolve all markets (one winner) |

### Order Book (port 3003)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/health` | Health check |
| GET | `/markets` | List all markets |
| POST | `/markets` | Register market with order book |
| GET | `/markets/:id` | Get market details |
| GET | `/markets/:id/price` | Get last traded prices |
| GET | `/markets/:id/trades` | Get trade history |
| GET | `/markets/:id/orderbook/:token` | Get YES/NO order book |
| GET | `/markets/:id/fillable` | Get fillable covenant orders |
| GET | `/markets/:id/matches` | Get matched covenant order pairs |
| POST | `/orders` | Submit signed order |
| POST | `/orders/intent` | Create order intent (atomic lock+submit) |
| PUT | `/orders/intent/:id/confirm` | Confirm intent with covenant proof |
| DELETE | `/orders/:id` | Cancel order |

## Database Schema (MongoDB)

### Collections

- **markets** - Market metadata, status, token supply
- **orders** - Persistent order storage
- **trades** - Executed trade history

See [CURRENT_STATE.md](./CURRENT_STATE.md) for detailed schemas.

## Technology Stack

### Backend
- **Bun/Node.js** - Runtime
- **Hono** - HTTP framework
- **MongoDB** - Database
- **CashScript** - Smart contracts

### Frontend
- **Vite** - Build tool & dev server
- **TypeScript** - Type safety
- **TailwindCSS** - Styling
- **WalletConnect v2** - Wallet integration

### Blockchain
- **Bitcoin Cash** - Base layer
- **CashTokens** - Fungible tokens for YES/NO shares
- **MUSD Stablecoin** - USD-pegged CashToken for collateral
- **Chipnet** - Testnet for development (uses tMUSD)

## Test Wallets (Chipnet)

| Wallet | Purpose |
|--------|---------|
| Coordinator | Market creation, token distribution |
| Alice/Bob | Testing users |

**Faucet:** https://tbch.googol.cash/

## Development Status

### ✅ Working
- **Instant Market Creation** - Markets active immediately with pre-minted tokens
- **Cross-Book Matching** - YES/NO buy orders matched and tokens distributed
- **Market Manager Architecture** - Per-market HD wallets for UTXO isolation and scalability
- **Covenant MUSD Collection** - Coordinator fills BuyOrder covenants and collects locked MUSD
- **MUSD Stablecoin Integration** - All contracts use MUSD
- Order submission and storage
- Order book display with live prices
- Price tracking (last traded prices shown on UI)
- MongoDB persistence
- Market resolution (oracle-signed outcome)
- Token redemption (winning tokens → MUSD)
- Secondary trading with covenant-locked orders
- Atomic swaps between covenants
- Multi-outcome events via linked binary markets
- **Multi-outcome market detail view** with outcome switching, multi-line charts, aggregated tabs
- Live price history charts with **continuous lines** (each line starts at first trade, not 50%)
- **Per-submarket breakdown** in Volume and Top Holders tabs for multi-outcome markets
- **Frontend redemption UI** with WalletConnect user signing
- **Portfolio page** with holdings, open orders, and order history (mobile-responsive)
- **Grouped market cards** displaying linked markets as single card with resolve-all functionality
- **Multi-outcome redemption panel** with outcome selector tabs for redeeming tokens from any submarket
- **Resolved market indicators** showing winning outcome badge inline with market title
- **Fresh market price display** - Markets without trades show "—" instead of 50%
- **Maker/taker trading fees** - 0.5% maker / 1.5% taker enforced on-chain via covenants
- **Atomic Lock+Submit** - Single-click intent-based order flow, eliminates fee race condition

### 📋 Planned
- Production deployment with mainnet MUSD
- Trade history UI
- Multi-oracle consensus

## Documentation

- [CURRENT_STATE.md](./CURRENT_STATE.md) - Detailed current state report
- [contracts/README.md](./contracts/README.md) - Smart contract documentation
- [src/sdk/README.md](./src/sdk/README.md) - SDK documentation

---

**Built on Bitcoin Cash with CashTokens** ⚡
