# Trading Simulator

Automated chipnet testing infrastructure for the BCH Prediction Market. Runs real on-chain transactions with programmatic trading agents — no mocks, no frontend.

## Overview

The simulator creates fresh markets, funds agents with tMUSD, executes trading workflows, and verifies results via assertions. Each scenario tests a specific aspect of the platform (cross-book matching, cancellation, secondary trading, etc.).

**Total: 8 scenarios, 53 assertions**

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   SimulatorEngine                        │
│  • Creates fresh market per scenario                     │
│  • Spawns & funds TradingAgents                         │
│  • Executes scenario steps sequentially                  │
│  • Collects assertions, logs, and agent state            │
├─────────────────────────────────────────────────────────┤
│                    TradingAgent                           │
│  • HD wallet (private key, address, tokenAddress)        │
│  • MUSD funding via coordinator faucet                   │
│  • Place limit/market orders via intent API              │
│  • Cancel orders (user-signed covenant cancel)           │
│  • Lock tokens in sell covenants                         │
│  • Track balances, orders, token holdings                │
├─────────────────────────────────────────────────────────┤
│                     Scenarios                            │
│  • Define steps + assertions                             │
│  • Use ScenarioContext for shared state                  │
│  • Each scenario is self-contained                       │
└─────────────────────────────────────────────────────────┘
         │                    │
         ▼                    ▼
  Coordinator (:3002)   Orderbook (:3003)
         │                    │
         └────────┬───────────┘
                  ▼
          BCH Chipnet (real TXs)
```

## Running Tests

### Prerequisites

Both backend servers must be running:

```bash
# Terminal 1
npm run coordinator

# Terminal 2
npm run orderbook
```

### Run All Scenarios

```bash
npm run test:chipnet
```

This runs all 8 scenarios sequentially (~25-30 minutes) and writes a detailed report to `test-reports/chipnet/YYYY-MM-DDTHH-MM-SS.md`.

### Run Specific Scenarios

```bash
bash scripts/run-chipnet-tests.sh crossBookBasic secondaryTrading
```

### Via API

```bash
# Start a scenario
curl -X POST http://localhost:3002/simulator/start \
  -H "Content-Type: application/json" \
  -d '{"scenarioId":"crossBookBasic"}'

# Poll status
curl http://localhost:3002/simulator/status | jq '.currentRun.status'

# Get results
curl http://localhost:3002/simulator/results/<runId> | jq '.assertions'
```

## Scenarios

| Scenario | Agents | Assertions | Description |
|----------|--------|------------|-------------|
| `crossBookBasic` | 2 | 8 | Two agents place complementary YES/NO buy orders. Validates token distribution, FIFO maker/taker, and fee calculation. |
| `priceImprovement` | 2 | 6 | Complementary orders summing > $1.00. Validates surplus goes to taker (price improvement). |
| `orderCancellation` | 2 | 7 | Cancel buy order (MUSD returned) and sell order (tokens returned) via `coordinatorCancel()`. |
| `secondaryTrading` | 3 | 6 | After cross-book minting, agent sells tokens to another via BUY vs SELL matching. |
| `fullLifecycle` | 2 | 6 | Complete lifecycle: create market, trade, resolve with oracle signature. |
| `marketOrders` | 4 | 4 | Set up sell depth at two price levels, then sweep with a market buy order. |
| `stressTest` | 5 | 4 | 15 rounds of random BUY/SELL/CANCEL actions. Validates system stability. |
| `multiOutcome` | 3 | 12 | Create 3-outcome linked event, trade on 2 sub-markets, resolve with one winner. |

## File Structure

```
src/simulator/
├── engine.ts           # SimulatorEngine — orchestrates scenarios
├── agent.ts            # TradingAgent — programmatic wallet + trading ops
├── routes.ts           # Hono API routes mounted on coordinator
├── types.ts            # ScenarioContext, SimulatorRun, ScenarioConfig
├── logger.ts           # SimulatorLogger — structured logs with txid tracking
└── scenarios/
    ├── index.ts        # Registry mapping scenarioId → scenario function
    ├── crossBookBasic.ts
    ├── priceImprovement.ts
    ├── orderCancellation.ts
    ├── secondaryTrading.ts
    ├── marketOrders.ts
    ├── fullLifecycle.ts
    ├── stressTest.ts
    └── multiOutcome.ts
```

## Writing New Scenarios

A scenario is a function with signature:

```typescript
export async function myScenario(ctx: ScenarioContext): Promise<void> {
  const [alice, bob] = ctx.agents;

  await ctx.step('Place orders', async () => {
    await alice.placeLimitBuyOrder(ctx.marketId, 'yes', 500000n, 60000000n);
    await bob.placeLimitBuyOrder(ctx.marketId, 'no', 500000n, 40000000n);
  });

  await ctx.sleep(ctx.config.delayMs);

  await ctx.step('Verify results', async () => {
    await alice.refreshBalances(ctx.marketData);
    ctx.assert('Alice has YES tokens', alice.yesBalance > 0n, `Balance: ${alice.yesBalance}`);
  });
}
```

**Key context methods:**
- `ctx.step(name, fn)` — Named execution step (tracked in results)
- `ctx.assert(name, condition, detail?)` — Named assertion (tracked in results)
- `ctx.sleep(ms)` — Wait for on-chain settlement
- `ctx.refillMarketWallet(marketId)` — Add BCH to market wallet for fees
- `ctx.resolveMarket(marketId, outcome)` — Resolve with oracle signature
- `ctx.createLinkedMarkets(params)` — Create multi-outcome linked event
- `ctx.resolveLinkedMarkets(linkedId, winnerIndex)` — Resolve linked markets

Register the scenario in `scenarios/index.ts` and it will be available via the API and test runner.
