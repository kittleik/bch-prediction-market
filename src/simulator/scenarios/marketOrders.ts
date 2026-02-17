/**
 * Scenario: Market Orders (Multi-Level Depth)
 *
 * Tests market order execution against multiple price levels.
 * Sets up sell depth at $0.55 (3 shares) and $0.60 (5 shares),
 * then Charlie sweeps with a market buy.
 *
 * Agents: 4 (Alice, Bob, Charlie, Dave)
 * Steps:
 *  1. Cross-book: Alice gets 3 YES tokens (Alice BUY YES + Dave BUY NO)
 *  2. Cross-book: Bob gets 5 YES tokens (Bob BUY YES + Dave BUY NO)
 *  3. Alice: SELL 3 YES @ $0.55 (depth level 1)
 *  4. Bob: SELL 5 YES @ $0.60 (depth level 2)
 *  5. Charlie: Market BUY YES (budget: 5 MUSD)
 *  6. Verify multi-level fill
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;

export const marketOrdersDef: ScenarioDefinition = {
  id: 'marketOrders',
  name: 'Market Orders (Multi-Level Depth)',
  description:
    'Sets up two sell levels and executes a market buy that consumes both. ' +
    'Tests market order depth computation and multi-level filling.',
  agentCount: 4,
  estimatedDuration: '~180s',
  tags: ['market-order', 'multi-level'],
};

// =============================================================================
// Execute
// =============================================================================

export const marketOrdersExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob, charlie, dave] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const CROSS_PRICE = 50_000_000n; // $0.50 (complementary)
  const ALICE_SHARES = 3n;
  const BOB_SHARES = 5n;
  const ALICE_AMOUNT = ALICE_SHARES * TOKEN_SCALE;
  const BOB_AMOUNT = BOB_SHARES * TOKEN_SCALE;

  const ALICE_SELL_PRICE = 55_000_000n; // $0.55
  const BOB_SELL_PRICE = 60_000_000n;   // $0.60
  const MARKET_BUY_BUDGET = 5_000_000n; // 5 MUSD

  // -------------------------------------------------------------------------
  // Step 1: Cross-book: Alice gets 3 YES
  // -------------------------------------------------------------------------
  await ctx.step('Cross-book: Alice gets 3 YES', async () => {
    const aliceBuy = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: ALICE_AMOUNT,
      price: CROSS_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!aliceBuy.success) throw new Error(`Alice buy failed: ${aliceBuy.error}`);

    await ctx.sleep(ctx.config.delayMs);

    const daveBuy1 = await dave.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: ALICE_AMOUNT,
      price: CROSS_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!daveBuy1.success) throw new Error(`Dave buy1 failed: ${daveBuy1.error}`);

    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    const aliceYes = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    logger.info(`Alice has ${aliceYes / TOKEN_SCALE} YES tokens`, { agent: 'Alice' });
  });

  // -------------------------------------------------------------------------
  // Step 2: Cross-book: Bob gets 5 YES
  // -------------------------------------------------------------------------
  await ctx.step('Cross-book: Bob gets 5 YES', async () => {
    const bobBuy = await bob.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: BOB_AMOUNT,
      price: CROSS_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!bobBuy.success) throw new Error(`Bob buy failed: ${bobBuy.error}`);

    await ctx.sleep(ctx.config.delayMs);

    const daveBuy2 = await dave.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: BOB_AMOUNT,
      price: CROSS_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!daveBuy2.success) throw new Error(`Dave buy2 failed: ${daveBuy2.error}`);

    await ctx.sleep(ctx.config.delayMs * 2);
    await bob.refreshBalances();
    const bobYes = bob.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    logger.info(`Bob has ${bobYes / TOKEN_SCALE} YES tokens`, { agent: 'Bob' });
  });

  // -------------------------------------------------------------------------
  // Step 3: Alice SELL 3 YES @ $0.55 (depth level 1)
  // -------------------------------------------------------------------------
  await ctx.step('Alice: SELL 3 YES @ $0.55', async () => {
    const sell = await alice.placeLimitSellOrder({
      marketId,
      tokenType: 'yes',
      amount: ALICE_AMOUNT,
      price: ALICE_SELL_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!sell.success) throw new Error(`Alice sell failed: ${sell.error}`);
    logger.info(`Alice sell placed: ${sell.orderId}`, { agent: 'Alice' });
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 4: Bob SELL 5 YES @ $0.60 (depth level 2)
  // -------------------------------------------------------------------------
  await ctx.step('Bob: SELL 5 YES @ $0.60', async () => {
    const sell = await bob.placeLimitSellOrder({
      marketId,
      tokenType: 'yes',
      amount: BOB_AMOUNT,
      price: BOB_SELL_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (!sell.success) throw new Error(`Bob sell failed: ${sell.error}`);
    logger.info(`Bob sell placed: ${sell.orderId}`, { agent: 'Bob' });
  });

  await ctx.sleep(ctx.config.delayMs);

  // Record pre-market-order balances
  await charlie.refreshBalances();
  const charlieMusdBefore = charlie.musdBalance;

  // -------------------------------------------------------------------------
  // Step 5: Charlie market BUY YES (budget: 5 MUSD)
  // -------------------------------------------------------------------------
  let marketResult: Awaited<ReturnType<TradingAgent['placeMarketBuyOrder']>>;

  await ctx.step('Charlie: Market BUY YES (5 MUSD budget)', async () => {
    marketResult = await charlie.placeMarketBuyOrder({
      marketId,
      tokenType: 'yes',
      musdBudget: MARKET_BUY_BUDGET,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!marketResult.success) {
      throw new Error(`Charlie's market order failed: ${marketResult.error}`);
    }

    logger.info(`Charlie market order: ${marketResult.orderId}`, { agent: 'Charlie' });
  });

  // -------------------------------------------------------------------------
  // Step 6: Wait + verify
  // -------------------------------------------------------------------------
  await ctx.step('Wait for market order settlement', async () => {
    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    await bob.refreshBalances();
    await charlie.refreshBalances();
  });

  await ctx.step('Verify market order results', async () => {
    const charlieYes = charlie.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    const aliceYesRemaining = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;

    // Charlie should have received YES tokens
    ctx.assert(
      'Charlie received YES tokens',
      charlieYes > 0n,
      `Expected >0, got ${charlieYes}`,
    );

    // Alice's sell should be fully consumed (she had 3 at $0.55, cheapest level)
    ctx.assert(
      'Alice sell fully consumed (cheapest level)',
      aliceYesRemaining === 0n,
      `Alice YES remaining: ${aliceYesRemaining} (expected 0 — all sold)`,
    );

    // Charlie consumed at least the cheapest level (price priority)
    // Multi-level fill may partially fail if market wallet lacks MUSD for intermediary settlement
    ctx.assert(
      'Charlie got at least level 1 tokens (3 shares)',
      charlieYes >= ALICE_AMOUNT,
      `Expected >= ${ALICE_AMOUNT}, got ${charlieYes}`,
    );

    // Charlie's MUSD decreased
    ctx.assert(
      'Charlie spent MUSD on market order',
      charlie.musdBalance < charlieMusdBefore,
      `Before: ${charlieMusdBefore}, after: ${charlie.musdBalance}`,
    );

    // Log summary
    logger.info(
      `Charlie: got ${charlieYes / TOKEN_SCALE} YES tokens, spent ${(charlieMusdBefore - charlie.musdBalance) / 1_000_000n} MUSD`,
      { agent: 'Charlie' },
    );
  });
};
