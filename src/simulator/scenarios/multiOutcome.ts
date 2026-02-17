/**
 * Scenario: Multi-Outcome (Linked Markets)
 *
 * Tests linked market creation, cross-market trading, and resolution.
 * Creates a 3-outcome event (A, B, C), trades on markets A and B,
 * then resolves with Outcome A winning.
 *
 * Agents: 3 (Alice, Bob, Charlie)
 * Steps:
 *  1. Create 3-outcome linked event
 *  2. Fetch market data for each sub-market
 *  3. Trade on Market A (Alice BUY YES + Bob BUY NO)
 *  4. Trade on Market B (Charlie BUY YES + Alice BUY NO)
 *  5. Wait + verify pre-resolution tokens
 *  6. Resolve: Outcome A wins
 *  7. Verify resolution results
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;

export const multiOutcomeDef: ScenarioDefinition = {
  id: 'multiOutcome',
  name: 'Multi-Outcome (Linked Markets)',
  description:
    'Creates a 3-outcome linked event, trades on two markets, resolves with outcome A winning. ' +
    'Tests linked market creation, per-market wallets, and multi-market resolution.',
  agentCount: 3,
  estimatedDuration: '~180s',
  tags: ['multi-outcome', 'linked'],
};

// =============================================================================
// Execute
// =============================================================================

export const multiOutcomeExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const [alice, bob, charlie] = ctx.agents as TradingAgent[];
  const { logger } = ctx;

  const SHARES = 3n;
  const AMOUNT = SHARES * TOKEN_SCALE;
  const TRADE_PRICE = 50_000_000n; // $0.50

  // -------------------------------------------------------------------------
  // Step 1: Create 3-outcome linked event
  // -------------------------------------------------------------------------
  let linkedId: string;
  let marketIds: string[];
  let markets: Array<{
    id: string;
    outcome: string;
    yesCategory?: string;
    noCategory?: string;
  }>;

  await ctx.step('Create 3-outcome linked event', async () => {
    const result = await ctx.createLinkedMarkets({
      name: `[Sim] Multi-Outcome Test ${Date.now()}`,
      description: 'Simulator test: 3-outcome linked market',
      outcomes: ['Outcome A', 'Outcome B', 'Outcome C'],
    });

    linkedId = result.linkedId;
    marketIds = result.marketIds;
    markets = result.markets;

    logger.success(`Linked event created: ${linkedId}, ${marketIds.length} markets`, {
      step: 'create',
    });

    ctx.assert(
      'Linked market created with 3 sub-markets',
      markets.length === 3,
      `Expected 3 markets, got ${markets.length}`,
    );
  });

  await ctx.sleep(ctx.config.delayMs);

  // -------------------------------------------------------------------------
  // Step 2: Fetch market data for each sub-market
  // -------------------------------------------------------------------------
  type MarketInfo = ScenarioContext['marketData'] & { id: string; outcome: string };
  const marketInfos: MarketInfo[] = [];

  await ctx.step('Fetch market data for each sub-market', async () => {
    for (const m of markets) {
      const data = await ctx.fetchMarketData(m.id);
      marketInfos.push({ ...data, id: m.id, outcome: m.outcome });
      logger.debug(`Market ${m.outcome}: ${m.id} (pkh=${data.walletPublicKeyHash.slice(0, 8)}...)`, {
        step: 'fetch',
      });
    }
  });

  // -------------------------------------------------------------------------
  // Step 3: Trade on Market A (Alice BUY YES + Bob BUY NO)
  // -------------------------------------------------------------------------
  const mktA = marketInfos[0];

  await ctx.step(`Trade on Market A (${mktA.outcome})`, async () => {
    const aliceBuy = await alice.placeLimitBuyOrder({
      marketId: mktA.id,
      tokenType: 'yes',
      amount: AMOUNT,
      price: TRADE_PRICE,
      tokenCategory: mktA.yesCategory,
      coordinatorPkh: mktA.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceBuy.success) {
      throw new Error(`Alice Market A buy failed: ${aliceBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs);

    const bobBuy = await bob.placeLimitBuyOrder({
      marketId: mktA.id,
      tokenType: 'no',
      amount: AMOUNT,
      price: TRADE_PRICE,
      tokenCategory: mktA.noCategory,
      coordinatorPkh: mktA.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!bobBuy.success) {
      throw new Error(`Bob Market A buy failed: ${bobBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs * 2);
  });

  // -------------------------------------------------------------------------
  // Step 4: Trade on Market B (Charlie BUY YES + Alice BUY NO)
  // -------------------------------------------------------------------------
  const mktB = marketInfos[1];

  await ctx.step(`Trade on Market B (${mktB.outcome})`, async () => {
    const charlieBuy = await charlie.placeLimitBuyOrder({
      marketId: mktB.id,
      tokenType: 'yes',
      amount: AMOUNT,
      price: TRADE_PRICE,
      tokenCategory: mktB.yesCategory,
      coordinatorPkh: mktB.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!charlieBuy.success) {
      throw new Error(`Charlie Market B buy failed: ${charlieBuy.error}`);
    }

    await ctx.sleep(ctx.config.delayMs);

    const aliceBuyNo = await alice.placeLimitBuyOrder({
      marketId: mktB.id,
      tokenType: 'no',
      amount: AMOUNT,
      price: TRADE_PRICE,
      tokenCategory: mktB.noCategory,
      coordinatorPkh: mktB.walletPublicKeyHash,
      musdCategoryTxid: '',
    });

    if (!aliceBuyNo.success) {
      throw new Error(`Alice Market B NO buy failed: ${aliceBuyNo.error}`);
    }

    await ctx.sleep(ctx.config.delayMs * 2);
  });

  // -------------------------------------------------------------------------
  // Step 5: Verify pre-resolution tokens
  // -------------------------------------------------------------------------
  await ctx.step('Verify pre-resolution tokens', async () => {
    await alice.refreshBalances();
    await bob.refreshBalances();
    await charlie.refreshBalances();

    const aliceAYes = alice.tokenHoldings.get(mktA.yesCategoryTxid) ?? 0n;
    const bobANo = bob.tokenHoldings.get(mktA.noCategoryTxid) ?? 0n;
    const charlieBYes = charlie.tokenHoldings.get(mktB.yesCategoryTxid) ?? 0n;
    const aliceBNo = alice.tokenHoldings.get(mktB.noCategoryTxid) ?? 0n;

    ctx.assert(
      'Alice has A-YES tokens',
      aliceAYes === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceAYes}`,
    );

    ctx.assert(
      'Bob has A-NO tokens',
      bobANo === AMOUNT,
      `Expected ${AMOUNT}, got ${bobANo}`,
    );

    ctx.assert(
      'Charlie has B-YES tokens',
      charlieBYes === AMOUNT,
      `Expected ${AMOUNT}, got ${charlieBYes}`,
    );

    ctx.assert(
      'Alice has B-NO tokens',
      aliceBNo === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceBNo}`,
    );

    logger.info('Pre-resolution tokens verified', { step: 'verify' });
  });

  // -------------------------------------------------------------------------
  // Step 6: Resolve — Outcome A wins
  // -------------------------------------------------------------------------
  let resolveResults: Array<{
    marketId: string;
    outcome: string;
    result: string;
    txid?: string;
  }>;

  await ctx.step('Resolve: Outcome A wins', async () => {
    const result = await ctx.resolveLinkedMarkets(linkedId!, 0); // index 0 = Outcome A

    resolveResults = result.results;

    ctx.assert(
      'Linked resolution succeeded',
      result.success,
      'resolveLinkedMarkets returned false',
    );

    logger.success(`Linked markets resolved. Results: ${JSON.stringify(resolveResults.map(r => r.result))}`, {
      step: 'resolve',
    });

    await ctx.sleep(ctx.config.delayMs);
  });

  // -------------------------------------------------------------------------
  // Step 7: Verify resolution
  // -------------------------------------------------------------------------
  await ctx.step('Verify resolution results', async () => {
    // Market A: YES_WINS (outcome A won)
    const mktAResult = resolveResults.find((r) => r.marketId === mktA.id);
    ctx.assert(
      'Market A resolved YES_WINS',
      mktAResult?.result === 'YES_WINS',
      `Expected YES_WINS, got ${mktAResult?.result}`,
    );

    // Market B: NO_WINS (outcome A won, not B)
    const mktBResult = resolveResults.find((r) => r.marketId === mktB.id);
    ctx.assert(
      'Market B resolved NO_WINS',
      mktBResult?.result === 'NO_WINS',
      `Expected NO_WINS, got ${mktBResult?.result}`,
    );

    // Market C: NO_WINS (outcome A won, not C)
    const mktC = marketInfos[2];
    const mktCResult = resolveResults.find((r) => r.marketId === mktC.id);
    ctx.assert(
      'Market C resolved NO_WINS',
      mktCResult?.result === 'NO_WINS',
      `Expected NO_WINS, got ${mktCResult?.result}`,
    );

    // Token verification (tokens still held, no redemption)
    await alice.refreshBalances();
    const aliceAYes = alice.tokenHoldings.get(mktA.yesCategoryTxid) ?? 0n;
    const aliceBNo = alice.tokenHoldings.get(mktB.noCategoryTxid) ?? 0n;

    ctx.assert(
      'Alice holds A-YES (winning tokens)',
      aliceAYes === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceAYes}`,
    );

    ctx.assert(
      'Alice holds B-NO (winning on B — B resolved NO_WINS)',
      aliceBNo === AMOUNT,
      `Expected ${AMOUNT}, got ${aliceBNo}`,
    );

    logger.info(
      `Multi-outcome complete: A=YES_WINS, B=NO_WINS, C=NO_WINS. Alice has winning tokens on both.`,
    );
  });
};
