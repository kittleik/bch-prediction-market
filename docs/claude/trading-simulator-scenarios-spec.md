# Trading Simulator — Remaining Scenarios Implementation Plan

## Context

The trading simulator foundation is complete with 1 working scenario (`crossBookBasic`, 8/8 passing on chipnet). The remaining 7 planned scenarios need to be implemented to cover: price improvement, secondary trading, market orders, cancellation, full lifecycle, stress testing, and multi-outcome markets. This will provide comprehensive automated test coverage for the entire prediction market platform.

## Implementation Phases

### Phase 1: Infrastructure + Simple Scenarios (no new agent methods)

#### 1A. Extend types — `src/simulator/types.ts`

Add to `ScenarioContext`:
```typescript
resolveMarket: (marketId: string, outcome: 0 | 1) => Promise<{ success: boolean; txid?: string }>;
fetchMarketData: (marketId: string) => Promise<ScenarioContext['marketData']>;
```

Add `CancelOrderParams` for structured cancel requests:
```typescript
interface CancelOrderParams {
  marketId: string;
  tokenCategory: string;   // LE hex
  pricePerToken: string;    // bigint as string
  musdCategory: string;     // LE hex
}
```

#### 1B. Update engine context — `src/simulator/engine.ts`

Add helper methods to `ScenarioContext` object in `executeScenario()`:

- `resolveMarket(marketId, outcome)` → POST `/markets/:id/resolve` with `{ outcome }`
- `fetchMarketData(marketId)` → reuse existing `this.fetchMarketData()`

#### 1C. Fix `cancelOrder` params — `src/simulator/agent.ts`

Current `cancelOrder(orderId, covenantParams?)` sends flat body. The coordinator's `POST /orders/cancel` expects nested `covenantParams` object:
```json
{
  "covenantType": "buy",
  "lockTxid": "...", "lockVout": 0,
  "marketId": "...",
  "covenantParams": {
    "makerPkh": "hex",
    "tokenCategory": "hex_LE",
    "pricePerToken": "bigint_string",
    "musdCategory": "hex_LE",
    "makerTokenPkh": "hex"
  }
}
```

Update signature: `cancelOrder(orderId: string, params: CancelOrderParams): Promise<CancelResult>`. The method looks up `lockTxid`, `lockVout`, `covenantType` from `this.openOrders`, constructs the nested body, then removes from `openOrders` on success.

#### 1D. Scenario: `priceImprovement` — `src/simulator/scenarios/priceImprovement.ts`

**Tests**: Surplus distribution when YES+NO prices sum > $1.00
**Agents**: 2 | **Duration**: ~60s | **Tags**: cross-book, price-improvement, surplus

| Step | Action | Details |
|------|--------|---------|
| 1 | Alice: BUY 5 YES @ $0.65 | maker (first order) |
| 2 | Bob: BUY 5 NO @ $0.45 | taker, prices sum $1.10 → $0.10 surplus |
| 3 | Wait + refresh | settlement + balance update |
| 4 | Verify | 6 assertions |

**Assertions**:
1. Alice received 5 YES tokens (BE txid lookup)
2. Bob received 5 NO tokens
3. Alice is maker (0.5% fee)
4. Bob is taker (1.5% fee)
5. Alice MUSD decreased by ~$3.25 (5 × $0.65 × 1.005 maker fee)
6. Bob MUSD decreased by < ~$2.30 (5 × $0.45 × 1.015 taker fee) — surplus means Bob paid less

**Note on surplus**: The taker (Bob) locks MUSD at $0.45 but his effective price is $0.35 ($1.00 − $0.65). The remaining $0.50 MUSD (5 × $0.10) stays as dust in Bob's covenant and gets swept back by `sweepDustCovenant()`. Assert Bob's final MUSD > what he'd have without improvement.

#### 1E. Scenario: `orderCancellation` — `src/simulator/scenarios/orderCancellation.ts`

**Tests**: Cancel before fill, MUSD return, token return
**Agents**: 2 | **Duration**: ~120s | **Tags**: cancel, coordinator-cancel

