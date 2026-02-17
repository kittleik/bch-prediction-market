/**
 * Scenario: Stress Test (Random Trading)
 *
 * Runs N rounds of random trading actions to test system stability.
 * Actions: BUY, SELL, CANCEL — weighted by agent state.
 * Failures are expected and logged as warnings (not fatal).
 *
 * Agents: 5
 * Steps:
 *  1. Seed: 2 cross-books to give agents YES/NO tokens
 *  2. Run N rounds of random actions
 *  3. Final settlement + refresh
 *  4. Verify stability assertions
 */

import type { ScenarioDefinition, ScenarioContext } from '../types.js';
import type { TradingAgent } from '../agent.js';
import { MUSD_CATEGORY } from '../../config/musd.js';

// =============================================================================
// Definition
// =============================================================================

const TOKEN_SCALE = 100_000n;

export const stressTestDef: ScenarioDefinition = {
  id: 'stressTest',
  name: 'Stress Test (Random Trading)',
  description:
    'Runs multiple rounds of random BUY/SELL/CANCEL actions to verify system stability. ' +
    'Failures are tolerated — tests that the system does not crash under load.',
  agentCount: 5,
  estimatedDuration: '~5-10min',
  tags: ['stress', 'random', 'stability'],
};

// =============================================================================
// Helpers
// =============================================================================

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomPrice(): bigint {
  // $0.30 to $0.70, step $0.05
  const steps = randomInt(6, 14); // 6=$0.30, 14=$0.70
  return BigInt(steps) * 5_000_000n;
}

function randomShares(): bigint {
  return BigInt(randomInt(1, 5));
}

type Action = 'buy_yes' | 'buy_no' | 'sell_yes' | 'sell_no' | 'cancel';

function pickWeightedAction(
  canBuy: boolean,
  canSell: boolean,
  canCancel: boolean,
): Action | null {
  const actions: { action: Action; weight: number }[] = [];

  if (canBuy) {
    actions.push({ action: 'buy_yes', weight: 25 });
    actions.push({ action: 'buy_no', weight: 25 });
  }
  if (canSell) {
    actions.push({ action: 'sell_yes', weight: 15 });
    actions.push({ action: 'sell_no', weight: 10 });
  }
  if (canCancel) {
    actions.push({ action: 'cancel', weight: 25 });
  }

  if (actions.length === 0) return null;

  const totalWeight = actions.reduce((sum, a) => sum + a.weight, 0);
  let roll = Math.random() * totalWeight;
  for (const a of actions) {
    roll -= a.weight;
    if (roll <= 0) return a.action;
  }
  return actions[actions.length - 1].action;
}

// =============================================================================
// Execute
// =============================================================================

