# BCH Prediction Market

A decentralized prediction market platform built on Bitcoin Cash using CashTokens.

## Overview

BCH Prediction Market enables users to trade on the outcomes of events using YES/NO shares backed by **MUSD stablecoin** collateral. The platform uses Bitcoin Cash's native CashTokens for tokenized positions and CashScript smart contracts for trustless settlement.

**Status:** 🚧 In Development - Core functionality working on Chipnet (testnet)  
**Payment:** MUSD stablecoin (CashToken) - stable $1 USD pricing

## Key Features

- **MUSD Stablecoin Payments**: All collateral and payouts in MUSD (stable $1 USD) - no BCH price volatility
- **On-the-Fly Minting**: Tokens are created dynamically when the first complementary trade occurs (no pre-minting)
- **CashTokens Integration**: Native BCH fungible tokens for YES/NO positions
- **Smart Contract Settlement**: CashScript contracts hold collateral and enable trustless redemption
- **Central Limit Order Book**: Professional-grade CLOB for price discovery
- **WalletConnect v2**: Connect any compatible BCH wallet
- **Persistent Orders**: Orders survive server restarts (MongoDB storage)
- **Multi-Outcome Events**: Support for events with multiple mutually exclusive outcomes via **linked binary markets**
- **Linked Binary Markets**: Multi-outcome events use multiple linked YES/NO markets (simpler, arbitrage-balanced)
- **Atomic Swaps**: Trustless covenant-to-covenant order matching for secondary trading

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET REGISTRATION (Off-chain)                   │
│  • Market registered with coordinator (pending status)               │
│  • Order book collects YES and NO buy orders                         │
│  • No on-chain transaction yet                                       │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼ (First complementary match)
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET ACTIVATION (On-chain)                      │
│  Single atomic transaction:                                          │
│  1. Create YES token category (genesis)                              │
│  2. Create NO token category (genesis)                               │
│  3. Deploy contract with state NFT                                   │
│  4. Mint exact token amounts for matched orders                      │
│  5. Distribute tokens to YES/NO buyers                               │
│  6. Lock BCH collateral in contract                                  │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    TRADING (Order Book)                              │
│  • Central Limit Order Book for YES/NO tokens                        │
│  • Users place limit/market orders                                   │
│  • Trades execute when orders match                                  │
└─────────────────────────────────────────────────────────────────────┘
```

## Economic Model (MUSD Stablecoin)

| Parameter | Value |
|-----------|-------|
| MUSD Value | 1 MUSD = $1.00 USD (stablecoin) |
| MUSD Decimals | 6 (1,000,000 base units = 1 MUSD) |
| Share Value | 1 token = 1 MUSD max payout |
| Token Scale | 1 token = 1 MUSD at redemption |

**Price Sum Validation (1:1 Collateral Guarantee):**

Markets only activate when YES + NO prices sum to exactly 1 MUSD per token:

```
✅ Valid:   YES @ $0.65 + NO @ $0.35 = $1.00 (1:1 ratio)
✅ Valid:   YES @ $0.40 + NO @ $0.60 = $1.00 (1:1 ratio)
❌ Invalid: YES @ $0.60 + NO @ $0.60 = $1.20 (over-funded)
❌ Invalid: YES @ $0.40 + NO @ $0.40 = $0.80 (under-funded)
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

## Multi-Outcome Events (Linked Binary Markets)

For events with multiple mutually exclusive outcomes (elections, World Cup, etc.), we use **linked binary markets** instead of a complex multi-outcome contract.

