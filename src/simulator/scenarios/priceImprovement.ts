/**
 * Scenario: Price Improvement (Surplus Distribution)
 *
 * Tests that when YES+NO prices sum > $1.00, the taker gets price improvement.
 * The surplus MUSD stays as dust in the taker's covenant and gets swept back.
 *
 * Agents: 2 (Alice, Bob)
 * Steps:
 *  1. Record initial MUSD balances
 *  2. Alice places BUY 5 YES @ $0.65 (maker)
 *  3. Bob places BUY 5 NO @ $0.45 (taker, prices sum $1.10 → $0.10 surplus)
 *  4. Wait for settlement + refresh balances
 *  5. Verify tokens, fees, and MUSD costs
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;
const PRICE_SCALE = 100_000_000n;

export const priceImprovementDef: ScenarioDefinition = {
  id: 'priceImprovement',
  name: 'Price Improvement (Surplus Distribution)',
  description:
    'Two agents place complementary YES/NO buy orders that sum > $1.00. ' +
    'Tests surplus distribution where the taker gets price improvement.',
  agentCount: 2,
  estimatedDuration: '~60s',
  tags: ['cross-book', 'price-improvement', 'surplus'],
};

// =============================================================================
// Execute
// =============================================================================

export const priceImprovementExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const SHARES = 5n;
  const AMOUNT = SHARES * TOKEN_SCALE; // 500,000 raw token units
  const YES_PRICE = 65_000_000n; // $0.65
  const NO_PRICE = 45_000_000n;  // $0.45
  // Prices sum to $1.10 → $0.10 surplus per share

  // -------------------------------------------------------------------------
  // Step 1: Record initial MUSD balances
  // -------------------------------------------------------------------------
  let aliceInitialMusd: bigint;
  let bobInitialMusd: bigint;

  await ctx.step('Record initial balances', async () => {
    aliceInitialMusd = alice.musdBalance;
    bobInitialMusd = bob.musdBalance;
    logger.info(
      `Alice: ${aliceInitialMusd / 1_000_000n} MUSD, Bob: ${bobInitialMusd / 1_000_000n} MUSD`,
      { step: 'balances' },
    );
  });

  // -------------------------------------------------------------------------
  // Step 2: Alice places BUY YES @ $0.65 (maker)
  // -------------------------------------------------------------------------
  let aliceResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Alice: BUY 5 YES @ $0.65', async () => {
    aliceResult = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: AMOUNT,
      price: YES_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceResult.success) {
      throw new Error(`Alice's order failed: ${aliceResult.error}`);
    }

    logger.info(
      `Alice's order: ${aliceResult.orderId} (fee=${aliceResult.feeType}, status=${aliceResult.status})`,
      { agent: 'Alice' },
    );
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 3: Bob places BUY NO @ $0.45 (taker, triggers match)
  // -------------------------------------------------------------------------
  let bobResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Bob: BUY 5 NO @ $0.45', async () => {
    bobResult = await bob.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: AMOUNT,
      price: NO_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!bobResult.success) {
      throw new Error(`Bob's order failed: ${bobResult.error}`);
    }

    logger.info(
      `Bob's order: ${bobResult.orderId} (fee=${bobResult.feeType}, status=${bobResult.status})`,
      { agent: 'Bob' },
    );
  });

  // -------------------------------------------------------------------------
  // Step 4: Wait for settlement + refresh
  // -------------------------------------------------------------------------
  await ctx.step('Wait for settlement', async () => {
    logger.info('Waiting for matching engine to settle...', {
      step: 'settlement',
    });
    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    await bob.refreshBalances();
  });

  // -------------------------------------------------------------------------
  // Step 5: Assertions
  // -------------------------------------------------------------------------
  await ctx.step('Verify results', async () => {
    // Token receipts
    const aliceYesTokens = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    const bobNoTokens = bob.tokenHoldings.get(marketData.noCategoryTxid) ?? 0n;

    ctx.assert(
      'Alice received YES tokens',
      aliceYesTokens === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceYesTokens}`,
    );

    ctx.assert(
      'Bob received NO tokens',
      bobNoTokens === AMOUNT,
      `Expected ${AMOUNT}, got ${bobNoTokens}`,
    );

    // Fee type assertions
    ctx.assert(
      'Alice is maker (0.5% fee)',
      aliceResult!.feeType === 'maker',
      `Expected maker, got ${aliceResult!.feeType}`,
    );

    ctx.assert(
      'Bob is taker (1.5% fee)',
      bobResult!.feeType === 'taker',
      `Expected taker, got ${bobResult!.feeType}`,
    );

    // MUSD cost assertions
    // Alice (maker): 5 shares × $0.65 × 1.005 = $3.2625 MUSD
    // In raw: 5 × 650_000 × 1.005 = 3_266_250
    const aliceMusdSpent = aliceInitialMusd! - alice.musdBalance;
    const aliceExpectedCost = (SHARES * 650_000n * 1005n) / 1000n; // 3,266,250
    ctx.assert(
      'Alice MUSD cost ~$3.26 (maker fee)',
      aliceMusdSpent > 0n && aliceMusdSpent <= aliceExpectedCost + 10_000n,
      `Spent ${aliceMusdSpent}, expected ~${aliceExpectedCost}`,
    );

    // Bob (taker): locked at $0.45 but effective price is $0.35 ($1.00 - $0.65)
    // Bob's actual cost should be less than 5 × $0.45 × 1.015 = $2.28375
    // because surplus gets swept back. His effective cost is ~5 × $0.35 × 1.015 = $1.77625
    const bobMusdSpent = bobInitialMusd! - bob.musdBalance;
    const bobMaxCostWithoutImprovement = (SHARES * 450_000n * 1015n) / 1000n; // 2,283,750
    ctx.assert(
      'Bob got price improvement (spent less than max)',
      bobMusdSpent < bobMaxCostWithoutImprovement,
      `Spent ${bobMusdSpent}, max without improvement: ${bobMaxCostWithoutImprovement}`,
    );

    // Log summary
    logger.info(
      `Alice: spent ${aliceMusdSpent / 1_000_000n} MUSD, got ${aliceYesTokens / TOKEN_SCALE} YES`,
      { agent: 'Alice' },
    );
    logger.info(
      `Bob: spent ${bobMusdSpent / 1_000_000n} MUSD, got ${bobNoTokens / TOKEN_SCALE} NO`,
      { agent: 'Bob' },
    );
  });
};
