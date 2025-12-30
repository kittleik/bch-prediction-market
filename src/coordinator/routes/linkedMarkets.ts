/**
 * Coordinator Linked Markets Routes
 *
 * Routes for linked binary markets management.
 * Linked markets are multiple binary YES/NO markets for mutually exclusive outcomes.
 *
 * - POST /linked-markets - Create linked market group
 * - GET /linked-markets - List all groups
 * - GET /linked-markets/:id - Get group details
 * - POST /linked-markets/:id/resolve - Resolve all linked markets
 * - GET /linked-markets/:id/prices - Get current prices
 */

import { Hono } from 'hono';
import {
  TransactionBuilder,
  Contract,
} from 'cashscript';
import { coordinator, oracle, hexToBin } from '../../../scripts/common.js';
import { getMusdCategoryBytes } from '../../config/musd.js';
import type { StoredMarket, LinkedMarkets } from '../types.js';
import { getMarketRegistry, getLinkedMarketsRegistry, getProvider } from '../state.js';
import ConditionalTokensArtifact from '../../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };

export const linkedMarketRoutes = new Hono();

// Get state references
const provider = getProvider();
const marketRegistry = getMarketRegistry();
const linkedMarketsRegistry = getLinkedMarketsRegistry();

/**
 * Create a new linked markets group
 *
 * Creates multiple binary markets (one per outcome) that are linked together.
 * Each market is a "Does X win?" YES/NO binary market.
 *
 * POST /linked-markets
 * Body: { name, description, outcomes[], minResolutionBlock }
 */
linkedMarketRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const { name, description, outcomes, minResolutionBlock } = body;

    // Validation
    if (!name || typeof name !== 'string') {
      return c.json({ error: 'name is required' }, 400);
    }
    if (!outcomes || !Array.isArray(outcomes) || outcomes.length < 2) {
      return c.json({ error: 'outcomes must be an array with at least 2 elements' }, 400);
    }
    if (outcomes.length > 256) {
      return c.json({ error: 'Maximum 256 outcomes allowed' }, 400);
    }
    if (minResolutionBlock === undefined || minResolutionBlock === null || typeof minResolutionBlock !== 'number') {
      return c.json({ error: 'minResolutionBlock is required' }, 400);
    }

    const linkedId = crypto.randomUUID();
    const marketIds: string[] = [];

    console.log(`\n[Coordinator] Creating linked markets: ${name}`);
    console.log(`  Outcomes: ${outcomes.length}`);

    // Create a binary market for each outcome
    for (let i = 0; i < outcomes.length; i++) {
      const outcome = outcomes[i];
      const marketId = crypto.randomUUID();
      marketIds.push(marketId);

      const question = `Does "${outcome}" win?`;

      const storedMarket: StoredMarket = {
        id: marketId,
        question,
        oraclePk: oracle.publicKeyHex,
        minResolutionBlock,
        createdAt: new Date().toISOString(),
        status: 'pending',
        linkedGroupId: linkedId,     // Link back to the group
        linkedOutcomeIndex: i,       // Which outcome this market represents
      };

      marketRegistry.set(marketId, storedMarket);
      console.log(`  Created market ${i}: ${question} (${marketId.slice(0, 8)}...)`);
    }

    // Create the linked markets group
    const linkedMarkets: LinkedMarkets = {
      id: linkedId,
      name,
      description: description || '',
      outcomes,
      marketIds,
      oraclePk: oracle.publicKeyHex,
      minResolutionBlock,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    linkedMarketsRegistry.set(linkedId, linkedMarkets);

    console.log(`[Coordinator] Linked markets group created: ${linkedId}`);

    return c.json({
      success: true,
      linkedMarkets,
      markets: marketIds.map((id, i) => ({
        id,
        outcome: outcomes[i],
        question: `Does "${outcomes[i]}" win?`,
      })),
      message: 'Linked markets created. Activate each market individually with /markets/:id/activate',
    });

  } catch (error: any) {
    console.error('[Coordinator] Linked markets creation failed:', error);
    return c.json({ error: error.message }, 500);
  }
});