| Step | Action | Details |
|------|--------|---------|
| 1 | Record Alice's MUSD balance | baseline |
| 2 | Alice: BUY 5 YES @ $0.60 | no matching NO order, stays open |
| 3 | Verify order is open | status check |
| 4 | Alice: cancel buy order | via `cancelOrder()` → POST `/orders/cancel` |
| 5 | Verify MUSD returned | refresh + assert |
| 6 | Cross-book to give Alice YES tokens | Alice BUY YES + Bob BUY NO |
| 7 | Alice: SELL 3 YES @ $0.70 | no matching buyer, stays open |
| 8 | Alice: cancel sell order | cancel returns tokens |
| 9 | Verify tokens returned | refresh + assert |

**Assertions**:
1. Buy cancel succeeded
2. MUSD returned to Alice (within 1000 raw units tolerance for dust)
3. No open buy orders remaining
4. Sell cancel succeeded
5. YES tokens returned to Alice
6. No open sell orders remaining

**Cancel params construction** (agent needs to pass):
- `tokenCategory`: `marketData.yesCategory` (LE hex, same as used in covenant)
- `pricePerToken`: the price string from the order
- `musdCategory`: import from `src/config/musd.ts` — need `MUSD_CATEGORY_TXID` converted to LE hex via `reverseHex()`
- `marketId`: for MarketManager wallet lookup

#### 1F. Scenario: `secondaryTrading` — `src/simulator/scenarios/secondaryTrading.ts`

**Tests**: BUY vs SELL same token via 2-TX coordinator fill
**Agents**: 3 (Alice, Bob, Charlie) | **Duration**: ~120s | **Tags**: secondary, sell

| Step | Action | Details |
|------|--------|---------|
| 1 | Alice: BUY 5 YES @ $0.60 | cross-book setup (maker) |
| 2 | Bob: BUY 5 NO @ $0.40 | triggers match → Alice gets YES, Bob gets NO |
| 3 | Wait + refresh | verify Alice has YES tokens |
| 4 | Alice: SELL 3 YES @ $0.70 | lock 3 YES tokens in SellOrder covenant |
| 5 | Charlie: BUY 3 YES @ $0.75 | triggers secondary match (BUY vs SELL) |
| 6 | Wait + refresh | settlement |
| 7 | Verify | 6 assertions |

**Assertions**:
1. Alice started with 5 YES, now has 2 YES (sold 3)
2. Charlie received 3 YES tokens
3. Alice's MUSD increased (received sale proceeds)
4. Charlie's MUSD decreased (paid for tokens)
5. Alice's sell result: maker or taker (whichever was first)
6. Charlie's buy result: maker or taker

---

### Phase 2: New Agent Methods + Dependent Scenarios

#### 2A. Add `placeMarketBuyOrder` — `src/simulator/agent.ts`

The intent API already handles market orders (lines 827-904 of orderbook orders.ts):
- Pass `orderType: 'market'` + `musdBudget` in intent request
- Response includes `fillableTokens`, `worstFillPrice`, `requiredMusd`
- Covenant uses `worstFillPrice` as price and `fillableTokens` as amount
- Lock and confirm flow identical to limit orders

```typescript
async placeMarketBuyOrder(params: MarketOrderParams): Promise<OrderResult> {
  // 1. createIntent with { orderType: 'market', musdBudget, amount: '0', price: '0' }
  // 2. Extract effectivePrice = intent.worstFillPrice || intent.price
  //    Extract effectiveAmount = intent.fillableTokens || intent.amount
  // 3. Build BuyOrder contract with effectivePrice
  // 4. Lock requiredMusd in covenant (same as limit)
  // 5. Confirm intent (same as limit)
}
```

Need to update `createIntent` return type to include optional fields: `fillableTokens`, `worstFillPrice`, `fillableAmount`.

#### 2B. Scenario: `marketOrders` — `src/simulator/scenarios/marketOrders.ts`

**Tests**: Market order execution against multi-level depth
**Agents**: 4 (Alice, Bob, Charlie, Dave) | **Duration**: ~180s | **Tags**: market-order, multi-level

| Step | Action | Details |
|------|--------|---------|
| 1 | Cross-book: Alice+Dave → Alice gets 3 YES | Alice BUY YES $0.50, Dave BUY NO $0.50 |
| 2 | Cross-book: Bob+Dave → Bob gets 5 YES | Bob BUY YES $0.50, Dave BUY NO $0.50 |
| 3 | Alice: SELL 3 YES @ $0.55 | creates depth level 1 |
| 4 | Bob: SELL 5 YES @ $0.60 | creates depth level 2 |
| 5 | Charlie: Market BUY YES (budget: 5 MUSD) | consumes depth at both levels |
| 6 | Wait + refresh | |
| 7 | Verify | 4 assertions |

