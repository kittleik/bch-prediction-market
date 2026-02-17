# Trading Simulator Agent — Technical Specification

## Context

Manual testing of the prediction market is slow and error-prone. After each feature (cross-book matching, secondary trading, maker/taker fees, market orders, dust sweep, etc.), live tests require two people coordinating wallets on chipnet. A programmatic trading simulator that creates independent agents with their own wallets, executes predefined test scenarios on real chipnet, and reports results will dramatically improve test coverage and make the platform audit-ready.

## Architecture Overview

```
┌─────────────────────────────────────┐
│     Frontend (Playground page)       │
│  ┌─────────────────────────────┐    │
│  │     SimulatorPanel.tsx       │    │
│  │  • Scenario selector         │    │
│  │  • Market selector           │    │
│  │  • Start / Stop              │    │
│  │  • Live log viewer (polls)   │    │
│  │  • Assertions pass/fail      │    │
│  └──────────────┬──────────────┘    │
└─────────────────┼───────────────────┘
                  │ HTTP API
                  ▼
┌─────────────────────────────────────┐
│     Coordinator Server (:3002)       │
│  ┌─────────────────────────────┐    │
│  │  /simulator/* routes         │    │
│  │  • POST /start               │    │
│  │  • POST /stop                │    │
│  │  • GET  /status              │    │
│  │  • GET  /scenarios           │    │
│  │  • GET  /results/:runId      │    │
│  └──────────────┬──────────────┘    │
│                 ▼                    │
│  ┌─────────────────────────────┐    │
│  │  SimulatorEngine             │    │
│  │  • Creates agent wallets     │    │
│  │  • Funds via faucet + BCH    │    │
│  │  • Builds & signs covenants  │    │
│  │  • Calls orderbook APIs      │    │
│  │  • Validates on-chain state  │    │
│  │  • Logs everything           │    │
│  └──────────────┬──────────────┘    │
│                 ▼                    │
│  ┌─────────────────────────────┐    │
│  │  Scenario Definitions        │    │
│  │  (one file per scenario)     │    │
│  └─────────────────────────────┘    │
└─────────────────────────────────────┘
                  │
                  ▼ HTTP calls
         ┌────────────────┐
         │ Orderbook :3003 │
         │ (existing API)  │
         └────────────────┘
```

**Key decision: Simulator engine runs on the coordinator server** because:
- Needs `generateWallet()` + `SignatureTemplate` for programmatic TX signing
- Needs `ElectrumNetworkProvider` for UTXO queries and TX broadcast
- Can reuse coordinator's faucet infrastructure for agent funding
- All operations are **real chipnet TXs** (not mocks)

## File Structure

```
src/simulator/
├── engine.ts              # SimulatorEngine class (orchestrator)
├── agent.ts               # TradingAgent class (wallet + operations)
├── scenarios/
│   ├── index.ts           # Scenario registry
│   ├── crossBookBasic.ts  # Scenario 1: Basic cross-book matching
│   ├── priceImprovement.ts # Scenario 2: Price improvement & surplus
│   ├── secondaryTrading.ts # Scenario 3: Secondary market fills
│   ├── marketOrders.ts    # Scenario 4: Market orders & depth
│   ├── orderCancellation.ts # Scenario 5: Cancel flows
│   ├── fullLifecycle.ts   # Scenario 6: Create → trade → resolve → redeem
│   ├── stressTest.ts      # Scenario 7: Random trading with many agents
│   └── multiOutcome.ts    # Scenario 8: Linked market event
├── logger.ts              # Structured logging with levels
├── types.ts               # TypeScript interfaces
└── routes.ts              # Hono routes for /simulator/*

components/
└── SimulatorPanel.tsx     # Frontend control panel
```

## Core Classes

### TradingAgent (`src/simulator/agent.ts`)

Each agent is an independent trader with its own wallet, BCH, and MUSD.

