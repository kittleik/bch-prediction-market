/**
 * Scenario: Cross-Book Limit Order Matching
 *
 * Tests basic cross-book minting where a YES BUY + NO BUY at complementary
 * prices trigger the coordinator to mint new token pairs and distribute them.
 *
 * Agents: 2 (Alice, Bob)
 * Steps:
 *  1. Alice places BUY 5 YES @ $0.60 (becomes maker — first order)
 *  2. Bob places BUY 5 NO @ $0.40 (becomes taker — triggers match)
 *  3. Wait for matching + settlement
 *  4. Verify: Alice received YES tokens
 *  5. Verify: Bob received NO tokens
 *  6. Verify: Maker/taker fee assignment correct
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;
const PRICE_SCALE = 100_000_000n;

export const crossBookBasicDef: ScenarioDefinition = {
  id: 'crossBookBasic',
  name: 'Cross-Book Limit Order Matching',
  description:
    'Two agents place complementary YES/NO buy orders. ' +
    'Tests cross-book minting, FIFO maker/taker assignment, fee calculation, and token distribution.',
  agentCount: 2,
  estimatedDuration: '~60s',
  tags: ['cross-book', 'limit', 'minting', 'maker-taker', 'fees'],
};

// =============================================================================
// Execute
// =============================================================================

export const crossBookBasicExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const SHARES = 5n;
  const AMOUNT = SHARES * TOKEN_SCALE; // 500,000 raw token units = 5 shares
  const YES_PRICE = 60_000_000n; // $0.60 in PRICE_SCALE
  const NO_PRICE = 40_000_000n; // $0.40 in PRICE_SCALE

  // -------------------------------------------------------------------------
  // Step 1: Alice places BUY YES @ $0.60 (should become maker — no match yet)
  // -------------------------------------------------------------------------
  let aliceResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Alice: BUY 5 YES @ $0.60', async () => {
    aliceResult = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: AMOUNT,
      price: YES_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '', // Not used directly (intent API calculates)
    });

    if (!aliceResult.success) {
      throw new Error(`Alice's order failed: ${aliceResult.error}`);
    }

    logger.info(
      `Alice's order: ${aliceResult.orderId} (fee=${aliceResult.feeType}, status=${aliceResult.status})`,
      { agent: 'Alice' },
    );
  });

  // Brief delay between orders
  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 2: Bob places BUY NO @ $0.40 (should become taker — triggers match)
  // Prices sum to $1.00, so cross-book match should fire
  // -------------------------------------------------------------------------
  let bobResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Bob: BUY 5 NO @ $0.40', async () => {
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
  // Step 3: Wait for settlement + refresh balances
  // -------------------------------------------------------------------------
  await ctx.step('Wait for settlement', async () => {
    logger.info('Waiting for matching engine to settle...', {
      step: 'settlement',
    });
    // Cross-book matching runs synchronously during confirm, so it should
    // already be done. Give the chain a moment for propagation.
    await ctx.sleep(ctx.config.delayMs * 2);

    // Refresh both agents' balances
    await alice.refreshBalances();
    await bob.refreshBalances();
  });

  // -------------------------------------------------------------------------
  // Step 4: Assertions
  // -------------------------------------------------------------------------
  await ctx.step('Verify results', async () => {
    // Check Alice received YES tokens (use BE/txid format for UTXO lookups)
    const aliceYesTokens = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    ctx.assert(
      'Alice received YES tokens',
      aliceYesTokens > 0n,
      `Expected >0, got ${aliceYesTokens}`,
    );

    ctx.assert(
      'Alice received correct YES amount',
      aliceYesTokens === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceYesTokens}`,
    );

    // Check Bob received NO tokens (use BE/txid format for UTXO lookups)
    const bobNoTokens = bob.tokenHoldings.get(marketData.noCategoryTxid) ?? 0n;
    ctx.assert(
      'Bob received NO tokens',
      bobNoTokens > 0n,
      `Expected >0, got ${bobNoTokens}`,
    );

    ctx.assert(
      'Bob received correct NO amount',
      bobNoTokens === AMOUNT,
      `Expected ${AMOUNT}, got ${bobNoTokens}`,
    );

    // Check maker/taker fee assignment (Alice=maker, Bob=taker)
    ctx.assert(
      'Alice is maker (first order, 0.5% fee)',
      aliceResult!.feeType === 'maker',
      `Expected maker, got ${aliceResult!.feeType}`,
    );

    ctx.assert(
      'Bob is taker (second order, 1.5% fee)',
      bobResult!.feeType === 'taker',
      `Expected taker, got ${bobResult!.feeType}`,
    );

    // Check both orders were filled — token receipt proves fill,
    // and Bob's confirm returned 'filled' (Alice was 'open' at placement time
    // since matching only fires when Bob's complementary order confirms)
    ctx.assert(
      'Alice order filled (tokens received)',
      aliceYesTokens === AMOUNT,
      `Expected ${AMOUNT} YES tokens as fill proof, got ${aliceYesTokens}`,
    );

    ctx.assert(
      'Bob order filled (confirm status)',
      bobResult!.status === 'filled',
      `Status: ${bobResult!.status}`,
    );

    // Log balance summary
    logger.info(
      `Alice: ${alice.musdBalance / 1_000_000n} MUSD, ${aliceYesTokens / TOKEN_SCALE} YES tokens`,
      { agent: 'Alice' },
    );
    logger.info(
      `Bob: ${bob.musdBalance / 1_000_000n} MUSD, ${bobNoTokens / TOKEN_SCALE} NO tokens`,
      { agent: 'Bob' },
    );
  });
};
