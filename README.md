# BCH Prediction Market

A decentralized prediction market platform built on Bitcoin Cash using CashTokens.

## Overview

BCH Prediction Market enables users to trade on the outcomes of events using YES/NO shares backed by BCH collateral. The platform uses Bitcoin Cash's native CashTokens for tokenized positions and CashScript smart contracts for trustless settlement.

**Status:** 🚧 In Development - Core functionality working on Chipnet (testnet)

## Key Features

- **On-the-Fly Minting**: Tokens are created dynamically when the first complementary trade occurs (no pre-minting)
- **CashTokens Integration**: Native BCH fungible tokens for YES/NO positions
- **Smart Contract Settlement**: CashScript contracts hold collateral and enable trustless redemption
- **Central Limit Order Book**: Professional-grade CLOB for price discovery
- **WalletConnect v2**: Connect any compatible BCH wallet
- **Persistent Orders**: Orders survive server restarts (MongoDB storage)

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

## Economic Model (Chipnet Testing)

| Parameter | Value |
|-----------|-------|
| BCH/USD Rate | 1 BCH = $500 USD (hardcoded) |
| Share Value | 1 share = $1 max payout |
| Token Scale | 100,000 raw units = 1 share |
| Price Scale | 100,000,000 = $1.00 |

**Example Trade:**
- Buy 10 YES shares @ $0.65 = $6.50 = 1,300,000 sats
- Buy 10 NO shares @ $0.35 = $3.50 = 700,000 sats
- Total collateral: $10 per 10 shares

## Getting Started

### Prerequisites

- Node.js 18+
- MongoDB running at `mongodb://10.0.0.114:27027/bchpredict`
- BCH wallet with Chipnet funds

### Installation

```bash
npm install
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
# Market resolution test (requires coordinator running)
npm run test:resolution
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
│   └── ConditionalTokensMVP.cash    # CashScript smart contract
├── src/
│   ├── sdk/
│   │   ├── MarketFactory.ts         # Market creation/activation
│   │   └── types.ts                 # TypeScript interfaces
│   ├── coordinator/
│   │   └── server.ts                # Coordinator API server
│   ├── orderbook/
│   │   ├── server.ts                # Order book API server
│   │   └── OrderBook.ts             # Order book logic
│   ├── db/
│   │   └── index.ts                 # MongoDB database module
│   └── wallet/
│       ├── walletconnect.ts         # WalletConnect v2 integration
│       └── useOrderSigning.ts       # Order signing React hook
├── components/
│   ├── TradeForm.tsx                # Order placement UI
│   ├── OrderBook.tsx                # Order book display
│   └── MarketDetail.tsx             # Market detail view
├── pages/
│   ├── Playground.tsx               # Main testing UI
│   └── MarketDetailPage.tsx         # Market detail page
└── scripts/
    ├── start-orderbook.ts           # Start order book server
    └── common.ts                    # Wallet utilities
```

## API Endpoints

### Coordinator (port 3002)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check & coordinator info |
| POST | `/markets` | Register new pending market |
| POST | `/markets/:id/activate` | Activate market (first trade) |
| GET | `/markets/:id` | Get market details |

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
| POST | `/orders` | Submit signed order |
| DELETE | `/orders/:id` | Cancel order |

## Database Schema (MongoDB)

### Collections

- **markets** - Market metadata and status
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
- **Chipnet** - Testnet for development

## Test Wallets (Chipnet)

| Wallet | Purpose |
|--------|---------|
| Coordinator | Market creation, token distribution |
| Alice/Bob | Testing users |

**Faucet:** https://tbch.googol.cash/

## Development Status

### ✅ Working
- Market registration (pending status)
- Order submission and storage
- First complementary trade detection
- Market activation (token genesis)
- Order book display
- Price tracking
- MongoDB persistence
- Market resolution (oracle-signed outcome)
- Resolution state verification (on-chain)
- Token redemption (winning tokens → BCH)

### 🔄 In Progress
- Secondary trading (post-activation)
- Frontend redemption UI

### 📋 Planned
- Production deployment
- Multiple concurrent markets
- Price charts
- Trade history UI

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
