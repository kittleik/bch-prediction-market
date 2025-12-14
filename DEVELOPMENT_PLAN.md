# BCH Prediction Market - Development Plan

## Overview

This document outlines the development plan for a decentralized prediction market on Bitcoin Cash using CashTokens and CashScript smart contracts. The platform uses an **on-the-fly minting** architecture where tokens are created at the time of first trade.

**Last Updated:** December 13, 2025

---

## Current Status Summary

| Phase | Description | Status |
|-------|-------------|--------|
| 1 | Foundation & Core Contracts | ✅ Complete |
| 2 | Order Book & Trading | ✅ Complete |
| 3 | Frontend & Wallet | ✅ Complete |
| 4 | Database & Persistence | ✅ Complete |
| 5 | Covenant-Locked Orders | ✅ Complete |
| 6 | Market Resolution | ✅ Complete |
| 7 | Multi-Outcome Markets | ✅ Complete |
| 8 | Secondary Trading | 📋 Planned |
| 9 | Production & Security | 📋 Planned |

---

## Phase 1: Foundation & Core Contracts ✅ COMPLETE

### 1.1 Project Setup ✅

**Completed:**
- [x] TypeScript/Node.js project with ESM modules
- [x] CashScript compiler and SDK integration
- [x] Jest testing framework
- [x] Development environment (Chipnet testnet)
- [x] Project structure established

**Project Structure:**
```
bch-prediction-market/
├── contracts/                    # CashScript smart contracts
│   ├── ConditionalTokensMVP.cash # Core prediction market
│   ├── BuyOrder.cash             # Covenant-locked buy orders
│   └── SellOrder.cash            # Covenant-locked sell orders
├── artifacts/                    # Compiled contract artifacts
├── src/
│   ├── sdk/                      # TypeScript SDK
│   │   ├── MarketFactory.ts      # Market creation/activation
│   │   ├── OrderCovenant.ts      # Covenant order operations
│   │   └── types.ts              # Interfaces
│   ├── coordinator/              # Coordinator server
│   │   └── server.ts
│   ├── orderbook/                # Order book server
│   │   ├── server.ts
│   │   └── OrderBook.ts
│   ├── db/                       # Database module
│   │   └── index.ts              # MongoDB integration
│   ├── wallet/                   # Wallet integration
│   │   ├── walletconnect.ts
│   │   └── useOrderSigning.ts
│   └── services/                 # API clients
├── components/                   # React components
├── pages/                        # Next.js pages
├── scripts/                      # Utility scripts
│   ├── demo-covenant-orders.ts   # Covenant orders demo
│   └── test-market-resolution.ts # Resolution test suite
└── tests/                        # Test suites
```

### 1.2 Smart Contract (ConditionalTokensMVP) ✅

**Completed:**
- [x] Single unified contract for market management
- [x] YES/NO token minting via CashTokens
- [x] State stored in NFT commitment
- [x] Collateral locking mechanism
- [x] Deployed and tested on Chipnet

**Contract Features:**
```
Contract: ConditionalTokensMVP.cash
Opcodes: 141 (well under 201 limit)
Status: Deployed on Chipnet
```

**Key Functions:**
- Token genesis (YES/NO categories created atomically)
- Collateral locking (BCH locked 1:1 with share pairs)
- State management (via mutable NFT commitment)

### 1.3 Market Factory SDK ✅

**Completed:**
- [x] `MarketFactory.ts` - Market creation and activation
- [x] On-the-fly minting architecture
- [x] Atomic transaction building
- [x] UTXO management and selection
- [x] Token distribution to buyers

---

## Phase 2: Order Book & Trading ✅ COMPLETE

### 2.1 Order Matching Engine ✅

**Completed:**
- [x] Central Limit Order Book (CLOB) implementation
- [x] Price-time priority matching
- [x] Complementary order detection (YES + NO = activation)
- [x] Order validation and signature verification
- [x] Bid/ask aggregation

**Key Files:**
- `src/orderbook/OrderBook.ts` - Core order book logic
- `src/orderbook/server.ts` - HTTP API server

### 2.2 Coordinator Service ✅

**Completed:**
- [x] Market registration (off-chain pending markets)
- [x] Market activation trigger
- [x] Wallet management for coordinator
- [x] Communication with order book

