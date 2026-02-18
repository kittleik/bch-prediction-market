# BCH Prediction Market - Coordinator Service

Backend service that manages market lifecycle, token minting, and resolution with coordinator credentials.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Coordinator Server                        │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐  │
│  │   REST API   │    │   Market     │    │   Token      │  │
│  │    (Hono)    │    │   Registry   │    │  Management  │  │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘  │
│         │                   │                   │           │
│         └───────────────────┴───────────────────┘           │
│                             │                                │
│              ┌──────────────┴──────────────┐                │
│              │      Coordinator Wallet      │                │
│              │  (Holds pre-minted tokens)   │                │
│              └──────────────┬──────────────┘                │
│                             │                                │
└─────────────────────────────┼────────────────────────────────┘
                              │
                              ▼
                    Bitcoin Cash (Chipnet)
```

## Quick Start

```bash
# Start the coordinator server
npm run coordinator

# Server runs on port 3002
curl http://localhost:3002/
```

## Instant Pre-Mint Architecture

Markets are created instantly with pre-minted tokens:

1. **Market Creation**: POST /markets creates market with 1B YES + 1B NO tokens
2. **Token Custody**: All tokens held by coordinator initially
3. **Distribution**: Tokens distributed when orders are matched
4. **Cross-Book Matching**: YES BUY + NO BUY triggers token distribution

```
User A: BUY 100 YES @ $0.60  ─┐
                              ├─► Cross-book match
User B: BUY 100 NO  @ $0.40  ─┘
                              │
                              ▼
              ┌─────────────────────────────┐
              │  Coordinator distributes:   │
              │  - 100 YES tokens → User A  │
              │  - 100 NO tokens  → User B  │
              │  - Collects $1.00 MUSD      │
              └─────────────────────────────┘
```

**Fee Collection:** Each distribution collects maker fees (0.5%) and taker fees (1.5%) as separate MUSD outputs to the fee wallet. Fee type is pre-determined by the orderbook's intent system before covenant locking.

## REST API

### Health & Info

```bash
GET  /                  # Health check
GET  /config            # Server configuration
GET  /coordinator       # Coordinator wallet info
GET  /fee-wallet        # Fee wallet address and balance
```

### Binary Markets

```bash
# Market CRUD
GET  /markets                    # List all markets
POST /markets                    # Create new market
GET  /markets/:id                # Get market details
PATCH /markets/:id               # Update off-chain metadata (category, description, etc.)

# Market Actions
POST /markets/:id/activate       # Activate market (first trade)
POST /markets/:id/resolve        # Resolve market (oracle)
POST /markets/:id/redeem         # Redeem winning tokens for MUSD

# Token Operations
POST /markets/:id/mint           # Mint additional tokens
POST /markets/:id/distribute     # Distribute tokens to user
POST /markets/:id/transfer       # Transfer existing tokens
GET  /markets/:id/supply         # Get coordinator token supply
```

### Multi-Outcome Events

```bash
# Event CRUD
GET  /events                     # List all events
POST /events                     # Create multi-outcome event
GET  /events/:id                 # Get event details

# Event Actions
POST /events/:id/activate        # Activate event
POST /events/:id/resolve         # Resolve with winning outcome
POST /events/:id/redeem          # Redeem winning tokens
GET  /events/:id/probabilities   # Get implied probabilities
```

### Linked Binary Markets

Multi-outcome support using linked binary markets:

```bash
GET  /linked-markets             # List linked market groups
POST /linked-markets             # Create linked market group
GET  /linked-markets/:id         # Get group details
POST /linked-markets/:id/resolve # Resolve all linked markets
```

### Orders

```bash
GET  /orders                     # List all orders
GET  /orders/:id                 # Get order details
POST /orders/:id/cancel          # Cancel order
```

### Sports API (Oracle Database)

Proxies match data from the separate `oracle_sports_db` MongoDB for creating markets from real sports fixtures.

```bash
GET  /sports-api/matches         # List upcoming matches
     ?sportKey=soccer_epl        # Optional: filter by sport
     ?includeAll=true            # Optional: include past/completed matches
```

### Trading Simulator

Automated chipnet testing infrastructure. Runs real transactions with programmatic agents.

```bash
GET  /simulator/scenarios            # List available scenarios
POST /simulator/start                # Start a scenario (body: { scenarioId, config? })
POST /simulator/stop                 # Stop running scenario
GET  /simulator/status               # Get engine status + live logs
GET  /simulator/results/:runId       # Get full results for a run
GET  /simulator/history              # Past run summaries
```

See [src/simulator/README.md](../simulator/README.md) for scenario details.

### Faucet (Testing)

Get test MUSD tokens for development:

```bash
POST /faucet/claim               # Claim 1000 tMUSD
     Body: { "recipientAddress": "bchtest:zq..." }
     Response: { success, txid, amount, recipient }

