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
- **Trading Simulator**: 8 automated chipnet test scenarios (53 assertions) for regression testing
- **Chipnet Test Runner**: `npm run test:chipnet` — runs all scenarios with detailed timestamped reports
- **Unified Market Cards**: Frontpage and Playground share identical market card components
- **Edit Market Metadata**: Update off-chain fields (category, description, resolution date) via PATCH API
- **Fee Wallet Display**: Playground shows fee wallet address and balance

## Architecture

```mermaid
graph TB
    %% ── Styling ──
    classDef frontend fill:#1e3a5f,stroke:#60a5fa,color:#e2e8f0
    classDef backend fill:#1e3b1e,stroke:#4ade80,color:#e2e8f0
    classDef contract fill:#4a1e1e,stroke:#f87171,color:#e2e8f0
    classDef data fill:#3b1e3b,stroke:#c084fc,color:#e2e8f0
    classDef wallet fill:#3b3b1e,stroke:#facc15,color:#e2e8f0
    classDef external fill:#1e2e3e,stroke:#94a3b8,color:#e2e8f0

    %% ── User & Wallet ──
    User((User)):::external
    Cashonize[Cashonize Wallet<br/>WalletConnect v2]:::wallet

    %% ── Frontend ──
    subgraph Frontend["Frontend (React + Vite, :3001)"]
        TradeForm[TradeForm<br/>Order Placement]:::frontend
        OrderBookUI[OrderBook<br/>Display]:::frontend
        RedemptionUI[RedemptionPanel<br/>Token Redemption]:::frontend
        Portfolio[Portfolio<br/>Holdings & History]:::frontend
        CovenantLocking[useCovenantLocking<br/>Covenant Creation]:::frontend
    end

    %% ── Backend Services ──
    subgraph Coordinator["Coordinator Server (:3002)"]
        MarketRoutes[Market Routes<br/>Create / Resolve / Redeem]:::backend
        OrderRoutes[Order Routes<br/>Cancel Covenants]:::backend
        Faucet[Faucet<br/>tMUSD Claims]:::backend
        subgraph MarketMgmt["Market Management"]
            MarketManager[MarketManager<br/>Per-Market HD Wallet<br/>BIP-44 Derivation]:::backend
            LinkedGroup[LinkedGroupCoordinator<br/>Multi-Outcome Events]:::backend
        end
        FeeWallet[Fee Wallet<br/>Global MUSD Collection]:::wallet
    end

    subgraph Orderbook["Orderbook Server (:3003)"]
        OBEngine[OrderBook Engine<br/>Price-Time Priority]:::backend
        Matching[Cross-Book Matching<br/>YES BUY + NO BUY ≥ $1]:::backend
        Distribution[Distribution<br/>Sequential Fills]:::backend
        IntentFlow[Intent Flow<br/>Atomic Lock+Submit]:::backend
        Validation[Covenant Validation<br/>On-Chain UTXO Check]:::backend
    end

    %% ── Smart Contracts (On-Chain) ──
    subgraph Contracts["Smart Contracts (Bitcoin Cash)"]
        BuyOrder[BuyOrder.cash<br/>MUSD-Locked Buy Orders<br/>fill / cancel / coordinatorCancel]:::contract
        SellOrder[SellOrder.cash<br/>Token-Locked Sell Orders<br/>fill / cancel / coordinatorCancel]:::contract
        CTM[ConditionalTokensMVP.cash<br/>State NFT + Resolution<br/>redeem / resolve]:::contract
    end

    %% ── Data Layer ──
    subgraph Data["Data Layer"]
        MongoDB[(MongoDB<br/>markets, orders, trades<br/>events, redemptions)]:::data
        Electrum[Electrum Server<br/>Chipnet Node<br/>UTXO Queries]:::data
    end

    %% ── User Interactions ──
    User -->|Browse & Trade| Frontend
    User <-->|Sign TXs| Cashonize
    Cashonize <-->|WalletConnect| CovenantLocking

    %% ── Frontend → Backend ──
    TradeForm -->|POST /orders/intent| IntentFlow
    TradeForm -->|PUT /orders/intent/:id/confirm| IntentFlow
    OrderBookUI -->|GET /markets/:id/orderbook| OBEngine
    RedemptionUI -->|POST /markets/:id/redeem| MarketRoutes
    Portfolio -->|GET /orders/history| OBEngine
    CovenantLocking -->|Lock MUSD/Tokens| BuyOrder & SellOrder

    %% ── Orderbook ↔ Coordinator ──
    Matching -->|POST /distribute<br/>Token Distribution| MarketRoutes
    MarketRoutes -->|POST /markets<br/>Register Market| OBEngine
    Distribution -->|Fill Covenants<br/>Collect MUSD| BuyOrder & SellOrder

    %% ── Coordinator Internals ──
    MarketRoutes --> MarketManager
    MarketRoutes --> LinkedGroup
    MarketManager -->|Distribute YES/NO Tokens| Contracts
    MarketManager -->|Hold MUSD Collateral| CTM

    %% ── Fee Flow ──
    BuyOrder -->|Maker/Taker Fees<br/>0.5% / 1.5%| FeeWallet
    SellOrder -->|Maker/Taker Fees<br/>0.5% / 1.5%| FeeWallet

    %% ── Data Access ──
    Coordinator --> MongoDB
    Orderbook --> MongoDB
    Validation --> Electrum
    MarketManager --> Electrum
    Distribution --> Electrum

    %% ── Contract Operations ──
    CTM -->|Winning Tokens → MUSD| User
    MarketRoutes -->|Oracle Signature| CTM
```