### 2.3 API Endpoints ✅

**Coordinator API (port 3002):**
| Method | Endpoint | Status |
|--------|----------|--------|
| GET | `/` | ✅ Health check |
| POST | `/markets` | ✅ Register market |
| POST | `/markets/:id/activate` | ✅ Activate market |
| GET | `/markets/:id` | ✅ Market details |

**Order Book API (port 3003):**
| Method | Endpoint | Status |
|--------|----------|--------|
| GET | `/health` | ✅ Health check |
| GET | `/markets` | ✅ List markets |
| POST | `/markets` | ✅ Register market |
| GET | `/markets/:id/orderbook/:token` | ✅ Order book |
| GET | `/markets/:id/price` | ✅ Last traded price |
| POST | `/orders` | ✅ Submit order |
| DELETE | `/orders/:id` | ✅ Cancel order |

---

## Phase 3: Frontend & Wallet ✅ COMPLETE

### 3.1 React/Next.js Frontend ✅

**Completed:**
- [x] Market browser (Playground.tsx)
- [x] Market detail page
- [x] Order book display component
- [x] Trade form (buy/sell YES/NO)
- [x] Price display and formatting

### 3.2 Wallet Integration ✅

**Completed:**
- [x] WalletConnect v2 integration
- [x] Order signing hook (`useOrderSigning.ts`)
- [x] Address derivation and display
- [x] Transaction signing flow

---

## Phase 4: Database & Persistence ✅ COMPLETE

### 4.1 MongoDB Integration ✅

**Completed:**
- [x] Markets collection (metadata, status, prices)
- [x] Orders collection (persistent order storage)
- [x] Trades collection (executed trade history)
- [x] Order recovery on server restart
- [x] Indexes for performance

**Database:** `mongodb://10.0.0.114:27027/bchpredict`

---

## Phase 5: Covenant-Locked Orders ✅ COMPLETE

### 5.1 Smart Contracts ✅

**Completed:**
- [x] `BuyOrder.cash` - Covenant for trustless limit buy orders
- [x] `SellOrder.cash` - Covenant for trustless limit sell orders
- [x] Partial fill support in both contracts
- [x] Cancel function with maker signature verification
- [x] Compiled and deployed on Chipnet

### 5.2 SDK Integration ✅

**Completed:**
- [x] `OrderCovenant.ts` - SDK for covenant order operations
- [x] `createBuyOrder()` - Lock BCH in buy covenant
- [x] `createSellOrder()` - Lock tokens in sell covenant
- [x] `fillBuyOrder()` - Fill buy order with tokens
- [x] `fillSellOrder()` - Fill sell order with BCH
- [x] `cancelOrder()` - Maker cancels and reclaims funds

### 5.3 Database Schema ✅

**Completed:**
- [x] Extended orders collection with covenant fields
- [x] `lockTxid`, `lockVout`, `covenantAddress`, `covenantType`
- [x] Order status tracking for covenant lifecycle

### 5.4 Testing ✅

**Completed:**
- [x] Demo script: `scripts/demo-covenant-orders.ts`
- [x] Tested on Chipnet: Create, Fill, Cancel for both BuyOrder and SellOrder
- [x] Token category byte order handling (display vs actual format)

**Run demo:**
```bash
npm run demo:covenant          # Test fill flow (default)
npm run demo:covenant -- --cancel   # Test cancel flow
```

---

## Phase 6: Market Resolution ✅ COMPLETE

### 6.1 Oracle System ✅

**Status:** Implemented

**Completed:**
- [x] Oracle message format defined (blockHeight, outcome, marketId, oracleSig)
- [x] Oracle signature verification in contract (`checkDataSig()`)
- [x] Oracle service for outcome reporting
- [x] `resolve()` function in smart contract

**Oracle Message Format:**
```
bytes4 blockHeight    // Block when outcome determined
bytes1 outcome        // 0=NO wins, 1=YES wins
bytes32 marketId      // Market identifier
datasig oracleSig     // Oracle's signature
```

### 6.2 Resolution Flow ✅

**Completed:**
- [x] Resolution endpoint in coordinator (`POST /markets/:id/resolve`)
- [x] Contract state update on resolution (NFT commitment)
- [x] Market status update in database
- [x] Resolution test script (`npm run test:resolution`)

