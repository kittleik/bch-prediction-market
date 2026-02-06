# BCH Prediction Market - Order Book Service

In-memory Central Limit Order Book (CLOB) with REST API and WebSocket support.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Order Book Server                         │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐  │
│  │   REST API   │    │  WebSocket   │    │  Settlement  │  │
│  │    (Hono)    │    │   Handler    │    │   Service    │  │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘  │
│         │                   │                   │           │
│         └───────────┬───────┴───────────────────┘           │
│                     │                                        │
│              ┌──────▼──────┐                                │
│              │  Order Book │                                │
│              │   Manager   │                                │
│              └──────┬──────┘                                │
│                     │                                        │
│         ┌───────────┼───────────┐                           │
│         │           │           │                           │
│    ┌────▼────┐ ┌────▼────┐ ┌────▼────┐                     │
│    │ Market1 │ │ Market2 │ │ Market3 │                     │
│    │ YES/NO  │ │ YES/NO  │ │ YES/NO  │                     │
│    └─────────┘ └─────────┘ └─────────┘                     │
│                                                              │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
                    Bitcoin Cash (Chipnet)
```

## Quick Start

```bash
# Start the order book server
npm run orderbook

# Run the demo
npm run demo:orderbook
```

## REST API

### Markets

```bash
# List all markets
GET /markets

# Register a new market
POST /markets
{
  "marketId": "abc123",
  "contractAddress": "bchtest:p...",
  "yesCategory": "...",
  "noCategory": "..."
}

# Get market details + order book
GET /markets/:id

# Get order book for specific token
GET /markets/:id/orderbook/YES
GET /markets/:id/orderbook/NO
```

### Orders

```bash
# Submit signed order
POST /orders
{
  "marketId": "abc123",
  "side": 0,           # 0 = SELL, 1 = BUY
  "tokenType": "YES",
  "amount": "100",
  "price": "60",
  "nonce": "123456789",
  "expiry": 300000,
  "makerPk": "02...",
  "maker": "bchtest:z...",
  "signature": "..."
}

# Get order status
GET /orders/:id

# Cancel order
DELETE /orders/:id

# Get orders by maker
GET /orders?maker=bchtest:z...
```

### Intent-Based Orders (Atomic Lock+Submit)

The intent flow eliminates the maker/taker fee race condition by reserving an orderbook slot before the user locks their covenant on-chain.

```bash
# Step 1: Create intent (reserves slot, determines fee type)
POST /orders/intent
{
  "marketId": "abc123",
  "side": "buy",
  "tokenType": "yes",
  "amount": "1000000",
  "price": "55000000",
  "maker": "bchtest:z...",
  "makerPk": "02..."
}
# Response: { intentId, feeType, requiredMusd, expiresAt }

# Step 2: Lock covenant on-chain (user approves in wallet)
# → Uses feeType and requiredMusd from step 1

# Step 3: Confirm intent with covenant proof
PUT /orders/intent/:intentId/confirm
{
  "lockTxid": "abc123...",
  "lockVout": 0,
  "covenantAddress": "bchtest:p...",
  "covenantType": "buy",
  "makerPkh": "...",
  "covenantTokenCategory": "...",
  "signature": "...",
  "nonce": "123456789",
  "expiry": 1699999999
}
# Response: { orderId, status, mintingMatches }
```

**Intent Lifecycle:**
- Intents expire after 5 minutes (TTL)
- Background cleanup runs every 60 seconds
- Intents are visible to fee checks (prevents race) but NOT matchable
- The legacy `POST /orders` flow still works for backward compatibility

### Trades

```bash
# Get recent trades
GET /trades

# Get trades for market
GET /trades?marketId=abc123
```

### Price History

```bash
# Get price history for charting
GET /markets/:id/price-history

# With custom bucket size and limit
GET /markets/:id/price-history?bucket=60&limit=168

# Response format:
[
  {
    "timestamp": "2025-12-24T12:00:00.000Z",
    "yesPrice": 0.52,   // 52% probability
    "noPrice": 0.48     // 48% probability
  }
]
```

### Secondary Trading (Covenant Orders)

Covenant-locked orders enable trustless trading where funds are locked on-chain:

```bash
# Submit covenant-locked order
POST /orders
{
  "marketId": "abc123",
  "side": "SELL",
  "tokenType": "YES",
  "amount": "10000",
  "price": "50000000",
  "nonce": "123456789",
  "expiry": 1699999999,
  "makerPk": "02...",
  "maker": "bchtest:z...",
  "signature": "...",
  # Covenant metadata
  "lockTxid": "abc123...",
  "lockVout": 0,
  "covenantAddress": "bchtest:p..."
}

