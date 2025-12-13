# BCH Prediction Market - Current State Report

**Last Updated:** December 14, 2025 (Secondary trading with covenants)  
**Status:** 🚧 In Development - Core functionality working on Chipnet  
**Network:** Chipnet (testnet)

---

## Executive Summary

The BCH Prediction Market is a decentralized prediction market platform using Bitcoin Cash CashTokens. The architecture has evolved from a "pre-mint" model to an **"on-the-fly minting"** approach where tokens are created at the time of the first complementary trade.

**Key Achievement:** Successfully activated a market with matching YES/NO orders, creating tokens on-chain and distributing them to buyers.

---

## Architecture Overview

### On-the-Fly Minting Model

Unlike the original pre-mint approach (1 billion tokens at genesis), tokens are now minted dynamically when the first complementary trade occurs:

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MARKET REGISTRATION (Off-chain)                   │
│  • Market registered with coordinator (pending status)               │
│  • Order book collects YES buy orders and NO buy orders              │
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
│  • Central Limit Order Book (CLOB) for YES/NO tokens                 │
│  • Users place limit/market orders                                   │
│  • Trades execute when orders match                                  │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    RESOLUTION & REDEMPTION                           │
│  • Oracle resolves market (YES or NO wins)                           │
│  • Winners redeem tokens for BCH from contract                       │
└─────────────────────────────────────────────────────────────────────┘
```

---

## System Components

### Backend Services

| Service | Port | Purpose | Status |
|---------|------|---------|--------|
| **Coordinator** | 3002 | Market registration, activation, wallet management | ✅ Working |
| **Order Book** | 3003 | Order matching, price discovery, trade execution | ✅ Working |
| **MongoDB** | 27027 | Market/trade persistence, price history | ✅ Working |

### Frontend

| Component | Purpose | Status |
|-----------|---------|--------|
| `Playground.tsx` | Main market browser and testing UI | ✅ Working |
| `MarketDetailPage.tsx` | Individual market view | ✅ Working |
| `TradeForm.tsx` | Order placement (buy/sell YES/NO) | ✅ Working |
| `OrderBook.tsx` | Live order book display | ✅ Working |
| `WalletConnect` | Wallet connection via WC v2 | ✅ Working |

### Smart Contracts

| Contract | Opcodes | Status |
|----------|---------|--------|
| `ConditionalTokensMVP.cash` | 141 | ✅ Deployed on Chipnet |
| `BuyOrder.cash` | ~120 | ✅ New - Covenant-locked buy orders |
| `SellOrder.cash` | ~120 | ✅ New - Covenant-locked sell orders |
| `TradeSettlement.cash` | ~180 | ✅ Reference - Atomic trade settlement |

### SDK

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Market creation, activation, token distribution | ✅ Working |
| `OrderCovenant.ts` | Covenant-locked order creation, fill, cancel | ✅ New |
| `types.ts` | TypeScript interfaces for orders, markets, tokens | ✅ Complete |
| `useOrderSigning.ts` | React hook for signing orders | ✅ Working |
| `walletconnect.ts` | WalletConnect v2 integration | ✅ Working |

---

## Economic Model (Chipnet Testing)

**Hardcoded for testing:**
- 1 BCH = $500 USD
- 1 share/token = $1 max payout
- Token scale: 100,000 smallest units = 1 token
- Price scale: 100,000,000 = $1.00

**Example trade:**
- Buy 1 YES share @ $0.90 → costs 180,000 sats (0.0018 BCH)
- Buy 1 NO share @ $0.10 → costs 20,000 sats (0.0002 BCH)
- Total collateral locked: 200,000 sats ($1.00)

---

## Database Schema

**Database:** MongoDB at `mongodb://10.0.0.114:27027/bchpredict`

### Markets Collection
```javascript
{
  _id: "market_xxx",           // Market ID as primary key
  question: string,
  status: "pending" | "active" | "resolved",
  yesCategory: string | null,
  noCategory: string | null,
  contractAddress: string | null,
  lastYesPrice: number | null,
  lastNoPrice: number | null,
  createdAt: number,           // Unix timestamp
  activatedAt: number | null
}
```

### Trades Collection
```javascript
{
  _id: ObjectId,
  marketId: string,
  side: "yes" | "no",
  price: number,               // 0.00-1.00
  amount: number,
  maker: string,
  taker: string | null,
  txHash: string | null,
  createdAt: number            // Unix timestamp
}
// Indexes: marketId, createdAt
```

