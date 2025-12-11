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

### Trades

```bash
# Get recent trades
GET /trades

# Get trades for market
GET /trades?marketId=abc123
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

Orders are matched using **price-time priority**:

1. **Price Priority**: Best price wins
   - Buy orders: Higher price = higher priority
   - Sell orders: Lower price = higher priority

2. **Time Priority**: For same price, earlier order wins
   - Based on `nonce` (timestamp in microseconds)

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

| File | Description |
|------|-------------|
| `OrderBook.ts` | Order book engine with price-time priority matching |
| `server.ts` | Hono REST API server |
| `websocket.ts` | WebSocket handler for real-time updates |
| `settlement.ts` | On-chain settlement integration |
| `types.ts` | TypeScript types and helpers |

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

## Future Improvements

- [ ] Persistent storage (SQLite/PostgreSQL)
- [ ] Order book snapshots for quick recovery
- [ ] Rate limiting per user
- [ ] Order size limits
- [ ] Fee collection
- [ ] WalletConnect integration for signing