# Get fillable covenant orders
GET /markets/:id/fillable
GET /markets/:id/fillable?tokenType=YES

# Find matching covenant order pairs
GET /markets/:id/matches
GET /markets/:id/matches?tokenType=YES

# Request settlement info for matched orders
POST /markets/:id/settle
{
  "buyOrderId": "...",
  "sellOrderId": "...",
  "fillAmount": "10000"
}

# Record fill execution (after on-chain TX)
POST /orders/:id/fill
{
  "fillAmount": "10000",
  "bchAmount": "10000",
  "taker": "bchtest:z...",
  "txid": "..."
}

# Record covenant cancellation
POST /orders/:id/cancel-covenant
{
  "txid": "..."
}
```

## WebSocket

Connect to `ws://localhost:3000` and send/receive JSON messages.

### Subscribe

```json
{
  "type": "subscribe",
  "payload": {
    "marketId": "abc123",
    "channels": ["orderbook", "trades", "orders"],
    "userAddress": "bchtest:z..."
  }
}
```

### Events

```json
// Order book update
{
  "type": "orderbook:update",
  "payload": {
    "marketId": "abc123",
    "tokenType": "YES",
    "bids": [{"price": "55", "quantity": "100", "orderCount": 2}],
    "asks": [{"price": "60", "quantity": "50", "orderCount": 1}]
  }
}

// Trade executed
{
  "type": "trade:executed",
  "payload": {
    "id": "trade-123",
    "marketId": "abc123",
    "tokenType": "YES",
    "price": "58",
    "amount": "100",
    "bchAmount": "5800",
    "txid": "..."
  }
}

// Match pending
{
  "type": "match:pending",
  "payload": {
    "id": "match-123",
    "fillAmount": "100",
    "bchAmount": "5800",
    "expiresAt": "2024-..."
  }
}
```

## Matching Rules

### Active Markets (Secondary Trading)

Orders are matched using **price-time priority**:

1. **Price Priority**: Best price wins
   - Buy orders: Higher price = higher priority
   - Sell orders: Lower price = higher priority

2. **Time Priority**: For same price, earlier order wins
   - Based on `nonce` (timestamp in microseconds)

### Pending Markets (Initial Activation)

For markets awaiting their first trade (activation), complementary orders must have prices that sum to **at least** $1.00:

**Covenant Requirements:**
- All orders for pending markets **MUST** lock MUSD in a `MintingOrder` covenant
- Orders without covenant proof are rejected with `COVENANT_REQUIRED` error
- Prevents "ghost orders" - all orders are backed by real, on-chain funds

**Matching Rules:**
1. **Prices Sum to ≥ $1.00**: `yesPrice + noPrice >= 100,000,000` (PRICE_SCALE)
2. **Price Improvement (FIFO)**: When sum > $1.00, first-in order keeps their price, later order gets improvement
3. **Partial Fills Supported**: Orders don't need equal amounts - matches use the minimum available
4. **Multi-Order Aggregation**: Multiple orders at the same price level are combined

```
✅ Match: YES @ $0.65 + NO @ $0.35 = $1.00 (exact)
✅ Match: YES @ $0.65 + NO @ $0.40 = $1.05 (with price improvement!)
❌ No Match: YES @ $0.55 + NO @ $0.40 = $0.95 (under $1.00)
```

**Price Improvement Example (FIFO):**
```
Orders (in time order):
  T1: YES buy: 100 shares @ $0.65 (first)
  T2: NO buy:  100 shares @ $0.40 (second)

Sum: $0.65 + $0.40 = $1.05 (surplus of $0.05)

Execution (FIFO - first order keeps their price):
  → YES executes at $0.65 (their limit price)
  → NO executes at $0.35 (gets $0.05 price improvement!)
  
Result: Both pay total of $1.00 per share (1:1 collateral maintained)
```

**Partial Fill Example:**
```
Orders:
  YES buy: 200 shares @ $0.60
  NO buy:  100 shares @ $0.40

Match: 100 shares (minimum of both sides)
  → 100 YES + 100 NO tokens minted and distributed
  → Remaining: YES buy: 100 shares @ $0.60 (migrated to active market)
```

**Multi-Order Aggregation Example:**
```
Orders:
  YES buy: 2 orders × 100 shares @ $0.60 (200 total)
  NO buy:  1 order × 150 shares @ $0.40

Match: 150 shares (aggregated YES = 200, NO = 150, min = 150)
  → 150 YES + 150 NO tokens minted and distributed
  → Order fills (FIFO): YES order 1 fully, YES order 2 partial (50 filled)
  → Remaining: YES buy: 50 shares @ $0.60 (migrated to active market)
```

This ensures **1:1 collateral** - every winning token can be redeemed for exactly 1 MUSD.