GET  /faucet/balance             # Check faucet balance
     Response: { balanceRaw, balanceFormatted, claimsAvailable }
```

**Notes:**
- No rate limiting (for local testing simplicity)
- Automatically converts regular addresses to token addresses
- Returns error codes: `INVALID_ADDRESS`, `INSUFFICIENT_MUSD`, `INSUFFICIENT_BCH`

## Market Types

### Binary Markets (YES/NO)

Standard prediction market with two outcomes:

```json
{
  "question": "Will BTC reach $100k by end of 2025?",
  "oraclePk": "02...",
  "minResolutionBlock": 1000000
}
```

### Multi-Outcome Events

Multiple mutually exclusive outcomes:

```json
{
  "name": "2024 US Presidential Election",
  "description": "Who will win?",
  "outcomes": ["Biden", "Trump", "Other"],
  "oraclePk": "02..."
}
```

### Linked Binary Markets

Each outcome becomes its own binary market:

```
Election Event with 3 outcomes:
├── Market 1: "Does Biden win?" (YES/NO)
├── Market 2: "Does Trump win?" (YES/NO)
└── Market 3: "Does Other win?" (YES/NO)
```

**Benefits:**
- Reuses proven ConditionalTokensMVP contract
- Each market has independent 1:1 collateral
- Arbitrage keeps prices balanced (sum → 1.0)

## Files

```
src/coordinator/
├── server.ts           # App setup + route mounting (~185 lines)
├── types.ts            # StoredMarket, StoredEvent, LinkedMarkets
├── state.ts            # In-memory registries with getters
├── utils.ts            # Utility functions (reverseBytesHex, etc.)
├── index.ts            # Re-exports
└── routes/
    ├── health.ts       # GET /, /config, /coordinator
    ├── markets.ts      # Market CRUD operations
    ├── marketActions.ts # Activate, resolve, redeem, mint, distribute
    ├── events.ts       # Multi-outcome event endpoints
    ├── linkedMarkets.ts # Linked binary market groups
    ├── orders.ts       # Order management
    ├── faucet.ts       # Test MUSD faucet (POST /claim, GET /balance)
    └── sportsApi.ts    # Oracle sports DB proxy (GET /sports-api/matches)

src/simulator/
├── engine.ts           # Simulator orchestrator (agent lifecycle, scenario execution)
├── agent.ts            # TradingAgent (HD wallet, order placement, balance tracking)
├── routes.ts           # Hono API routes (start, stop, status, results, history)
├── types.ts            # TypeScript interfaces (ScenarioContext, SimulatorRun)
├── logger.ts           # Structured logging with levels and txid tracking
└── scenarios/
    ├── index.ts        # Scenario registry
    ├── crossBookBasic.ts
    ├── priceImprovement.ts
    ├── orderCancellation.ts
    ├── secondaryTrading.ts
    ├── marketOrders.ts
    ├── fullLifecycle.ts
    ├── stressTest.ts
    └── multiOutcome.ts
```

| File | Description |
|------|-------------|
| `server.ts` | Hono REST API server with route mounting |
| `types.ts` | TypeScript interfaces for markets, events, linked markets |
| `state.ts` | In-memory registries (marketRegistry, eventRegistry) |
| `utils.ts` | Helper functions for byte conversion, orderbook registration |
| `routes/*.ts` | Modular route handlers for each endpoint group |
| `routes/faucet.ts` | Test MUSD faucet for development |

## Configuration

The coordinator uses credentials from `scripts/common.ts`:

```typescript
// Coordinator wallet (holds tokens, executes distributions)
coordinator.address  // bchtest:z...
coordinator.publicKey
coordinator.privateKey

// Oracle (signs resolutions)
oracle.address
oracle.publicKey
```

## Token Constants

```typescript
TOKEN_SCALE = 100_000      // 1 share = 100,000 raw units
PRICE_SCALE = 100_000_000  // $1.00 = 100,000,000 units
MUSD_DECIMALS = 6          // 1 MUSD = 1,000,000 raw units
```

## Database Integration

Markets and events are persisted to MongoDB:

- Loaded on startup from `src/db/`
- Synchronized with in-memory registries
- Enables server restarts without data loss

## Interaction with Order Book

The coordinator registers markets with the order book server:

```typescript
// On market creation
await registerWithOrderBook(market);

// Order book URL (default)
const ORDERBOOK_URL = 'http://localhost:3003';
```

## Development

```bash
# Start both servers
npm run coordinator &  # Port 3002
npm run orderbook &    # Port 3003

# Test endpoints
curl http://localhost:3002/
curl http://localhost:3002/markets
curl http://localhost:3002/coordinator
```

## Security Considerations

- Coordinator private key must be kept secure
- Only coordinator can mint/distribute tokens
- Oracle signature required for market resolution
- All transactions are atomic (BCH script enforcement)