**Test Script Features:**
- Creates and activates fresh markets for testing
- Verifies pre-resolution state (unresolved)
- Calls resolution with oracle signature
- Verifies post-resolution state on-chain
- **All 8/8 tests passing on Chipnet**

### 6.3 Token Redemption ✅

**Status:** Fully implemented and tested

**Completed:**
- [x] `redeem()` function in contract
- [x] Redemption endpoint in coordinator (`POST /markets/:id/redeem`)
- [x] Token address format handling (P2PKH token addresses preserved)
- [x] End-to-end redemption testing (winning tokens → BCH)

**Remaining Tasks:**
- [ ] Frontend redemption UI

---

## Phase 7: Multi-Outcome Markets ✅ COMPLETE

### 7.1 Overview

Multi-outcome markets allow grouping multiple mutually exclusive outcomes under a single event (e.g., football match with Home Win / Draw / Away Win). Key features:

- **Atomic Resolution:** Single oracle signature resolves all outcomes
- **Probability Sums:** All outcome probabilities should sum to ~100%
- **Arbitrage Detection:** UI shows when arbitrage opportunities exist
- **Shared Contract:** One contract holds collateral for all outcomes

### 7.2 Smart Contract ✅

**Contract:** `MultiOutcomeMarket.cash`

**Parameters:**
- `bytes32 eventId` - Unique event identifier
- `int numOutcomes` - Number of outcomes (2-10)
- `pubkey oraclePk` - Oracle public key
- `int minResolutionBlock` - Minimum block for resolution

**State (38 bytes):**
- `resolved` (1 byte) - 0x00 = active, 0x01 = resolved
- `winningOutcome` (1 byte) - Index of winner (0-9)
- `resolutionBlock` (4 bytes) - Block height when resolved
- `winningCategory` (32 bytes) - Token category of winner

**Functions:**
- `deposit(amount)` - Add BCH collateral
- `resolve(oracleSig, oracleMessage, winningCategory)` - Resolve event
- `redeem(amount)` - Redeem winning tokens for BCH

### 7.3 Database Schema ✅

**Event Collection:**
```typescript
interface Event {
  id: string;
  name: string;
  description: string;
  outcomes: string[];
  market_ids: string[];
  oracle_pk: string;
  min_resolution_block: number;
  status: 'pending' | 'active' | 'resolved';
  winning_outcome: number | null;
  contract_address: string | null;
  created_at: number;
  activated_at: number | null;
  resolved_at: number | null;
  resolution_txid: string | null;
}
```

**Extended Market Fields:**
- `event_id` - Reference to parent event
- `outcome_index` - Position in event (0, 1, 2...)
- `outcome_name` - Human-readable name

### 7.4 SDK Classes ✅

**Types (`src/sdk/types.ts`):**
- `EventStatus` - Pending, Active, Resolved
- `OutcomeDefinition` - Index, name, tokenCategory
- `PendingEvent` / `ActiveEvent` / `ResolvedEvent`
- `CreateEventParams` / `OutcomeOrder`
- `EventProbabilities` - Arbitrage detection

**EventFactory (`src/sdk/EventFactory.ts`):**
```typescript
class EventFactory {
  createEvent(params): PendingEvent;
  activateEvent(event, orders): Promise<ActiveEvent>;
  resolveEvent(event, params): Promise<ResolveEventResult>;
  redeemWinningTokens(event, wallet, amount): Promise<TxResult>;
  calculateProbabilities(event, prices): EventProbabilities;
}
```