```
"Who wins the 2024 Election?" (4 candidates)

                    ┌─────────────────────────────────────┐
                    │       LINKED MARKETS GROUP          │
                    │                                     │
     ┌──────────────┼──────────────┐                     │
     │              │              │                     │
     ▼              ▼              ▼                     ▼
┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────────────┐
│Market A │   │Market B │   │Market C │   │    Market D     │
│"A wins?"│   │"B wins?"│   │"C wins?"│   │   "D wins?"     │
│ YES/NO  │   │ YES/NO  │   │ YES/NO  │   │    YES/NO       │
│  1000   │   │  1000   │   │  1000   │   │     1000        │
│  MUSD   │   │  MUSD   │   │  MUSD   │   │     MUSD        │
└─────────┘   └─────────┘   └─────────┘   └─────────────────┘

Resolution: If B wins → Market B: YES wins, Markets A/C/D: NO wins
```

**Benefits:**
- ✅ Reuses proven `ConditionalTokensMVP` contract (no new contract needed)
- ✅ Each market has independent 1:1 MUSD collateral (guaranteed redemption)
- ✅ Arbitrage opportunities naturally balance prices (sum → 1.0)
- ✅ No complex multi-outcome validation required
- ✅ Markets can be activated independently

**How Arbitrage Works:**
```
If prices are mispriced (sum ≠ 1.0):
  A YES: 0.20, B YES: 0.30, C YES: 0.15, D YES: 0.10 = 0.75 total

Arbitrageur buys all 4 YES tokens for 0.75 MUSD
→ One MUST win (mutually exclusive)
→ Guaranteed 1.0 MUSD return
→ Risk-free 0.25 MUSD profit

This buying pressure raises YES prices until they sum to ~1.0
```

## Getting Started

### Prerequisites

- Node.js 18+
- MongoDB (local or remote)
- BCH wallet with Chipnet funds

### Installation

```bash
npm install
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
# Terminal 3: Next.js Dev Server (port 3000)
npm run dev
```

### Run Tests

```bash
# Mint test MUSD tokens (first time setup)
npm run mint:tmusd

# MUSD binary market test (requires coordinator running)
npm run test:musd-binary

# MUSD multi-outcome test (legacy, requires coordinator running)
npm run test:musd-multi

# Linked binary markets test (NEW - preferred for multi-outcome)
npm run test:linked-markets

# MUSD covenant orders test
npm run test:musd-orders

# Secondary trading test (requires coordinator + orderbook running)
npm run test:secondary-full
```

### Access Points

| Service | URL |
|---------|-----|
| Frontend | http://localhost:3000 |
| Coordinator API | http://localhost:3002 |
| Order Book API | http://localhost:3003 |

## Project Structure

```
bch-prediction-market/
├── contracts/
│   ├── ConditionalTokensMVP.cash    # Binary market smart contract
│   ├── MultiOutcomeMarket.cash      # Multi-outcome event contract
│   ├── BuyOrder.cash                # Covenant buy order (atomic swap support)
│   └── SellOrder.cash               # Covenant sell order (atomic swap support)
├── src/
│   ├── sdk/
│   │   ├── MarketFactory.ts         # Market creation/activation
│   │   ├── EventFactory.ts          # Multi-outcome event management
│   │   ├── OrderCovenant.ts         # Covenant orders & atomic swaps
│   │   └── types.ts                 # TypeScript interfaces
│   ├── coordinator/
│   │   └── server.ts                # Coordinator API server
│   ├── orderbook/
│   │   ├── server.ts                # Order book API server
│   │   └── OrderBook.ts             # Order book logic
│   ├── db/
│   │   └── index.ts                 # MongoDB (markets, events, orders)
│   └── wallet/
│       ├── walletconnect.ts         # WalletConnect v2 integration
│       └── useOrderSigning.ts       # Order signing React hook
├── components/
│   ├── TradeForm.tsx                # Order placement UI
│   ├── OrderBook.tsx                # Order book display
│   ├── MarketDetail.tsx             # Market detail view
│   ├── EventCard.tsx                # Multi-outcome event card
│   ├── EventDetail.tsx              # Multi-outcome event detail
│   ├── CreateEventModal.tsx         # Create event form
│   └── ProbabilityIndicator.tsx     # Probability sum indicator
├── pages/
│   ├── Playground.tsx               # Main testing UI
│   └── MarketDetailPage.tsx         # Market detail page
├── src/
│   └── config/
│       └── musd.ts                  # MUSD token configuration
└── scripts/
    ├── mint-tmusd.ts                # Mint test MUSD on chipnet
    ├── test-musd-binary-market.ts   # MUSD binary market test
    ├── test-musd-multi-outcome.ts   # MUSD multi-outcome test (legacy)
    ├── test-linked-markets.ts       # Linked binary markets test (NEW)
    ├── test-musd-orders.ts          # MUSD covenant orders test
    ├── test-secondary-full.ts       # Secondary trading test suite
    ├── tmusd-config.json            # tMUSD configuration (auto-generated)
    └── common.ts                    # Wallet utilities
```

