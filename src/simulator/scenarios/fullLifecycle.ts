/**
 * Scenario: Full Lifecycle (Trade → Resolve)
 *
 * Tests the complete market lifecycle: create, trade, and resolve.
 * Redemption is not tested (API only supports demo wallets).
 *
 * Agents: 2 (Alice, Bob)
 * Steps:
 *  1. Cross-book: Alice BUY 10 YES @ $0.60 + Bob BUY 10 NO @ $0.40
 *  2. Verify tokens distributed
 *  3. Resolve market: YES wins (outcome = 1)
 *  4. Verify resolution status
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;

export const fullLifecycleDef: ScenarioDefinition = {
  id: 'fullLifecycle',
  name: 'Full Lifecycle (Trade → Resolve)',
  description:
    'Complete market lifecycle: create market, execute cross-book trade, resolve outcome. ' +
    'Redemption skipped (API limited to demo wallets).',
  agentCount: 2,
  estimatedDuration: '~90s',
  tags: ['lifecycle', 'resolve'],
};

// =============================================================================
// Execute
// =============================================================================

export const fullLifecycleExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob] = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;

  const SHARES = 10n;
  const AMOUNT = SHARES * TOKEN_SCALE;
  const YES_PRICE = 60_000_000n; // $0.60
  const NO_PRICE = 40_000_000n;  // $0.40

  // -------------------------------------------------------------------------
  // Step 1: Cross-book trade
  // -------------------------------------------------------------------------
  await ctx.step('Cross-book: Alice BUY YES + Bob BUY NO', async () => {
    const aliceBuy = await alice.placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: AMOUNT,
      price: YES_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceBuy.success) {
      throw new Error(`Alice buy failed: ${aliceBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs);

    const bobBuy = await bob.placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: AMOUNT,
      price: NO_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!bobBuy.success) {
      throw new Error(`Bob buy failed: ${bobBuy.error}`);
    }
  });

  // -------------------------------------------------------------------------
  // Step 2: Verify tokens
  // -------------------------------------------------------------------------
  await ctx.step('Verify token distribution', async () => {
    await ctx.sleep(ctx.config.delayMs * 2);
    await alice.refreshBalances();
    await bob.refreshBalances();

    const aliceYes = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    const bobNo = bob.tokenHoldings.get(marketData.noCategoryTxid) ?? 0n;

    ctx.assert(
      'Alice received 10 YES tokens',
      aliceYes === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceYes}`,
    );

    ctx.assert(
      'Bob received 10 NO tokens',
      bobNo === AMOUNT,
      `Expected ${AMOUNT}, got ${bobNo}`,
    );

    logger.info(
      `Tokens distributed: Alice=${aliceYes / TOKEN_SCALE} YES, Bob=${bobNo / TOKEN_SCALE} NO`,
    );
  });

  // -------------------------------------------------------------------------
  // Step 3: Resolve market — YES wins
  // -------------------------------------------------------------------------
  let resolveResult: { success: boolean; txid?: string };

  await ctx.step('Resolve market: YES wins', async () => {
    resolveResult = await ctx.resolveMarket(marketId, 1); // 1 = YES wins

    if (!resolveResult.success) {
      throw new Error('Market resolution failed');
    }

    logger.success(`Market resolved: YES wins (txid: ${resolveResult.txid})`, {
      txid: resolveResult.txid,
    });

    await ctx.sleep(ctx.config.delayMs);
  });

  // -------------------------------------------------------------------------
  // Step 4: Verify resolution
  // -------------------------------------------------------------------------
  await ctx.step('Verify resolution', async () => {
    await alice.refreshBalances();
    await bob.refreshBalances();

    // Resolution succeeded
    ctx.assert(
      'Resolution succeeded',
      resolveResult!.success,
      'resolveMarket returned false',
    );

    ctx.assert(
      'Resolution txid returned',
      !!resolveResult!.txid,
      'No txid in resolve response',
    );

    // Tokens still held (redemption not performed)
    const aliceYes = alice.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n;
    const bobNo = bob.tokenHoldings.get(marketData.noCategoryTxid) ?? 0n;

    ctx.assert(
      'Alice still holds YES tokens (winning)',
      aliceYes === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceYes}`,
    );

    ctx.assert(
      'Bob still holds NO tokens (losing)',
      bobNo === AMOUNT,
      `Expected ${AMOUNT}, got ${bobNo}`,
    );

    // Verify market status via API
    try {
      const resp = await fetch(`${ctx.coordinatorUrl}/markets/${marketId}`);
      if (resp.ok) {
        const market = await resp.json();
        const status = market.status || market.market?.status;
        ctx.assert(
          'Market status is resolved',
          status === 'resolved',
          `Expected 'resolved', got '${status}'`,
        );
      }
    } catch {
      logger.warn('Could not verify market status via API');
    }

    logger.info(
      `Lifecycle complete: Alice=${aliceYes / TOKEN_SCALE} YES (winner), Bob=${bobNo / TOKEN_SCALE} NO`,
    );
  });
};
