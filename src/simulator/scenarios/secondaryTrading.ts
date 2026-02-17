/**
 * Scenario: Secondary Trading (BUY vs SELL)
 *
 * Tests the secondary market where a token holder sells to a new buyer.
 * Uses a cross-book to mint tokens first, then tests BUY vs SELL matching.
 *
 * Agents: 3 (Alice, Bob, Charlie)
 * Steps:
 *  1. Cross-book: Alice BUY YES + Bob BUY NO → Alice gets YES, Bob gets NO
 *  2. Wait + verify Alice has YES tokens
 *  3. Alice: SELL 3 YES @ $0.70 (locks tokens in SellOrder covenant)
 *  4. Charlie: BUY 3 YES @ $0.75 (triggers secondary match)
 *  5. Wait + refresh
 *  6. Verify token transfers and MUSD flows
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;

export const secondaryTradingDef: ScenarioDefinition = {
  id: 'secondaryTrading',
  name: 'Secondary Trading (BUY vs SELL)',
  description:
    'After cross-book minting gives Alice YES tokens, she sells some to Charlie. ' +
    'Tests secondary market matching (BUY vs SELL on same token).',
  agentCount: 3,
  estimatedDuration: '~120s',
  tags: ['secondary', 'sell'],
};

// =============================================================================
// Execute
// =============================================================================

export const secondaryTradingExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob, charlie] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const MINT_SHARES = 5n;
  const MINT_AMOUNT = MINT_SHARES * TOKEN_SCALE;
  const SELL_SHARES = 3n;
  const SELL_AMOUNT = SELL_SHARES * TOKEN_SCALE;

  const CROSS_YES_PRICE = 60_000_000n; // $0.60
  const CROSS_NO_PRICE = 40_000_000n;  // $0.40
  const SELL_PRICE = 70_000_000n;      // $0.70
  const BUY_PRICE = 75_000_000n;       // $0.75

  // -------------------------------------------------------------------------
  // Step 1: Cross-book to mint tokens
  // -------------------------------------------------------------------------
  await ctx.step('Cross-book: Alice BUY YES + Bob BUY NO', async () => {
    const aliceBuy = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: MINT_AMOUNT,
      price: CROSS_YES_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceBuy.success) {
      throw new Error(`Alice cross-book failed: ${aliceBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs);

    const bobBuy = await bob.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: MINT_AMOUNT,
      price: CROSS_NO_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!bobBuy.success) {
      throw new Error(`Bob cross-book failed: ${bobBuy.error}`);
    }
  });

  // -------------------------------------------------------------------------
  // Step 2: Wait + verify Alice has YES tokens
  // -------------------------------------------------------------------------
  await ctx.step('Wait for minting + verify tokens', async () => {
    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    await bob.refreshBalances();
    await charlie.refreshBalances();

    const aliceYes = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    logger.info(`Alice has ${aliceYes / TOKEN_SCALE} YES tokens`, {
      agent: 'Alice',
    });

    if (aliceYes < SELL_AMOUNT) {
      throw new Error(
        `Alice needs ${SELL_AMOUNT} YES tokens to sell, has ${aliceYes}`,
      );
    }
  });

  // Record balances before secondary trade
  const aliceMusdBefore = alice.musdBalance;
  const charlieMusdBefore = charlie.musdBalance;
  const aliceYesBefore = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;

  // -------------------------------------------------------------------------
  // Step 3: Alice SELL 3 YES @ $0.70
  // -------------------------------------------------------------------------
  let sellResult: Awaited<ReturnType<TradingAgent['placeLimitSellOrder']>>;

  await ctx.step('Alice: SELL 3 YES @ $0.70', async () => {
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
      throw new Error(`Alice's sell failed: ${sellResult.error}`);
    }

    logger.info(
      `Alice sell: ${sellResult.orderId} (fee=${sellResult.feeType})`,
      { agent: 'Alice' },
    );
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 4: Charlie BUY 3 YES @ $0.75 (triggers secondary match)
  // -------------------------------------------------------------------------
  let buyResult: Awaited<ReturnType<TradingAgent['placeLimitBuyOrder']>>;

  await ctx.step('Charlie: BUY 3 YES @ $0.75', async () => {
    buyResult = await charlie.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: SELL_AMOUNT,
      price: BUY_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!buyResult.success) {
      throw new Error(`Charlie's buy failed: ${buyResult.error}`);
    }

    logger.info(
      `Charlie buy: ${buyResult.orderId} (fee=${buyResult.feeType})`,
      { agent: 'Charlie' },
    );
  });

  // -------------------------------------------------------------------------
  // Step 5: Wait + refresh
  // -------------------------------------------------------------------------
  await ctx.step('Wait for secondary settlement', async () => {
    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    await charlie.refreshBalances();
  });

  // -------------------------------------------------------------------------
  // Step 6: Verify
  // -------------------------------------------------------------------------
  await ctx.step('Verify secondary trade results', async () => {
    const aliceYesAfter = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    const charlieYes = charlie.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;

    // Alice sold 3 of her 5 YES tokens → should have 2 left
    ctx.assert(
      'Alice has 2 YES remaining (sold 3 of 5)',
      aliceYesAfter === aliceYesBefore - SELL_AMOUNT,
      `Expected ${aliceYesBefore - SELL_AMOUNT}, got ${aliceYesAfter}`,
    );

    // Charlie received 3 YES tokens
    ctx.assert(
      'Charlie received 3 YES tokens',
      charlieYes === SELL_AMOUNT,
      `Expected ${SELL_AMOUNT}, got ${charlieYes}`,
    );

    // Alice's MUSD increased (received sale proceeds)
    ctx.assert(
      'Alice MUSD increased (sale proceeds)',
      alice.musdBalance > aliceMusdBefore,
      `Before: ${aliceMusdBefore}, after: ${alice.musdBalance}`,
    );

    // Charlie's MUSD decreased (paid for tokens)
    ctx.assert(
      'Charlie MUSD decreased (paid for tokens)',
      charlie.musdBalance < charlieMusdBefore,
      `Before: ${charlieMusdBefore}, after: ${charlie.musdBalance}`,
    );

    // Fee types (Alice's sell was first → maker, Charlie's buy was second → taker)
    ctx.assert(
      'Alice is maker (sell placed first)',
      sellResult!.feeType === 'maker',
      `Expected maker, got ${sellResult!.feeType}`,
    );

    ctx.assert(
      'Charlie is taker (buy placed second)',
      buyResult!.feeType === 'taker',
      `Expected taker, got ${buyResult!.feeType}`,
    );

    // Log summary
    const aliceMusdGain = alice.musdBalance - aliceMusdBefore;
    const charlieMusdSpent = charlieMusdBefore - charlie.musdBalance;
    logger.info(
      `Alice: sold ${SELL_SHARES} YES, gained ${aliceMusdGain / 1_000_000n} MUSD`,
      { agent: 'Alice' },
    );
    logger.info(
      `Charlie: bought ${SELL_SHARES} YES, spent ${charlieMusdSpent / 1_000_000n} MUSD`,
      { agent: 'Charlie' },
    );
  });
};