```typescript
class TradingAgent {
  id: string;                          // e.g. "agent-0"
  name: string;                        // e.g. "Alice"
  wallet: Wallet;                      // From generateWallet()
  provider: ElectrumNetworkProvider;
  logger: SimulatorLogger;

  // State tracking
  musdBalance: bigint;
  bchBalance: bigint;
  openOrders: OrderRecord[];
  filledOrders: OrderRecord[];
  tokenHoldings: Map<string, bigint>;  // category → amount

  // Lifecycle
  async initialize(): Promise<void>;
  async fund(musdAmount?: bigint): Promise<void>;  // Faucet + BCH transfer

  // Trading operations (all real chipnet TXs)
  async placeLimitBuyOrder(params: LimitOrderParams): Promise<OrderResult>;
  async placeLimitSellOrder(params: LimitOrderParams): Promise<OrderResult>;
  async placeMarketBuyOrder(params: MarketOrderParams): Promise<OrderResult>;
  async placeMarketSellOrder(params: MarketOrderParams): Promise<OrderResult>;
  async cancelOrder(orderId: string, covenantParams: any): Promise<CancelResult>;
  async redeemTokens(marketId: string, tokenType: string, amount: bigint): Promise<RedeemResult>;

  // Queries
  async refreshBalances(): Promise<void>;
  async getOpenOrders(marketId: string): Promise<OrderInfo[]>;
}
```

**Order placement flow** (reuses existing intent API):
1. `POST /orders/intent` → get `intentId`, `feeType`, `requiredMusd`
2. Build covenant TX with CashScript (`Contract` + `TransactionBuilder` + `SignatureTemplate`)
3. Broadcast lock TX via Electrum
4. `PUT /orders/intent/:id/confirm` → get order result (filled/open/partial)

### SimulatorEngine (`src/simulator/engine.ts`)

Orchestrates scenarios, manages agent lifecycle, collects results.

```typescript
class SimulatorEngine {
  status: 'idle' | 'running' | 'stopping' | 'completed' | 'error';
  currentRun: SimulatorRun | null;
  history: SimulatorRun[];             // Past runs (in-memory, last 50)

  async startScenario(scenarioId: string, config?: ScenarioConfig): Promise<string>;
  async stop(): Promise<void>;
  getStatus(): SimulatorStatus;
  getRunResults(runId: string): SimulatorRun | null;
  listScenarios(): ScenarioDefinition[];
}

interface SimulatorRun {
  id: string;                          // UUID
  scenarioId: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startedAt: Date;
  completedAt?: Date;
  marketId?: string;
  agents: AgentSummary[];
  steps: StepResult[];                 // Ordered steps with pass/fail
  assertions: AssertionResult[];       // Final validation checks
  logs: LogEntry[];                    // All structured logs
  error?: string;
}
```

### Structured Logger (`src/simulator/logger.ts`)

```typescript
interface LogEntry {
  timestamp: Date;
  level: 'info' | 'warn' | 'error' | 'debug' | 'success';
  agent?: string;
  step?: string;
  message: string;
  data?: Record<string, any>;          // TX IDs, amounts, etc.
  txid?: string;                       // Chipnet explorer link
}
```

## Scenarios

### Scenario 1: `crossBookBasic` — Cross-Book Limit Order Matching
**Tests**: Basic matching, FIFO maker/taker, fee calculation, token distribution
**Agents**: 2 (Alice, Bob)
**Steps**:
1. Create fresh binary market
2. Fund both agents (1000 tMUSD each + 50,000 sats BCH)
3. Alice: BUY 5 YES @ $0.60 (limit) → lock BuyOrder covenant
4. Bob: BUY 5 NO @ $0.40 (limit) → lock BuyOrder covenant → triggers cross-book match
5. Wait for matching (poll orderbook)
6. **Assert**: Alice received 5 YES tokens (check on-chain UTXOs)
7. **Assert**: Bob received 5 NO tokens
8. **Assert**: Alice=maker (earlier, 0.5% fee), Bob=taker (later, 1.5% fee)
9. **Assert**: Fee wallet received correct MUSD
10. **Assert**: Market price updated

### Scenario 2: `priceImprovement` — Price Improvement & Surplus
**Tests**: Surplus distribution, effective pricing, taker gets improvement
**Agents**: 2
**Steps**:
1. Create market, fund agents
2. Alice: BUY 5 YES @ $0.65 (first → maker)
3. Bob: BUY 5 NO @ $0.45 (second → taker, prices sum = $1.10)
4. **Assert**: Surplus $0.10 → Bob pays $0.35 effective (not $0.45)
5. **Assert**: Alice pays $0.65 (maker keeps limit price)
6. **Assert**: Dust swept if MUSD remainder < 1 share cost