**Assertions**:
1. Charlie received YES tokens
2. Alice's sell fully consumed (all 3 sold)
3. Charlie consumed from $0.55 level first (price priority)
4. Total tokens received matches expected budget consumption

#### 2C. Scenario: `fullLifecycle` — `src/simulator/scenarios/fullLifecycle.ts`

**Tests**: Create → trade → resolve (redemption deferred — `/redeem` API only supports alice/bob demo wallets)
**Agents**: 2 | **Duration**: ~90s | **Tags**: lifecycle, resolve

| Step | Action | Details |
|------|--------|---------|
| 1 | Cross-book: Alice BUY 10 YES @ $0.60 + Bob BUY 10 NO @ $0.40 | |
| 2 | Verify tokens distributed | Alice: 10 YES, Bob: 10 NO |
| 3 | Record MUSD balances | baseline |
| 4 | Resolve market: YES wins | `ctx.resolveMarket(marketId, 1)` |
| 5 | Wait + refresh | |
| 6 | Verify | 4 assertions |

**Assertions**:
1. Resolution succeeded (txid returned)
2. Alice still holds YES tokens (winning tokens, but redemption not tested)
3. Bob still holds NO tokens (losing tokens)
4. Market status changed to resolved (verify via `GET /markets/:id`)

---

### Phase 3: Complex Orchestration Scenarios

#### 3A. Extend engine for linked markets — `src/simulator/engine.ts`

Add to `ScenarioContext`:
```typescript
createLinkedMarkets: async (params: {
  name: string; description: string; outcomes: string[];
}) => Promise<{
  linkedId: string;
  marketIds: string[];
  markets: Array<{ id: string; outcome: string; yesCategory?: string; noCategory?: string }>;
}>

resolveLinkedMarkets: async (linkedId: string, winningOutcomeIndex: number) => Promise<{
  success: boolean;
  results: Array<{ marketId: string; outcome: string; result: string; txid?: string }>;
}>
```

Implementation:
- `createLinkedMarkets` → POST `/linked-markets` with `{ name, description, outcomes, autoActivate: true }`
- Response shape (confirmed): `{ success, linkedMarkets: { id, marketIds, ... }, markets: [{ id, outcome, question, status, yesCategory, noCategory }] }`
- `resolveLinkedMarkets` → POST `/linked-markets/:id/resolve` with `{ winningOutcomeIndex }`
- Response shape (confirmed): `{ success, linkedId, winningOutcome, results: [{ marketId, outcome, result: 'YES_WINS'|'NO_WINS', txid }] }`

Also add to `ScenarioContext['marketData']` types in types.ts:
```typescript
resolveLinkedMarkets: (...) => Promise<...>;
createLinkedMarkets: (...) => Promise<...>;
```

#### 3B. Scenario: `stressTest` — `src/simulator/scenarios/stressTest.ts`

**Tests**: Random trading, stability, no crashes under load
**Agents**: 5 | **Duration**: ~5-10min | **Tags**: stress, random, stability

| Step | Action | Details |
|------|--------|---------|
| 1 | Seed: 2 cross-books | Give agents 0-1 some YES/NO tokens |
| 2 | Run N rounds (default 15) | Random action per round |
| 3 | Final settlement | Extra wait + refresh all |
| 4 | Verify stability | 4 assertions |

**Random action selection per round**:
```
pick random agent
if agent.musdBalance > 5_000_000n: can BUY (50% weight)
if agent.tokenHoldings.size > 0:   can SELL (25% weight)
if agent.openOrders.length > 0:    can CANCEL (25% weight)
pick weighted random from available actions
random price: $0.30-$0.70 (step $0.05)
random amount: 1-5 shares
execute with try/catch (failures are OK, logged as warnings)
```

**Assertions**:
1. No unhandled errors (scenario completed without throwing)
2. At least 1 successful trade executed
3. All agent MUSD balances >= 0 (no impossible negative)
4. Total rounds completed === N

**Config**: Use `ctx.config.rounds` (default 15, configurable via ScenarioConfig).

#### 3C. Scenario: `multiOutcome` — `src/simulator/scenarios/multiOutcome.ts`

**Tests**: Linked market event creation, cross-market trading, resolution
**Agents**: 3 (Alice, Bob, Charlie) | **Duration**: ~180s | **Tags**: multi-outcome, linked

