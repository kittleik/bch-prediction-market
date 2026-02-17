/**
 * Scenario: Order Cancellation
 *
 * Tests cancel before fill for both BUY and SELL orders.
 * Verifies MUSD return (buy cancel) and token return (sell cancel).
 *
 * Agents: 2 (Alice, Bob)
 * Steps:
 *  1. Record Alice's MUSD balance
 *  2. Alice places BUY 5 YES @ $0.60 (no match, stays open)
 *  3. Verify order is open
 *  4. Alice cancels buy order
 *  5. Verify MUSD returned
 *  6. Cross-book: Alice BUY YES + Bob BUY NO → give Alice YES tokens
 *  7. Alice places SELL 3 YES @ $0.70 (no buyer, stays open)
 *  8. Alice cancels sell order
 *  9. Verify tokens returned
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';
import { MUSD_CATEGORY } from '../../config/musd.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;
const PRICE_SCALE = 100_000_000n;

export const orderCancellationDef: ScenarioDefinition = {
  id: 'orderCancellation',
  name: 'Order Cancellation',
  description:
    'Tests cancelling BUY and SELL orders before fill. ' +
    'Verifies MUSD return from buy cancel and token return from sell cancel.',
  agentCount: 2,
  estimatedDuration: '~120s',
  tags: ['cancel', 'coordinator-cancel'],
};

// =============================================================================
// Execute
// =============================================================================

export const orderCancellationExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const SHARES = 5n;
  const AMOUNT = SHARES * TOKEN_SCALE;
  const BUY_PRICE = 60_000_000n;  // $0.60
  const SELL_PRICE = 70_000_000n; // $0.70
  const CROSS_YES_PRICE = 60_000_000n;
  const CROSS_NO_PRICE = 40_000_000n;

  // Cancel params shared across cancels
  const cancelParams = {
    marketId,
    tokenCategory: marketData.yesCategory, // LE hex
    musdCategory: MUSD_CATEGORY,           // LE hex (from config)
  };

  // -------------------------------------------------------------------------
  // Step 1: Record Alice's initial MUSD balance
  // -------------------------------------------------------------------------
  let aliceMusdBefore: bigint;

  await ctx.step('Record Alice initial MUSD', async () => {
    aliceMusdBefore = alice.musdBalance;
    logger.info(`Alice MUSD: ${aliceMusdBefore / 1_000_000n}`, {
      agent: 'Alice',
    });
  });

  // -------------------------------------------------------------------------
  // Step 2: Alice places BUY 5 YES @ $0.60 (stays open, no matching NO)
  // -------------------------------------------------------------------------
  let buyResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Alice: BUY 5 YES @ $0.60', async () => {
    buyResult = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: AMOUNT,
      price: BUY_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!buyResult.success) {
      throw new Error(`Alice's buy order failed: ${buyResult.error}`);
    }

    logger.info(`Buy order placed: ${buyResult.orderId}`, { agent: 'Alice' });
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 3: Verify order is open
  // -------------------------------------------------------------------------
  await ctx.step('Verify buy order is open', async () => {
    ctx.assert(
      'Alice has 1 open order',
      alice.openOrders.length === 1,
      `Expected 1, got ${alice.openOrders.length}`,
    );
  });

  // -------------------------------------------------------------------------
  // Step 4: Cancel buy order
  // -------------------------------------------------------------------------
  let cancelBuyResult: Awaited<ReturnType<TradingAgent['cancelOrder']>>;

  await ctx.step('Alice: cancel buy order', async () => {
    cancelBuyResult = await alice.cancelOrder(buyResult!.orderId!, {
      ...cancelParams,
      pricePerToken: BUY_PRICE.toString(),
    });

    if (!cancelBuyResult.success) {
      throw new Error(`Cancel failed: ${cancelBuyResult.error}`);
    }

    logger.info(`Buy order cancelled, txid: ${cancelBuyResult.txid}`, {
      agent: 'Alice',
    });
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 5: Verify MUSD returned
  // -------------------------------------------------------------------------
  await ctx.step('Verify MUSD returned after buy cancel', async () => {
    await alice.refreshBalances();

    const aliceMusdAfter = alice.musdBalance;
    // MUSD should be back within ~1000 raw units (dust tolerance)
    // coordinatorCancel returns all MUSD to maker, excess BCH becomes miner fee
    const diff = aliceMusdBefore! - aliceMusdAfter;

    ctx.assert(
      'Buy cancel succeeded',
      cancelBuyResult!.success,
      `Cancel result: ${cancelBuyResult!.error}`,
    );

    ctx.assert(
      'MUSD returned to Alice (within tolerance)',
      diff >= -1000n && diff <= 1000n,
      `MUSD diff: ${diff} (before: ${aliceMusdBefore!}, after: ${aliceMusdAfter})`,
    );

    ctx.assert(
      'No open buy orders remaining',
      alice.openOrders.length === 0,
      `Open orders: ${alice.openOrders.length}`,
    );

    logger.info(`MUSD restored: diff=${diff}`, { agent: 'Alice' });
  });

  // -------------------------------------------------------------------------
  // Step 6: Refill market wallet (cancel TX consumed BCH)
  // -------------------------------------------------------------------------
  await ctx.step('Refill market wallet BCH', async () => {
    await ctx.refillMarketWallet(marketId);
    logger.info('Market wallet refilled with 50,000 sats');
    await ctx.sleep(ctx.config.delayMs);
  });

  // -------------------------------------------------------------------------
  // Step 7: Cross-book to give Alice YES tokens
  // -------------------------------------------------------------------------
  await ctx.step('Cross-book: give Alice YES tokens', async () => {
    const aliceBuy = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: AMOUNT,
      price: CROSS_YES_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceBuy.success) {
      throw new Error(`Alice cross-book buy failed: ${aliceBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs);

    const bobBuy = await bob.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: AMOUNT,
      price: CROSS_NO_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!bobBuy.success) {
      throw new Error(`Bob cross-book buy failed: ${bobBuy.error}`);
    }

    // Wait for settlement — cross-book needs matching + distribution TX + mempool
    // Retry up to 3 times with increasing waits
    let aliceYes = 0n;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await ctx.sleep(ctx.config.delayMs * 2);
      await alice.refreshBalances();
      aliceYes = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
      if (aliceYes > 0n) break;
      logger.debug(`Attempt ${attempt}: Alice has ${aliceYes} YES, waiting more...`, {
        agent: 'Alice',
      });
    }

    logger.info(`Alice now has ${aliceYes / TOKEN_SCALE} YES tokens`, {
      agent: 'Alice',
    });

    if (aliceYes === 0n) {
      throw new Error('Cross-book failed: Alice has no YES tokens');
    }
  });

  // -------------------------------------------------------------------------
  // Step 7: Alice places SELL 3 YES @ $0.70 (stays open)
  // -------------------------------------------------------------------------
  const SELL_AMOUNT = 3n * TOKEN_SCALE;
  let sellResult: Awaited<ReturnType<TradingAgent['placeLimitSellOrder']>>;
  let aliceYesBefore: bigint;

  await ctx.step('Alice: SELL 3 YES @ $0.70', async () => {
    aliceYesBefore = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;

    sellResult = await alice.placeLimitSellOrder({
      marketId,
      tokenType: 'yes',
      amount: SELL_AMOUNT,
      price: SELL_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!sellResult.success) {
      throw new Error(`Alice's sell order failed: ${sellResult.error}`);
    }

    logger.info(`Sell order placed: ${sellResult.orderId}`, { agent: 'Alice' });
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 8: Cancel sell order
  // -------------------------------------------------------------------------
  let cancelSellResult: Awaited<ReturnType<TradingAgent['cancelOrder']>>;

  await ctx.step('Alice: cancel sell order', async () => {
    cancelSellResult = await alice.cancelOrder(sellResult!.orderId!, {
      ...cancelParams,
      pricePerToken: SELL_PRICE.toString(),
    });

    if (!cancelSellResult.success) {
      throw new Error(`Sell cancel failed: ${cancelSellResult.error}`);
    }

    logger.info(`Sell order cancelled, txid: ${cancelSellResult.txid}`, {
      agent: 'Alice',
    });
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 9: Verify tokens returned
  // -------------------------------------------------------------------------
  await ctx.step('Verify tokens returned after sell cancel', async () => {
    await alice.refreshBalances();

    const aliceYesAfter = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;

    ctx.assert(
      'Sell cancel succeeded',
      cancelSellResult!.success,
      `Cancel result: ${cancelSellResult!.error}`,
    );

    ctx.assert(
      'YES tokens returned to Alice',
      aliceYesAfter === aliceYesBefore!,
      `Before: ${aliceYesBefore!}, after: ${aliceYesAfter}`,
    );

    const openSellOrders = alice.openOrders.filter((o) => o.side === 'sell');
    ctx.assert(
      'No open sell orders remaining',
      openSellOrders.length === 0,
      `Open sell orders: ${openSellOrders.length}`,
    );

    logger.info(
      `Tokens restored: ${aliceYesAfter / TOKEN_SCALE} YES (was ${aliceYesBefore! / TOKEN_SCALE})`,
      { agent: 'Alice' },
    );
  });
};