/**
 * List all linked markets groups
 */
linkedMarketRoutes.get('/', (c) => {
  const groups = Array.from(linkedMarketsRegistry.values());
  return c.json(groups);
});

/**
 * Get a specific linked markets group
 */
linkedMarketRoutes.get('/:id', (c) => {
  const id = c.req.param('id');
  const linked = linkedMarketsRegistry.get(id);

  if (!linked) {
    return c.json({ error: 'Linked markets group not found' }, 404);
  }

  // Include full market details
  const markets = linked.marketIds.map((marketId, i) => {
    const market = marketRegistry.get(marketId);
    return {
      id: marketId,
      outcome: linked.outcomes[i],
      status: market?.status || 'unknown',
      yesCategory: market?.yesCategoryTxid,
      noCategory: market?.noCategoryTxid,
    };
  });

  return c.json({
    ...linked,
    markets,
  });
});

/**
 * Resolve all linked markets
 *
 * Declares one outcome as the winner.
 * - Winner's market: YES wins (outcome = 1)
 * - All other markets: NO wins (outcome = 0)
 *
 * POST /linked-markets/:id/resolve
 * Body: { winningOutcomeIndex }
 */
linkedMarketRoutes.post('/:id/resolve', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { winningOutcomeIndex } = body;

    const linked = linkedMarketsRegistry.get(id);
    if (!linked) {
      return c.json({ error: 'Linked markets group not found' }, 404);
    }

    if (linked.status === 'resolved') {
      return c.json({
        error: 'Already resolved',
        winningOutcome: linked.outcomes[linked.winningOutcomeIndex!],
      }, 400);
    }

    if (winningOutcomeIndex === undefined ||
        winningOutcomeIndex < 0 ||
        winningOutcomeIndex >= linked.outcomes.length) {
      return c.json({
        error: 'Invalid winningOutcomeIndex',
        validRange: `0 to ${linked.outcomes.length - 1}`,
        outcomes: linked.outcomes,
      }, 400);
    }

    // Check all markets are active
    const inactiveMarkets = linked.marketIds.filter(marketId => {
      const market = marketRegistry.get(marketId);
      return market?.status !== 'active';
    });

    if (inactiveMarkets.length > 0) {
      return c.json({
        error: 'Not all markets are active',
        inactiveCount: inactiveMarkets.length,
        message: 'All linked markets must be activated before resolution',
      }, 400);
    }

    console.log(`\n[Coordinator] Resolving linked markets: ${linked.name}`);
    console.log(`  Winner: ${linked.outcomes[winningOutcomeIndex]} (index ${winningOutcomeIndex})`);

    const resolutionResults: Array<{
      marketId: string;
      outcome: string;
      result: 'YES_WINS' | 'NO_WINS';
      txid?: string;
      error?: string;
    }> = [];

    // Resolve each market
    for (let i = 0; i < linked.marketIds.length; i++) {
      const marketId = linked.marketIds[i];
      const market = marketRegistry.get(marketId);

      if (!market) {
        resolutionResults.push({
          marketId,
          outcome: linked.outcomes[i],
          result: 'NO_WINS',
          error: 'Market not found',
        });
        continue;
      }

      // Winner market: YES wins (outcome = 1)
      // Loser markets: NO wins (outcome = 0)
      const isWinner = i === winningOutcomeIndex;
      const outcomeValue = isWinner ? 1 : 0;

      try {
        // Build oracle message: 1 byte outcome
        const oracleMessage = new Uint8Array([outcomeValue]);
        const oracleSignature = oracle.signSchnorr(oracleMessage);

        // Get contract UTXO - use stored oracle public key
        const yesCategoryBytes = hexToBin(market.yesCategory!);
        const noCategoryBytes = hexToBin(market.noCategory!);
        const musdCategoryBytes = getMusdCategoryBytes();
        const storedOraclePk = hexToBin(market.oraclePk);

        const contract = new Contract(
          ConditionalTokensArtifact,
          [yesCategoryBytes, noCategoryBytes, storedOraclePk, BigInt(market.minResolutionBlock), musdCategoryBytes],
          { provider },
        );

        const contractUtxos = await provider.getUtxos(contract.tokenAddress);
        const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');

        if (!stateUtxo) {
          resolutionResults.push({
            marketId,
            outcome: linked.outcomes[i],
            result: isWinner ? 'YES_WINS' : 'NO_WINS',
            error: 'Contract state UTXO not found',
          });
          continue;
        }

        // Get current block height for locktime
        const blockHeight = await provider.getBlockHeight();

        // Build resolution transaction
        const tx = new TransactionBuilder({ provider })
          .setLocktime(blockHeight)
          .addInput(stateUtxo, contract.unlock.resolve(oracleSignature, oracleMessage))
          .addOutput({
            to: contract.tokenAddress,
            amount: stateUtxo.satoshis > 2000n ? stateUtxo.satoshis - 1000n : 1000n,
            token: {
              category: stateUtxo.token!.category,
              amount: 0n,
              nft: {
                capability: 'mutable',
                // Update state: byte 0 = resolved (1), byte 1 = outcome
                commitment: outcomeValue === 1 ? '0101' : '0100',
              },
            },
          });

        const txHex = await tx.build();
        const txid = await provider.sendRawTransaction(txHex);

        // Update market
        market.outcome = isWinner ? 'yes' : 'no';
        market.resolutionTxid = txid;
        market.resolvedAt = new Date().toISOString();
        marketRegistry.set(marketId, market);

        resolutionResults.push({
          marketId,
          outcome: linked.outcomes[i],
          result: isWinner ? 'YES_WINS' : 'NO_WINS',
          txid,
        });

        console.log(`  Resolved ${linked.outcomes[i]}: ${isWinner ? 'YES WINS' : 'NO WINS'} (${txid.slice(0, 8)}...)`);

        // Small delay between transactions
        await new Promise(r => setTimeout(r, 1000));

      } catch (error: any) {
        resolutionResults.push({
          marketId,
          outcome: linked.outcomes[i],
          result: isWinner ? 'YES_WINS' : 'NO_WINS',
          error: error.message,
        });
        console.error(`  Failed to resolve ${linked.outcomes[i]}: ${error.message}`);
      }
    }

    // Update linked markets group
    linked.status = 'resolved';
    linked.winningOutcomeIndex = winningOutcomeIndex;
    linked.resolvedAt = new Date().toISOString();
    linkedMarketsRegistry.set(id, linked);

    const successCount = resolutionResults.filter(r => r.txid).length;
    const failCount = resolutionResults.filter(r => r.error).length;

    return c.json({
      success: successCount === linked.marketIds.length,
      linkedId: id,
      winningOutcome: linked.outcomes[winningOutcomeIndex],
      winningOutcomeIndex,
      results: resolutionResults,
      summary: {
        total: linked.marketIds.length,
        resolved: successCount,
        failed: failCount,
      },
    });

  } catch (error: any) {
    console.error('[Coordinator] Linked markets resolution failed:', error);
    return c.json({ error: error.message }, 500);
  }
});

/**
 * Get current prices/probabilities for a linked markets group
 *
 * In an efficient market with arbitrage, prices should sum to ~1.0
 */
linkedMarketRoutes.get('/:id/prices', async (c) => {
  try {
    const id = c.req.param('id');
    const linked = linkedMarketsRegistry.get(id);

    if (!linked) {
      return c.json({ error: 'Linked markets group not found' }, 404);
    }

    // TODO: Integrate with orderbook to get current market prices
    // For now, return a placeholder
    return c.json({
      linkedId: id,
      name: linked.name,
      outcomes: linked.outcomes.map((outcome, i) => ({
        index: i,
        name: outcome,
        marketId: linked.marketIds[i],
        // In production, fetch from orderbook
        yesPrice: null,
        noPrice: null,
      })),
      message: 'Price data requires orderbook integration',
    });

  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});