### Orders Collection
```javascript
{
  _id: string,                 // Order ID (e.g., "pending_1234567890_abc123")
  marketId: string,
  side: "buy" | "sell",
  tokenType: "yes" | "no",
  amount: string,              // BigInt as string (raw units, TOKEN_SCALE=100,000)
  price: string,               // BigInt as string (raw units, PRICE_SCALE=100,000,000)
  maker: string,               // Maker address
  makerPk: string,             // Maker public key
  signature: string,           // Order signature
  nonce: string,               // Order nonce
  expiry: number,              // Expiry timestamp
  status: "open" | "filled" | "partial" | "cancelled" | "locking",
  filledAmount: string,        // Amount filled so far
  createdAt: number,           // Unix timestamp
  // Covenant-locked order fields (new)
  lockTxid: string | null,     // Covenant lock transaction ID
  lockVout: number | null,     // Covenant UTXO output index
  covenantAddress: string | null, // Covenant contract address
  covenantType: "buy" | "sell" | null // Type of covenant
}
// Indexes: marketId, maker, status, createdAt
```

**Note:** Orders are persisted to MongoDB and loaded on server restart. Only `open` orders are loaded into the live orderbook.

### Covenant-Locked Orders

Covenant-locked orders ensure trustless execution by locking funds in smart contracts:

```
┌─────────────────────────────────────────────────────────────────────┐
│  BUY ORDER COVENANT (BuyOrder.cash)                                 │
│  • User locks BCH in covenant                                       │
│  • Anyone can fill by providing tokens                              │
│  • Only maker can cancel                                            │
│  • Supports partial fills                                           │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│  SELL ORDER COVENANT (SellOrder.cash)                               │
│  • User locks tokens in covenant                                    │
│  • Anyone can fill by providing BCH                                 │
│  • Only maker can cancel                                            │
│  • Supports partial fills                                           │
└─────────────────────────────────────────────────────────────────────┘
```

**Status:** ✅ Fully tested on Chipnet - Create, Fill, and Cancel all working.

**Demo script:** `npm run demo:covenant` - Tests the full lifecycle of covenant orders.

### Secondary Trading with Covenants

For activated markets, users can create and fill covenant-locked orders:

```
┌─────────────────────────────────────────────────────────────────────┐
│  SECONDARY TRADING FLOW                                              │
│                                                                      │
│  1. Market is activated (has YES/NO token categories)               │
│  2. User creates limit order → covenant locks BCH or tokens         │
│  3. Order appears in "Fillable Orders" list                         │
│  4. Another user can fill the order trustlessly                     │
│  5. Fill transaction atomically swaps tokens ↔ BCH                  │
└─────────────────────────────────────────────────────────────────────┘
```

**Components:**
- `covenantService.ts` - Frontend utilities for covenant creation
- `OrderFillButton.tsx` - UI component for filling orders
- `FillableOrdersList.tsx` - List of fillable covenant orders
- `orderbook/server.ts` - `/markets/:id/fillable` and `/orders/:id/fill` endpoints

**Status:** ✅ Fully tested - 10/10 tests passing

**Test script:** `npm run test:secondary` - Full end-to-end secondary trading test

---

## API Endpoints

### Coordinator (port 3002)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/` | Health check |
| POST | `/markets/register` | Register new pending market |
| POST | `/markets/:id/activate` | Activate market (first trade) |
| GET | `/markets/:id` | Get market details |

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
| POST | `/orders` | Submit signed order |
| POST | `/orders/:id/fill` | Record covenant fill |
| POST | `/orders/:id/cancel-covenant` | Record covenant cancel |

---

## File Structure

```
bch-prediction-market/
├── contracts/
│   ├── ConditionalTokensMVP.cash    # Main smart contract
│   ├── BuyOrder.cash                # Covenant-locked buy orders (new)
│   ├── SellOrder.cash               # Covenant-locked sell orders (new)
│   └── TradeSettlement.cash         # Atomic trade settlement
├── artifacts/
│   ├── BuyOrder.json                # Compiled artifacts
│   └── SellOrder.json
├── src/
│   ├── sdk/
│   │   ├── MarketFactory.ts         # Market creation/activation
│   │   ├── OrderCovenant.ts         # Covenant order SDK (new)
│   │   └── types.ts                 # TypeScript interfaces
│   ├── coordinator/
│   │   └── server.ts                # Coordinator API server
│   ├── orderbook/
│   │   ├── server.ts                # Order book API server
│   │   ├── OrderBook.ts             # Order book logic
│   │   └── types.ts                 # Order book types
│   ├── db/
│   │   └── index.ts                 # MongoDB database module
│   ├── wallet/
│   │   ├── walletconnect.ts         # WalletConnect integration
│   │   └── useOrderSigning.ts       # Order signing hook
│   └── services/
│       ├── orderBookApi.ts          # Frontend API client
│       ├── coordinatorApi.ts        # Coordinator API client
│       └── covenantService.ts       # Covenant transaction utilities
├── components/
│   ├── TradeForm.tsx                # Order placement UI
│   ├── OrderBook.tsx                # Order book display
│   ├── MarketDetail.tsx             # Market detail view
│   ├── FillableOrdersList.tsx       # List of fillable covenant orders
│   └── OrderFillButton.tsx          # Button/modal to fill orders
├── pages/
│   ├── Playground.tsx               # Main testing UI
│   └── MarketDetailPage.tsx         # Market detail page
├── scripts/
│   ├── start-orderbook.ts           # Start order book server
│   ├── demo-covenant-orders.ts      # Demo: covenant order lifecycle
│   ├── test-secondary-trading.ts    # Test secondary trading flow
│   └── common.ts                    # Wallet utilities
└── CURRENT_STATE.md                 # This file
```