### Scenario 3: `secondaryTrading` — Secondary Market Fills
**Tests**: BUY vs SELL same token, 2-TX coordinator fill
**Agents**: 3 (Alice, Bob, Charlie)
**Steps**:
1. Create market, fund agents
2. Cross-book: Alice BUY YES @ $0.60 + Bob BUY NO @ $0.40 → Alice gets YES tokens
3. Alice: SELL 3 YES @ $0.70 (lock tokens in SellOrder covenant)
4. Charlie: BUY 3 YES @ $0.75 (lock MUSD in BuyOrder → triggers secondary match)
5. **Assert**: Charlie received 3 YES tokens
6. **Assert**: Alice received MUSD minus maker fee
7. **Assert**: 2-TX fill completed (sell fill TX → buy fill TX)

### Scenario 4: `marketOrders` — Market Orders & Depth
**Tests**: Depth computation, multi-level fills, depth-limited orders
**Agents**: 4 (Alice, Bob set up depth; Charlie places market order; Dave sets up NO side)
**Steps**:
1. Create market, fund agents
2. Set up sell-side depth via cross-book matches (give Alice + Bob YES tokens first)
3. Alice: SELL 3 YES @ $0.55, Bob: SELL 5 YES @ $0.60
4. Charlie: Market BUY YES for 8 MUSD
5. **Assert**: Fills 3 @ $0.55, then fills from $0.60 level
6. **Assert**: Depth computation correct (fillableTokens matches)

### Scenario 5: `orderCancellation` — Cancel Flows
**Tests**: Cancel before fill, coordinator-assisted cancel, MUSD return
**Agents**: 1
**Steps**:
1. Create market, fund agent
2. Alice: BUY 5 YES @ $0.60 (lock covenant, no matching order)
3. Wait 5s (verify order is open, not matched)
4. Cancel via `POST /orders/cancel` (coordinator-assisted)
5. **Assert**: MUSD returned to Alice's wallet
6. **Assert**: Order removed from orderbook
7. **Assert**: Covenant UTXO no longer on-chain

### Scenario 6: `fullLifecycle` — Create → Trade → Resolve → Redeem
**Tests**: End-to-end, resolution, redemption, MUSD conservation
**Agents**: 2
**Steps**:
1. Create market
2. Fund agents
3. Alice: BUY 10 YES @ $0.60, Bob: BUY 10 NO @ $0.40 → match
4. Record all MUSD balances (agents + market wallet + fee wallet)
5. Resolve market: YES wins
6. Alice redeems 10 YES tokens → receives MUSD
7. **Assert**: Alice got ~10 MUSD (minus trading fees paid earlier)
8. **Assert**: Bob's NO tokens are worthless
9. **Assert**: MUSD conservation: total in = total out + fees

### Scenario 7: `stressTest` — Random Trading
**Tests**: BCH auto-refill, dust sweep, MUSD fragmentation, no crashes
**Agents**: 5 (configurable)
**Steps**:
1. Create market, fund all agents (2000 tMUSD each)
2. Run N rounds (configurable, default 20):
   - Random agent picks: BUY YES, BUY NO, SELL (if holds tokens), or CANCEL
   - Random price: $0.30 – $0.70
   - Random amount: 1–10 shares
3. **Assert**: No unhandled errors
4. **Assert**: BCH auto-refill triggered (market wallet stayed funded)
5. **Assert**: All agent balances reconcilable
6. **Report**: total trades, volume, fees, average prices

### Scenario 8: `multiOutcome` — Linked Market Event
**Tests**: Multi-outcome creation, cross-market trading, resolution
**Agents**: 3
**Steps**:
1. Create 3-outcome linked event
2. Fund agents
3. Agents trade YES/NO across outcomes
4. Resolve: Outcome A wins
5. **Assert**: Markets B and C resolved to NO
6. **Assert**: Redemption works for winning outcome