### Component Summary

| Component | Role | Key Responsibilities |
|-----------|------|---------------------|
| **Frontend** | React SPA (Vite) | Order placement, portfolio, redemption UI |
| **Coordinator** | Market lifecycle API (:3002) | Create markets, distribute tokens, resolve, redeem |
| **Orderbook** | Trading engine API (:3003) | Order matching, price discovery, trade history |
| **MarketManager** | Per-market HD wallet | Isolated UTXOs, token custody, BIP-44 derivation |
| **Fee Wallet** | Global fee collection | Receives all maker/taker fees as MUSD |
| **BuyOrder / SellOrder** | CashScript covenants | Lock MUSD/tokens, enforce fees on-chain |
| **ConditionalTokensMVP** | Market state contract | State NFT, oracle resolution, token redemption |
| **MongoDB** | Persistent storage | Markets, orders, trades, events, redemptions |
| **Electrum** | Blockchain access | UTXO queries, TX broadcast, covenant validation |
| **Cashonize** | User wallet | WalletConnect v2, TX signing |

### Lifecycle Flow

1. **Market Creation** — Coordinator pre-mints 1B YES + 1B NO tokens, deploys ConditionalTokensMVP contract, market immediately active
2. **Cross-Book Matching** — When YES BUY + NO BUY prices sum to >= $1.00, orderbook triggers coordinator to distribute tokens
3. **Secondary Trading** — Users lock tokens/MUSD in BuyOrder/SellOrder covenants for trustless P2P trading
4. **Resolution & Redemption** — Oracle resolves market, winners redeem tokens for MUSD (1 MUSD per winning token)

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
│   ├── simulator/
│   │   ├── engine.ts                # Simulator orchestrator
│   │   ├── agent.ts                 # TradingAgent (programmatic wallet)
│   │   └── scenarios/               # 8 test scenarios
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
│   ├── EditMarketModal.tsx          # Edit off-chain market metadata
│   └── RedemptionPanel.tsx          # Token redemption UI
├── pages/
│   ├── Playground.tsx               # Main testing UI
│   ├── MarketDetailPage.tsx         # Market detail page
│   └── Portfolio.tsx                # Portfolio with holdings, orders, history
├── scripts/
│   ├── run-chipnet-tests.sh         # Automated chipnet test runner
│   ├── mint-tmusd.ts                # Mint test MUSD on chipnet
│   ├── test-instant-market.ts       # Test instant market creation
│   └── common.ts                    # Wallet utilities
└── test-reports/chipnet/            # Timestamped test reports (gitignored)
```

## API Endpoints

### Coordinator (port 3002)

**Markets:**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check & coordinator info |
| GET | `/config` | Get coordinator config |
| GET | `/fee-wallet` | Fee wallet address and balance |
| POST | `/markets` | Create instant market (pre-minted tokens) |
| GET | `/markets/:id` | Get market details |
| PATCH | `/markets/:id` | Update off-chain market metadata |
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
- **Trading Simulator** - 8 automated chipnet scenarios covering cross-book, secondary, cancel, market orders, lifecycle, stress, and multi-outcome
- **Chipnet Test Runner** - `npm run test:chipnet` runs all scenarios with timestamped detailed reports
- **Unified frontpage/playground market cards** - Shared PlaygroundMarketCard and PlaygroundGroupedMarketCard components
- **Edit market metadata** - PATCH API for off-chain fields with EditMarketModal UI
- **Fee wallet display** - Playground shows fee wallet address and balance

### 📋 Planned
- Production deployment with mainnet MUSD
- Trade history UI
- Multi-oracle consensus

## Automated Testing (Chipnet)

The trading simulator runs real transactions on BCH chipnet to validate the full stack — no mocks. Each scenario creates fresh markets, funds agents with tMUSD, and executes trading workflows end-to-end.

```bash
# Run all 8 scenarios (~25-30 minutes)
npm run test:chipnet

# Run specific scenarios
bash scripts/run-chipnet-tests.sh crossBookBasic secondaryTrading
```

Reports are written to `test-reports/chipnet/YYYY-MM-DDTHH-MM-SS.md` with per-scenario breakdowns including steps, assertions, agent balances, and transaction IDs.

| Scenario | What it tests | Assertions |
|----------|--------------|------------|
| crossBookBasic | YES+NO cross-book minting, maker/taker fees | 8 |
| priceImprovement | Surplus distribution when prices sum > $1 | 6 |
| orderCancellation | Buy + sell covenant cancel, MUSD/token return | 7 |
| secondaryTrading | BUY vs SELL matching on same token | 6 |
| fullLifecycle | Trade → resolve → verify resolution | 6 |
| marketOrders | Multi-level depth sweeping with market orders | 4 |
| stressTest | 15 rounds of random actions across 5 agents | 4 |
| multiOutcome | 3-outcome linked market creation + resolution | 12 |

**Prerequisites:** Coordinator (`npm run coordinator`) and orderbook (`npm run orderbook`) must be running.

## Documentation

- [CURRENT_STATE.md](./CURRENT_STATE.md) - Detailed current state report
- [contracts/README.md](./contracts/README.md) - Smart contract documentation
- [src/sdk/README.md](./src/sdk/README.md) - SDK documentation
- [src/simulator/README.md](./src/simulator/README.md) - Trading simulator documentation
- [docs/claude/simulator-chipnet-testing-report.md](./docs/claude/simulator-chipnet-testing-report.md) - Chipnet testing report

---

**Built on Bitcoin Cash with CashTokens** ⚡