## API Endpoints

### Coordinator (port 3002)

**Binary Markets:**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check & coordinator info |
| POST | `/markets` | Register new pending market |
| POST | `/markets/:id/activate` | Activate market with MUSD collateral |
| POST | `/markets/:id/resolve` | Resolve market with oracle signature |
| POST | `/markets/:id/redeem` | Redeem winning tokens for MUSD |
| GET | `/markets/:id` | Get market details |

**Linked Binary Markets (Multi-Outcome):**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/linked-markets` | Create linked binary markets group |
| GET | `/linked-markets` | List all linked market groups |
| GET | `/linked-markets/:id` | Get linked markets details |
| POST | `/linked-markets/:id/resolve` | Resolve all markets (one winner) |
| GET | `/linked-markets/:id/prices` | Get current prices |

*Note: Each outcome becomes its own binary market, activated via `/markets/:id/activate`*

**Legacy Multi-Outcome Events (deprecated):**
| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/events` | Create multi-outcome event |
| POST | `/events/:id/activate` | Activate event |
| POST | `/events/:id/resolve` | Resolve event |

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
| POST | `/orders` | Submit signed order (with covenant lock) |
| DELETE | `/orders/:id` | Cancel order |

## Database Schema (MongoDB)

### Collections

- **markets** - Market metadata and status (includes event_id for multi-outcome)
- **events** - Multi-outcome event metadata
- **orders** - Persistent order storage (survives restarts)
- **trades** - Executed trade history

See [CURRENT_STATE.md](./CURRENT_STATE.md) for detailed schemas.

## Technology Stack

### Backend
- **Bun/Node.js** - Runtime
- **Hono** - HTTP framework
- **MongoDB** - Database
- **CashScript** - Smart contracts

### Frontend
- **Next.js** - React framework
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
- **MUSD Stablecoin Integration** - All contracts use MUSD for collateral/payouts
- Market registration (pending status)
- Order submission and storage
- First complementary trade detection
- Market activation with MUSD collateral (token genesis)
- Order book display
- Price tracking
- MongoDB persistence
- Market resolution (oracle-signed outcome)
- Resolution state verification (on-chain)
- Token redemption (winning tokens → MUSD)
- Multi-outcome events (2-256 outcomes per event)
- Atomic event resolution (single oracle signature)
- Arbitrage detection (probability sum indicator)
- Secondary trading with covenant-locked orders and atomic swaps
- MUSD-based covenant orders (BuyOrder/SellOrder)

### 🔄 In Progress
- Frontend redemption UI
- Multi-outcome event UI integration
- Frontend secondary trading integration

### 📋 Planned
- Production deployment with mainnet MUSD
- Multiple concurrent markets
- Price charts
- Trade history UI
- Multi-oracle consensus

## Documentation

- [CURRENT_STATE.md](./CURRENT_STATE.md) - Detailed current state report
- [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md) - Development roadmap
- [contracts/README.md](./contracts/README.md) - Smart contract documentation

## Contributing

Contributions welcome! Please read the project rules in `.cursorrules` before submitting changes.

## License

MIT License

---

**Built on Bitcoin Cash with CashTokens** ⚡