### Maker/Taker Fee Determination

Fees are determined at intent creation time using FIFO (First-In-First-Out):
- **Maker (0.5%)**: First order placed — provides liquidity
- **Taker (1.5%)**: Order that triggers a match — removes liquidity

The intent flow guarantees the fee type by reserving the slot before covenant locking:
```
User A: POST /orders/intent (YES @ $0.55) → maker (no matching orders exist)
User B: POST /orders/intent (NO @ $0.45)  → taker (sees A's intent)
Both lock exact MUSD amounts, no race condition possible.
```

### Example

```
Initial Order Book (YES):
  Asks: 100 @ 55, 100 @ 58, 100 @ 60
  Bids: (empty)

Bob places: BUY 150 @ 60

Matching:
  1. Fills 100 @ 55 (best ask)
  2. Fills 50 @ 58 (next best)
  
Result:
  Bob receives: 150 YES tokens
  Pays: 100×55 + 50×58 = 8400 sats
```

## Files

```
src/orderbook/
├── server.ts           # App setup + route mounting (~170 lines)
├── state.ts            # Shared state with getters
├── types.ts            # TypeScript types and helpers
├── OrderBook.ts        # Order book engine with price-time priority matching
├── settlement.ts       # On-chain settlement integration
├── websocket.ts        # WebSocket handler for real-time updates
├── index.ts            # Re-exports
├── routes/
│   ├── health.ts       # GET /health
│   ├── markets.ts      # Market info, orderbook, price endpoints
│   ├── orders.ts       # Order submission and management
│   ├── trades.ts       # Trade history and match settlement
│   └── covenant.ts     # Covenant fill/cancel operations
└── helpers/
    ├── validation.ts   # Covenant UTXO validation
    ├── matching.ts     # Cross-book order matching
    ├── loaders.ts      # DB loading on startup
    ├── activation.ts   # Market activation logic
    ├── distribution.ts # Token distribution
    └── broadcast.ts    # WebSocket broadcasts
```

| File | Description |
|------|-------------|
| `server.ts` | Hono REST API server with route mounting |
| `state.ts` | Shared state: orderBookManager, pendingMatches, marketStatus |
| `types.ts` | TypeScript types, interfaces, and serialization helpers |
| `OrderBook.ts` | Order book engine with price-time priority matching |
| `routes/*.ts` | Modular route handlers for each endpoint group |
| `helpers/*.ts` | Reusable business logic extracted from routes |

## Development

The order book is designed to be modular:

```typescript
import { OrderBookManager, settleMatchSimple } from '../src/orderbook';

// Create manager
const manager = new OrderBookManager();

// Register market
manager.registerMarket(marketId, address, yesCategory, noCategory);

// Submit order
const result = manager.submitOrder(marketId, order);

// Handle matches
for (const match of result.matches) {
  await settleMatchSimple(market, match, sellerWallet, buyerWallet);
}
```

## Secondary Trading Architecture

```
┌─────────────┐      ┌─────────────┐
│   Alice     │      │    Bob      │
│  (Seller)   │      │   (Buyer)   │
└──────┬──────┘      └──────┬──────┘
       │                    │
       │ Lock tokens        │ Lock BCH
       ▼                    ▼
┌─────────────┐      ┌─────────────┐
│ SellOrder   │      │  BuyOrder   │
│  Covenant   │      │  Covenant   │
└──────┬──────┘      └──────┬──────┘
       │                    │
       └────────┬───────────┘
                │
                ▼
        ┌───────────────┐
        │   Order Book  │
        │   (matches)   │
        └───────┬───────┘
                │
                ▼
        ┌───────────────┐
        │    Settler    │
        │ (atomic swap) │
        └───────┬───────┘
                │
                ▼
        ┌───────────────┐
        │   Blockchain  │
        │  BCH → Alice  │
        │ Tokens → Bob  │
        └───────────────┘
```

## Future Improvements

- [ ] Order book snapshots for quick recovery
- [ ] Rate limiting per user
- [ ] Order size limits
- [ ] Fee collection for settlers
- [ ] WalletConnect integration for signing
- [x] MongoDB persistence
- [x] Covenant-locked order support
- [x] Secondary trading with atomic swaps
- [x] Partial fills for market activation
- [x] Multi-order aggregation at same price level
- [x] Automatic order migration post-activation
- [x] MintingOrder covenants for pending markets (prevents ghost orders)
- [x] MintingOrder cancel flow (users reclaim MUSD)
- [x] Price history API endpoint for charts
- [x] Top holders endpoint
- [x] Intent-based atomic lock+submit (eliminates fee race condition)
- [x] Maker/taker fee enforcement (0.5% / 1.5%)