| Step | Action | Details |
|------|--------|---------|
| 1 | Create 3-outcome linked event | outcomes: A, B, C |
| 2 | Fetch market data for each | 3 × `fetchMarketData()` |
| 3 | Trade on Market A | Alice BUY YES + Bob BUY NO (cross-book) |
| 4 | Trade on Market B | Charlie BUY YES + Alice BUY NO (cross-book) |
| 5 | Wait + refresh | |
| 6 | Verify pre-resolution tokens | |
| 7 | Resolve: Outcome A wins | `resolveLinkedMarkets(linkedId, 0)` |
| 8 | Verify resolution | 5 assertions |

**Assertions**:
1. Linked market creation succeeded (3 markets active)
2. Cross-market trading worked (tokens distributed on markets A and B)
3. Market A resolved YES_WINS
4. Market B resolved NO_WINS
5. Market C resolved NO_WINS
6. Alice has A-YES tokens (winner) and B-NO tokens (winner on B)

**Important**: Each linked market has its own `walletPublicKeyHash` (from MarketManager). Agents must use the per-market `coordinatorPkh` and `tokenCategory` when placing orders on each market.

---

### Phase 0: Documentation

Copy this plan to `docs/claude/trading-simulator-scenarios-spec.md` for project history.

### Phase 4: Registry + Verification

#### 4A. Register all scenarios — `src/simulator/scenarios/index.ts`

Add imports and `register()` calls for all 7 scenarios.

#### 4B. Verification

Run each scenario sequentially via the Simulator Panel or curl:

```bash
# Phase 1 scenarios
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"priceImprovement"}'
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"orderCancellation"}'
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"secondaryTrading"}'

# Phase 2 scenarios
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"marketOrders"}'
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"fullLifecycle"}'

# Phase 3 scenarios
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"stressTest"}'
curl -X POST localhost:3002/simulator/start -d '{"scenarioId":"multiOutcome"}'
```

Poll `GET /simulator/status` until completed, verify all assertions pass. Check coordinator logs for any errors.

---

## Files Summary

| File | Action | Phase |
|------|--------|-------|
| `src/simulator/types.ts` | Modify: add `CancelOrderParams`, extend `ScenarioContext` | 1, 2, 3 |
| `src/simulator/agent.ts` | Modify: fix `cancelOrder`, add `placeMarketBuyOrder` | 1, 2 |
| `src/simulator/engine.ts` | Modify: add context helpers (`resolveMarket`, `fetchMarketData`, `createLinkedMarkets`, `resolveLinkedMarkets`) | 1, 2, 3 |
| `src/simulator/scenarios/index.ts` | Modify: register 7 new scenarios | 4 |
| `src/simulator/scenarios/priceImprovement.ts` | Create | 1 |
| `src/simulator/scenarios/orderCancellation.ts` | Create | 1 |
| `src/simulator/scenarios/secondaryTrading.ts` | Create | 1 |
| `src/simulator/scenarios/marketOrders.ts` | Create | 2 |
| `src/simulator/scenarios/fullLifecycle.ts` | Create | 2 |
| `src/simulator/scenarios/stressTest.ts` | Create | 3 |
| `src/simulator/scenarios/multiOutcome.ts` | Create | 3 |

## Key Reusable Code

| Function/Pattern | Source | Used By |
|-----------------|--------|---------|
| `createBuyOrderContract()` | `src/services/covenantService.ts` | All buy scenarios |
| `createSellOrderContract()` | `src/services/covenantService.ts` | secondary, cancel, stress |
| `MUSD_CATEGORY_TXID` | `src/config/musd.ts` | cancel (needs LE hex for covenantParams) |
| `reverseHex()` | `scripts/common.ts` | Convert MUSD txid to LE for cancel params |
| `crossBookBasic` pattern | `src/simulator/scenarios/crossBookBasic.ts` | Template for all scenarios |
| Market order intent | `src/orderbook/routes/orders.ts:827-904` | marketOrders scenario |
| Cancel endpoint | `src/coordinator/routes/orders.ts:37-208` | orderCancellation scenario |
| Resolve endpoint | `src/coordinator/routes/marketActions.ts:2522` | fullLifecycle |
| Linked markets API | `src/coordinator/routes/linkedMarkets.ts:111,641` | multiOutcome |