export const stressTestExecute = async (
  ctx: ScenarioContext,
): Promise<void> => {
  const agents = ctx.agents as TradingAgent[];
  const { marketId, marketData, logger } = ctx;
  const ROUNDS = ctx.config.rounds ?? 15;

  let successfulTrades = 0;
  let completedRounds = 0;

  // -------------------------------------------------------------------------
  // Step 1: Seed — give agents[0] and agents[1] tokens via cross-book
  // -------------------------------------------------------------------------
  await ctx.step('Seed: cross-book minting', async () => {
    const SEED_AMOUNT = 5n * TOKEN_SCALE;
    const SEED_PRICE = 50_000_000n;

    // Cross-book 1: agent0 gets YES, agent1 gets NO
    const buy1 = await agents[0].placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: SEED_AMOUNT,
      price: SEED_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (buy1.success) successfulTrades++;

    await ctx.sleep(ctx.config.delayMs);

    const buy2 = await agents[1].placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: SEED_AMOUNT,
      price: SEED_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (buy2.success) successfulTrades++;

    await ctx.sleep(ctx.config.delayMs * 2);

    // Cross-book 2: agent2 gets YES, agent3 gets NO
    const buy3 = await agents[2].placeLimitBuyOrder({
      marketId,
      tokenType: 'yes',
      amount: SEED_AMOUNT,
      price: SEED_PRICE,
      tokenCategory: marketData.yesCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (buy3.success) successfulTrades++;

    await ctx.sleep(ctx.config.delayMs);

    const buy4 = await agents[3].placeLimitBuyOrder({
      marketId,
      tokenType: 'no',
      amount: SEED_AMOUNT,
      price: SEED_PRICE,
      tokenCategory: marketData.noCategory,
      coordinatorPkh: marketData.walletPublicKeyHash,
      musdCategoryTxid: '',
    });
    if (buy4.success) successfulTrades++;

    await ctx.sleep(ctx.config.delayMs * 2);

    // Refresh all
    for (const agent of agents) {
      await agent.refreshBalances();
    }

    logger.info('Seed complete — agents have initial tokens', { step: 'seed' });
  });

  // -------------------------------------------------------------------------
  // Step 2: Random rounds
  // -------------------------------------------------------------------------
  await ctx.step(`Run ${ROUNDS} random rounds`, async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      // Pick random agent
      const agent = agents[randomInt(0, agents.length - 1)];

      // Determine what actions are available
      const canBuy = agent.musdBalance > 5_000_000n;
      const hasYes = (agent.tokenHoldings.get(marketData.yesCategoryTxid) ?? 0n) > 0n;
      const hasNo = (agent.tokenHoldings.get(marketData.noCategoryTxid) ?? 0n) > 0n;
      const canSell = hasYes || hasNo;
      const canCancel = agent.openOrders.length > 0;

      const action = pickWeightedAction(canBuy, canSell, canCancel);
      if (!action) {
        logger.debug(`Round ${round}: ${agent.name} — no actions available, skip`, {
          step: `round-${round}`,
        });
        completedRounds++;
        continue;
      }

      logger.info(`Round ${round}/${ROUNDS}: ${agent.name} → ${action}`, {
        step: `round-${round}`,
      });

      try {
        switch (action) {
          case 'buy_yes':
          case 'buy_no': {
            const tokenType = action === 'buy_yes' ? 'yes' : 'no';
            const price = randomPrice();
            const amount = randomShares() * TOKEN_SCALE;
            const category = tokenType === 'yes' ? marketData.yesCategory : marketData.noCategory;

            const result = await agent.placeLimitBuyOrder({
              marketId,
              tokenType: tokenType as 'yes' | 'no',
              amount,
              price,
              tokenCategory: category,
              coordinatorPkh: marketData.walletPublicKeyHash,
              musdCategoryTxid: '',
            });

            if (result.success) successfulTrades++;
            else logger.warn(`${agent.name} buy failed: ${result.error}`, { agent: agent.name });
            break;
          }

          case 'sell_yes':
          case 'sell_no': {
            const tokenType = action === 'sell_yes' ? 'yes' : 'no';
            const catTxid = tokenType === 'yes' ? marketData.yesCategoryTxid : marketData.noCategoryTxid;
            const catLE = tokenType === 'yes' ? marketData.yesCategory : marketData.noCategory;
            const held = agent.tokenHoldings.get(catTxid) ?? 0n;

            if (held <= 0n) {
              logger.debug(`${agent.name}: no ${tokenType} tokens to sell`, { agent: agent.name });
              break;
            }

            const maxShares = held / TOKEN_SCALE;
            const shares = maxShares >= 1n ? BigInt(randomInt(1, Number(maxShares > 5n ? 5n : maxShares))) : 1n;
            const amount = shares * TOKEN_SCALE;
            const price = randomPrice();

            const result = await agent.placeLimitSellOrder({
              marketId,
              tokenType: tokenType as 'yes' | 'no',
              amount,
              price,
              tokenCategory: catLE,
              coordinatorPkh: marketData.walletPublicKeyHash,
              musdCategoryTxid: '',
            });

            if (result.success) successfulTrades++;
            else logger.warn(`${agent.name} sell failed: ${result.error}`, { agent: agent.name });
            break;
          }

          case 'cancel': {
            if (agent.openOrders.length === 0) break;
            const order = agent.openOrders[randomInt(0, agent.openOrders.length - 1)];
            const catLE = order.tokenType === 'yes' ? marketData.yesCategory : marketData.noCategory;

            const result = await agent.cancelOrder(order.orderId, {
              marketId,
              tokenCategory: catLE,
              pricePerToken: order.price,
              musdCategory: MUSD_CATEGORY,
            });

            if (result.success) logger.info(`${agent.name} cancelled ${order.orderId}`, { agent: agent.name });
            else logger.warn(`${agent.name} cancel failed: ${result.error}`, { agent: agent.name });
            break;
          }
        }
      } catch (err: any) {
        logger.warn(`Round ${round} error (non-fatal): ${err.message}`, {
          step: `round-${round}`,
        });
      }

      completedRounds++;

      // Brief delay between rounds
      await ctx.sleep(ctx.config.delayMs);

      // Periodic refresh (every 5 rounds)
      if (round % 5 === 0) {
        for (const a of agents) {
          await a.refreshBalances();
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // Step 3: Final settlement
  // -------------------------------------------------------------------------
  await ctx.step('Final settlement', async () => {
    await ctx.sleep(ctx.config.delayMs * 2);
    for (const agent of agents) {
      await agent.refreshBalances();
    }
  });

  // -------------------------------------------------------------------------
  // Step 4: Assertions
  // -------------------------------------------------------------------------
  await ctx.step('Verify stability', async () => {
    // 1. Scenario completed without throwing (we got here)
    ctx.assert(
      'No unhandled errors (scenario completed)',
      true,
      'Scenario reached assertion phase',
    );

    // 2. At least 1 successful trade
    ctx.assert(
      'At least 1 successful trade executed',
      successfulTrades >= 1,
      `Successful trades: ${successfulTrades}`,
    );

    // 3. All MUSD balances >= 0 (no impossible negative)
    let allNonNegative = true;
    for (const agent of agents) {
      if (agent.musdBalance < 0n) {
        allNonNegative = false;
        logger.error(`${agent.name} has negative MUSD: ${agent.musdBalance}`, {
          agent: agent.name,
        });
      }
    }
    ctx.assert(
      'All agent MUSD balances >= 0',
      allNonNegative,
      'Found negative MUSD balance',
    );

    // 4. All rounds completed
    ctx.assert(
      `All ${ROUNDS} rounds completed`,
      completedRounds === ROUNDS,
      `Completed ${completedRounds}/${ROUNDS}`,
    );

    // Log summary
    logger.info(
      `Stress test: ${completedRounds} rounds, ${successfulTrades} trades`,
      { step: 'summary' },
    );
    for (const agent of agents) {
      logger.info(
        `${agent.name}: ${agent.musdBalance / 1_000_000n} MUSD, ${agent.openOrders.length} open, ${agent.tokenHoldings.size} token types`,
        { agent: agent.name },
      );
    }
  });
};