## API Routes (`src/simulator/routes.ts`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/simulator/scenarios` | List available scenarios + descriptions |
| `POST` | `/simulator/start` | Start scenario `{ scenarioId, config? }` |
| `POST` | `/simulator/stop` | Stop current run |
| `GET` | `/simulator/status` | Engine status + live logs (last 200 entries) |
| `GET` | `/simulator/results/:runId` | Full results for a completed run |
| `GET` | `/simulator/history` | Past runs summary (last 50) |

### `GET /simulator/status` response shape:
```json
{
  "status": "running",
  "currentRun": {
    "id": "run_abc123",
    "scenarioId": "crossBookBasic",
    "scenarioName": "Cross-Book Limit Order Matching",
    "progress": { "current": 4, "total": 10, "step": "Placing Bob's NO BUY order" },
    "agents": [
      { "name": "Alice", "address": "bchtest:qz...", "musd": "994000000", "orders": 1 }
    ],
    "logs": [ /* last 200 LogEntry objects */ ],
    "assertions": [
      { "name": "Alice received YES tokens", "status": "passed" },
      { "name": "Bob received NO tokens", "status": "pending" }
    ]
  }
}
```

## Frontend: SimulatorPanel (`components/SimulatorPanel.tsx`)

Collapsible panel in Playground (after Quick Actions, before Markets grid).

**Sections**:
1. **Header**: Activity icon + "Trading Simulator" + collapse/expand
2. **Controls**: Scenario dropdown, optional config overrides, Start/Stop buttons
3. **Progress bar**: Step X of Y with current step description
4. **Live logs**: Scrollable, color-coded (green=success, red=error, amber=warn, gray=debug), auto-scroll to bottom
5. **Assertions**: Checklist with green checkmark / red X / gray pending
6. **Agent cards**: Small cards showing each agent's name, address (truncated), MUSD balance, # orders

**Polling**: `GET /simulator/status` every 2s while running. Stops polling when idle/completed.

## Agent Wallet Funding

Each agent needs tMUSD + BCH. Funding sequence per agent:
1. `generateWallet()` → random chipnet wallet
2. `POST /faucet/claim { recipientAddress: wallet.tokenAddress }` → 1000 tMUSD
3. Wait 3s (mempool propagation)
4. Coordinator sends 50,000 sats BCH → `wallet.address`
5. Wait 3s
6. `refreshBalances()` → verify both received

For stress test (5 agents): ~30s funding time. Acceptable.

## Key Reusable Code

| Function | Source | Purpose |
|----------|--------|---------|
| `generateWallet()` | `scripts/common.ts` | Random wallet creation |
| `walletFromPrivateKey()` | `scripts/common.ts` | Wallet from key |
| `reverseHex()` | `scripts/common.ts` | Byte order for categories |
| `coordinator` | `scripts/common.ts` | Global coordinator wallet |
| `SignatureTemplate` | `cashscript` | Programmatic TX signing |
| `TransactionBuilder` | `cashscript` | Build covenant lock TXs |
| `Contract` | `cashscript` | BuyOrder/SellOrder instantiation |
| `ElectrumNetworkProvider` | `cashscript` | UTXO queries + broadcast |
| `MUSD_CATEGORY_TXID` | `src/config/musd.ts` | MUSD token category |
| `TRADING_FEES` | `src/config/fees.ts` | Fee rates (50/150 bps) |
| `FEE_WALLET_PKH` | `src/config/feeWallet.ts` | Fee recipient for covenants |
| `BuyOrderArtifact` | `artifacts/BuyOrder.json` | Contract artifact |
| `SellOrderArtifact` | `artifacts/SellOrder.json` | Contract artifact |

## Files to Create

| File | Description |
|------|-------------|
| `src/simulator/types.ts` | All TypeScript interfaces |
| `src/simulator/logger.ts` | SimulatorLogger class |
| `src/simulator/agent.ts` | TradingAgent class |
| `src/simulator/engine.ts` | SimulatorEngine orchestrator |
| `src/simulator/routes.ts` | Hono routes `/simulator/*` |
| `src/simulator/scenarios/index.ts` | Scenario registry |
| `src/simulator/scenarios/crossBookBasic.ts` | Scenario 1 |
| `src/simulator/scenarios/priceImprovement.ts` | Scenario 2 |
| `src/simulator/scenarios/secondaryTrading.ts` | Scenario 3 |
| `src/simulator/scenarios/marketOrders.ts` | Scenario 4 |
| `src/simulator/scenarios/orderCancellation.ts` | Scenario 5 |
| `src/simulator/scenarios/fullLifecycle.ts` | Scenario 6 |
| `src/simulator/scenarios/stressTest.ts` | Scenario 7 |
| `src/simulator/scenarios/multiOutcome.ts` | Scenario 8 |
| `components/SimulatorPanel.tsx` | Frontend control panel |