### 7.5 API Endpoints ✅

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/events` | Create multi-outcome event |
| GET | `/events` | List all events |
| GET | `/events/:id` | Get event details |
| POST | `/events/:id/activate` | Activate with first trades |
| POST | `/events/:id/resolve` | Resolve with winning outcome |
| GET | `/events/:id/probabilities` | Get implied probabilities |

### 7.6 Frontend Components ✅

| Component | Description |
|-----------|-------------|
| `EventCard.tsx` | Displays event with all outcomes |
| `EventDetail.tsx` | Full event view with order books |
| `CreateEventModal.tsx` | Form to create multi-outcome event |
| `ProbabilityIndicator.tsx` | Shows probability sum (green/red) |

### 7.7 Testing ✅

**Test Script:** `scripts/test-multi-outcome.ts`

**Test Coverage:**
1. Create 3-outcome event (Home/Draw/Away)
2. Activate event with initial orders
3. Verify token categories created
4. Check probability calculations
5. Resolve event with winning outcome
6. Verify all markets updated
7. Check contract state on-chain

**Run:** `npm run test:multi-outcome`

---

## Phase 8: Secondary Trading 📋 PLANNED

### 8.1 Post-Activation Trading

**Current State:** Market activation works, but secondary trading (after first trade) is not yet implemented.

**Tasks:**
- [ ] Token-to-token swaps in order book
- [ ] Seller order support (selling existing tokens)
- [ ] Atomic swap settlement
- [ ] Price discovery continuation

### 8.2 Trade Settlement

**Tasks:**
- [ ] On-chain trade execution
- [ ] Buyer pays BCH, receives tokens
- [ ] Seller provides tokens, receives BCH
- [ ] Fee collection (optional)

---

## Phase 9: Production & Security 📋 PLANNED

### 9.1 Security Audit

**Tasks:**
- [ ] Smart contract audit
- [ ] API security review
- [ ] Penetration testing
- [ ] Bug bounty program

### 9.2 Production Deployment

**Tasks:**
- [ ] Mainnet contract deployment
- [ ] Production database setup
- [ ] SSL/TLS configuration
- [ ] Monitoring and alerting
- [ ] Backup and recovery procedures

### 9.3 Documentation

**Tasks:**
- [ ] API documentation
- [ ] User guide
- [ ] Developer documentation
- [ ] Contract verification

---

## Steps to Complete the Project

### Immediate Next Steps (Priority Order)

#### Step 1: Market Resolution (1-2 weeks)

1. **Update Smart Contract**
   - Add `resolve(datasig oracleSig, bytes oracleMessage)` function
   - Verify oracle signature with `checkDataSig()`
   - Update NFT commitment with outcome
   - Emit resolution in OP_RETURN

2. **Create Oracle Service**
```typescript
   // src/services/oracle/OracleService.ts
   class OracleService {
     signOutcome(marketId: string, outcome: 0 | 1): SignedOutcome;
     submitResolution(marketId: string, signature: Uint8Array): TxId;
   }
   ```

3. **Add Resolution Endpoints**
   - `POST /markets/:id/resolve` - Submit oracle resolution
   - `GET /markets/:id/status` - Check resolution status

#### Step 2: Token Redemption (1 week)

1. **Update Smart Contract**
   - Add `redeem(int amount)` function
   - Verify market is resolved
   - Release BCH to winning token holders
   - Burn redeemed tokens

2. **Add Redemption Endpoints**
   - `POST /markets/:id/redeem` - Redeem winning tokens
   - Frontend button to redeem positions

#### Step 3: Secondary Trading (2-3 weeks)

1. **Update Order Book**
   - Support SELL orders (user has tokens, wants BCH)
   - Match BUY orders with SELL orders
   - Calculate settlement amounts

2. **Implement Trade Settlement**
   - Create settlement transaction builder
   - Atomic swap: tokens ↔ BCH
   - Update order status after settlement

3. **Update Frontend**
   - Show user's token balances
   - Enable selling existing positions
   - Display trade history

#### Step 4: Testing & Polish (1-2 weeks)

1. **Comprehensive Testing**
   - Full market lifecycle test
   - Edge cases (partial fills, cancellations)
   - Concurrent order handling

2. **UI/UX Improvements**
   - Better error messages
   - Loading states
   - Transaction confirmations

#### Step 5: Production Preparation (2-3 weeks)

1. **Security**
   - Code review
   - Contract audit
   - Rate limiting

2. **Infrastructure**
   - Production MongoDB
   - HTTPS/SSL
   - Monitoring

---

## Economic Model

**Constants (Chipnet Testing):**
```typescript
const BCH_PRICE_USD = 500;        // 1 BCH = $500
const TOKEN_SCALE = 100000;       // 100,000 raw = 1 share
const PRICE_SCALE = 100000000;    // 100,000,000 = $1.00
```

**Example:**
- 10 YES shares @ $0.65 = $6.50 = 1,300,000 sats
- 10 NO shares @ $0.35 = $3.50 = 700,000 sats
- Total collateral: 2,000,000 sats ($10.00)

**Resolution:**
- YES wins → YES holders redeem $1.00 per share
- NO wins → NO holders redeem $1.00 per share
- Losing tokens worth $0.00

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                     FRONTEND (Next.js/React)                     │
│  ┌─────────────┐  ┌─────────────┐  ┌────────────────────────┐   │
│  │ Playground  │  │ TradeForm   │  │ WalletConnect v2       │   │
│  │ MarketList  │  │ OrderBook   │  │ Order Signing          │   │
│  └─────────────┘  └─────────────┘  └────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     BACKEND SERVICES                             │
│  ┌──────────────────┐        ┌──────────────────────────────┐   │
│  │ Coordinator:3002 │        │ Order Book:3003              │   │
│  │ - Market creation│        │ - CLOB matching              │   │
│  │ - Activation     │◄──────►│ - Order management           │   │
│  │ - Resolution     │        │ - Price discovery            │   │
│  └──────────────────┘        └──────────────────────────────┘   │
│                                        │                         │
│                              ┌─────────▼─────────┐              │
│                              │ MongoDB:27027     │              │
│                              │ - Markets         │              │
│                              │ - Orders          │              │
│                              │ - Trades          │              │
│                              └───────────────────┘              │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   BITCOIN CASH (Chipnet)                         │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │              ConditionalTokensMVP.cash                      │ │
│  │  - Token genesis (YES/NO categories)                        │ │
│  │  - Collateral locking                                       │ │
│  │  - State in NFT commitment                                  │ │
│  │  - Resolution (TODO)                                        │ │
│  │  - Redemption (TODO)                                        │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                      CashTokens                             │ │
│  │  YES Tokens (Fungible)  │  NO Tokens (Fungible)            │ │
│  │  State NFT (Mutable)    │  Minting NFTs                    │ │
│  └────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

---

## Completed Milestones

| Date | Milestone |
|------|-----------|
| Dec 11, 2025 | On-the-fly minting architecture implemented |
| Dec 11, 2025 | First market activated on Chipnet |
| Dec 12, 2025 | MongoDB integration (replaced SQLite) |
| Dec 12, 2025 | Last traded price tracking |
| Dec 13, 2025 | Order persistence (survives restarts) |
| Dec 13, 2025 | Covenant-locked orders (BuyOrder + SellOrder) tested on Chipnet |
| Dec 11, 2025 | Market resolution with oracle signatures tested on Chipnet |
| Dec 11, 2025 | Resolution test script added (`npm run test:resolution`) |
| Dec 11, 2025 | Token redemption fully working (8/8 tests passing) |
| Dec 11, 2025 | Full market lifecycle tested: create → activate → trade → resolve → redeem |
| Dec 14, 2025 | Multi-outcome markets implemented |
| Dec 14, 2025 | `MultiOutcomeMarket.cash` smart contract deployed |
| Dec 14, 2025 | EventFactory SDK class added |
| Dec 14, 2025 | `/events` API endpoints added to coordinator |
| Dec 14, 2025 | Frontend components: EventCard, EventDetail, CreateEventModal, ProbabilityIndicator |
| Dec 14, 2025 | Multi-outcome test script added (`npm run test:multi-outcome`) |

---

## Risk Mitigation

| Risk | Status | Mitigation |
|------|--------|------------|
| Smart contract bugs | 🟡 Partial | Testing on Chipnet; audit needed |
| Oracle manipulation | 🔴 Not addressed | Multi-oracle consensus planned |
| Front-running | 🟢 Mitigated | Off-chain matching |
| Data loss | 🟢 Mitigated | MongoDB persistence |
| Replay attacks | 🟢 Mitigated | Nonce-based orders |

---

## Technology Stack

| Component | Technology |
|-----------|------------|
| Smart Contracts | CashScript 0.12.0 |
| Backend | Bun/Node.js, Hono |
| Frontend | Next.js, React, TypeScript |
| Database | MongoDB |
| Wallet | WalletConnect v2 |
| Blockchain | Bitcoin Cash (Chipnet) |
| Tokens | CashTokens (Fungible + NFT) |

---

*Last Updated: December 14, 2025*