---

## Running the System

### Start Backend Services

```bash
# Terminal 1: Order Book Server
npm run orderbook

# Terminal 2: Coordinator Server
npm run coordinator
```

### Start Frontend

```bash
# Terminal 3: Vite Dev Server
npm run dev
```

### Run Tests

```bash
# Test secondary trading (end-to-end on chipnet)
npm run test:secondary

# Demo covenant order lifecycle
npm run demo:covenant
```

### Access
- Frontend: http://localhost:3000
- Coordinator API: http://localhost:3002
- Order Book API: http://localhost:3003

---

## Test Wallets (Chipnet)

| Wallet | Purpose | Address |
|--------|---------|---------|
| Coordinator | Market creation, token distribution | `bchtest:qr22waedklejd424gha7m9p7r8gth7e9dqmv53v2dg` |
| Alice | Testing user | Various |
| Bob | Testing user | Various |

**Faucet:** https://tbch.googol.cash/

---

## Known Issues / TODO

### Completed
- [x] Covenant-locked orders (BuyOrder.cash, SellOrder.cash)
- [x] OrderCovenant SDK for lock/fill/cancel operations
- [x] Demo script validating covenant functionality on chipnet
- [x] Secondary trading backend (fillable orders API, fill recording)
- [x] Frontend UI for fillable orders (FillableOrdersList, OrderFillButton)
- [x] Covenant service for frontend (covenantService.ts)

### In Progress
- [ ] WalletConnect integration for covenant transactions (requires bch_signTransaction)
- [ ] Market resolution flow
- [ ] Token redemption flow

### Future
- [ ] Multiple markets support in UI
- [ ] Trade history display
- [ ] Price charts with real data
- [ ] Production deployment

---

## Recent Changes (December 11-14, 2025)

1. **On-the-fly minting architecture** - Replaced pre-minting with dynamic token creation
2. **MongoDB database integration** - Persistent storage for markets and trades (migrated from SQLite)
3. **Last traded price display** - Shows prices after order book is empty
4. **Fixed BCH amount calculations** - Proper USD/BCH conversion for orders
5. **Order book UI improvements** - Correct token/price display formatting
6. **Order persistence** - Orders now persist in MongoDB and survive server restarts
7. **Covenant-locked orders** - BuyOrder.cash and SellOrder.cash contracts for trustless limit orders
8. **OrderCovenant SDK** - TypeScript SDK for creating, filling, and canceling covenant orders
9. **Demo script** - `demo-covenant-orders.ts` validates full covenant order lifecycle on chipnet
10. **Secondary trading backend** - Added `/markets/:id/fillable` and `/orders/:id/fill` endpoints
11. **Fillable orders UI** - FillableOrdersList and OrderFillButton components for viewing and filling covenant orders
12. **Covenant service** - Frontend utilities for building covenant transactions (covenantService.ts)

---

## Successful Market Activation Example

```
Market ID: market_mj3f8rwh_k03vt0
Question: "Is Tobias gay?"

Matching Orders:
- YES: 1 share @ $0.90 = 180,000 sats
- NO:  1 share @ $0.10 = 20,000 sats

Activation TX: 75e03f5c0cbfde10c2ef5a877e4491c4850a63bd703afbe6dcf0753b01e6e6b2
Contract: bchtest:p0dxt35kc239z2ak83vxc60682udnya7lr9q0dhvg009rnc95dzz5lgfrs0dx
YES Category: d5c12a11434f0a08baf2fd7c5e12abde1a31b44bd9e0516dabe7fb166c6e7e8b
NO Category: c8b04cbbaa39998db8089195b0cee97deedc8fb53c6525c5e2e5bc212f9b67c5
```

---

*Report generated: December 14, 2025*