## Files to Modify

| File | Change |
|------|--------|
| `src/coordinator/server.ts` | Mount `/simulator` routes |
| `pages/Playground.tsx` | Import + render SimulatorPanel |
| `src/services/coordinatorApi.ts` | Add simulator API functions |

## Implementation Phases

### Phase 0: Documentation
0. Copy this plan to `docs/claude/trading-simulator-spec.md` for project history

### Phase 1: Foundation + first scenario
1. `types.ts` — interfaces
2. `logger.ts` — structured logging
3. `agent.ts` — TradingAgent with `fund()` + `placeLimitBuyOrder()`
4. `engine.ts` — SimulatorEngine run lifecycle
5. `routes.ts` — API routes
6. `scenarios/crossBookBasic.ts` + `scenarios/index.ts`
7. Wire into `coordinator/server.ts`
8. Test via curl

### Phase 2: Frontend panel
9. `SimulatorPanel.tsx` — full UI with polling + log viewer
10. Wire into `Playground.tsx`
11. Add API functions to `coordinatorApi.ts`

### Phase 3: Remaining scenarios (add agent methods as needed)
12. `priceImprovement.ts`
13. `secondaryTrading.ts` → add `placeLimitSellOrder()` to agent
14. `marketOrders.ts` → add `placeMarketBuyOrder()` to agent
15. `orderCancellation.ts` → add `cancelOrder()` to agent
16. `fullLifecycle.ts` → add `redeemTokens()` to agent
17. `stressTest.ts` → random selection logic
18. `multiOutcome.ts` → linked market creation

### Phase 4: Polish
19. Error recovery, edge case handling
20. Results export (JSON for audit docs)

## Verification

1. Start coordinator + orderbook locally
2. Open Playground → expand Trading Simulator panel
3. Select "Cross-Book Limit Order Matching" → click Start
4. Watch live logs: wallet creation → funding → covenant lock → match → assertions
5. All assertions should turn green
6. Check chipnet explorer for actual TXs (links in logs)
7. Run each scenario, verify all pass
8. Run stress test (5 agents, 20 rounds) → check for zero errors

## Isolation Guarantee — No Impact on Existing Trade Logic

The simulator is a **pure consumer** of existing APIs. It does NOT modify any existing trade logic:

- **Zero changes** to: matching engine, settlement, covenants, fee calculation, order processing, market creation, resolution, redemption, MarketManager, or any existing route handler
- **3 minimal file modifications**: `coordinator/server.ts` (1 route mount line), `Playground.tsx` (render new component), `coordinatorApi.ts` (new API functions)
- **All new code** in isolated `src/simulator/` directory — no existing code imports from it
- **Agents use fresh random wallets** — no UTXO sharing with coordinator, market wallets, or fee wallet
- **Calls the same HTTP APIs** as the frontend (intent → lock → confirm). If a scenario fails, it's because the existing API has a bug — which is exactly what we want to catch

**Only theoretical risks** (not logic-related):
- Stress test increases Electrum/MongoDB load (chipnet volumes are tiny)
- Faucet tMUSD depletion (faucet already returns graceful error)

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Engine location | Coordinator server | Needs private keys, CashScript, Electrum |
| Real vs mock TXs | Real chipnet | Catches actual on-chain bugs |
| Market per scenario | Fresh market (default) | Reproducible tests, no stale state |
| Concurrent scenarios | Sequential (one at a time) | Avoids UTXO contention between runs |
| Agent BCH source | Coordinator wallet | Simpler, chipnet BCH is free |
| Log persistence | In-memory (last 50 runs) | No MongoDB bloat, restart clears |
