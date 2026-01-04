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
  SignatureTemplate,
  Contract,
} from 'cashscript';
import { coordinator, oracle, hexToBin } from '../../../scripts/common.js';
import { getMusdCategoryBytes } from '../../config/musd.js';
import { TOTAL_TOKEN_SUPPLY } from '../../sdk/types.js';
import type { StoredMarket, LinkedMarkets } from '../types.js';
import { getMarketRegistry, getLinkedMarketsRegistry, getProvider } from '../state.js';
import { registerWithOrderBook } from '../utils.js';
import { isValidCategory, isValidSubcategory, isValidCompetition, getCompetitionName, MARKET_CATEGORIES } from '../../constants/categories.js';
import ConditionalTokensArtifact from '../../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };

export const linkedMarketRoutes = new Hono();

// Get state references
const provider = getProvider();
const marketRegistry = getMarketRegistry();
const linkedMarketsRegistry = getLinkedMarketsRegistry();

/**
 * Outcome input - can be a string or object with name, description, and resolutionCriteria
 */
type OutcomeInput = string | { name: string; description?: string; resolutionCriteria?: string };

/**
 * Create a new linked markets group
 *
 * Creates multiple binary markets (one per outcome) that are linked together.
 * Each market is a "Does X win?" YES/NO binary market.
 *
 * POST /linked-markets
 * Body: {
 *   name, description, outcomes[],
 *   minResolutionBlock?, category?, subcategory?, competition?, resolutionDate?, resolutionCriteria?,
 *   autoActivate?: boolean  // If true, instantly create and activate all markets
 * }
 *
 * outcomes can be:
 *   - string[] - just outcome names
 *   - Array<{ name: string; description?: string; resolutionCriteria?: string }> - with per-outcome details
 */
linkedMarketRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const {
      name,
      description,
      outcomes,
      minResolutionBlock = 0,  // Default to 0, same as binary markets
      category,
      subcategory,
      competition,
      resolutionDate,
      resolutionCriteria,
      autoActivate = false,  // If true, instantly activate all markets with full token supply
    } = body;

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

    // Normalize outcomes to extract names, descriptions, and resolutionCriteria
    const normalizedOutcomes: Array<{ name: string; description?: string; resolutionCriteria?: string }> = outcomes.map((o: OutcomeInput) => {
      if (typeof o === 'string') {
        return { name: o };
      }
      if (typeof o === 'object' && o !== null && typeof o.name === 'string') {
        return { name: o.name, description: o.description, resolutionCriteria: o.resolutionCriteria };
      }
      throw new Error('Invalid outcome format: must be string or { name: string; description?: string; resolutionCriteria?: string }');
    });

    // Extract just the names for storage in LinkedMarkets.outcomes
    const outcomeNames = normalizedOutcomes.map(o => o.name);

    // Validate category if provided
    if (category && !isValidCategory(category)) {
      return c.json({
        error: 'Invalid category',
        validCategories: Object.keys(MARKET_CATEGORIES),
      }, 400);
    }

    // Validate subcategory if provided (must match category)
    if (subcategory && category && !isValidSubcategory(category, subcategory)) {
      return c.json({
        error: 'Invalid subcategory for category',
        category,
        validSubcategories: MARKET_CATEGORIES[category as keyof typeof MARKET_CATEGORIES],
      }, 400);
    }

    // Validate competition if provided (must match subcategory)
    let competitionName: string | undefined;
    if (competition && subcategory) {
      if (!isValidCompetition(subcategory, competition)) {
        return c.json({
          error: 'Invalid competition for subcategory',
          subcategory,
        }, 400);
      }
      competitionName = getCompetitionName(competition) || undefined;
    }

    // Validate resolutionDate if provided (must be in the future)
    let parsedResolutionDate: string | undefined;
    if (resolutionDate) {
      const date = new Date(resolutionDate);
      if (isNaN(date.getTime())) {
        return c.json({ error: 'Invalid resolutionDate format' }, 400);
      }
      if (date.getTime() <= Date.now()) {
        return c.json({ error: 'resolutionDate must be in the future' }, 400);
      }
      parsedResolutionDate = date.toISOString();
    }

    const linkedId = crypto.randomUUID();
    const marketIds: string[] = [];
    const activatedMarkets: StoredMarket[] = [];

    console.log(`\n[Coordinator] Creating linked markets: ${name}`);
    console.log(`  Outcomes: ${normalizedOutcomes.length}`);
    console.log(`  Auto-activate: ${autoActivate}`);
    if (category) console.log(`  Category: ${category}${subcategory ? ` > ${subcategory}` : ''}`);

    const sigTemplate = autoActivate ? new SignatureTemplate(coordinator.privateKey) : null;
    const musdCategoryBytes = autoActivate ? getMusdCategoryBytes() : null;

    // Create a binary market for each outcome
    for (let i = 0; i < normalizedOutcomes.length; i++) {
      const outcome = normalizedOutcomes[i];
      const marketId = crypto.randomUUID();
      marketIds.push(marketId);

      const question = `Does "${outcome.name}" win?`;

      // Build market description:
      // 1. Use per-outcome description if provided
      // 2. Otherwise combine group description with outcome name
      let marketDescription: string | undefined;
      if (outcome.description) {
        // Per-outcome description takes precedence
        marketDescription = outcome.description;
      } else if (description) {
        // Fall back to group description with outcome context
        marketDescription = `${description}\n\nThis market is for: "${outcome.name}"`;
      }

      // Build resolution criteria:
      // 1. Use per-outcome resolutionCriteria if provided
      // 2. Otherwise fall back to group-level resolutionCriteria
      const marketResolutionCriteria = outcome.resolutionCriteria || resolutionCriteria || undefined;

      let storedMarket: StoredMarket = {
        id: marketId,
        question,
        oraclePk: oracle.publicKeyHex,
        minResolutionBlock,
        createdAt: new Date().toISOString(),
        status: 'pending',
        linkedGroupId: linkedId,     // Link back to the group
        linkedOutcomeIndex: i,       // Which outcome this market represents
        // Category/metadata fields (inherited from group)
        category: category || undefined,
        subcategory: subcategory || undefined,
        competition: competition || undefined,
        competitionName: competitionName,
        description: marketDescription,
        resolutionDate: parsedResolutionDate,
        resolutionCriteria: marketResolutionCriteria,
        // Auto-populated group fields
        isPartOfGroup: true,
        groupId: linkedId,
        groupName: name,
        totalOutcomes: normalizedOutcomes.length,
      };

      // If autoActivate, create tokens and activate the market
      if (autoActivate && sigTemplate && musdCategoryBytes) {
        console.log(`  [${i}] Activating market: ${outcome.name}...`);

        // Step 1: Create pre-genesis UTXO for YES
        const utxos1 = await provider.getUtxos(coordinator.address);
        const fundingUtxo1 = utxos1.find(u => !u.token && u.satoshis >= 5000n);
        if (!fundingUtxo1) {
          return c.json({ error: `Coordinator needs BCH for market ${i} YES pre-genesis` }, 500);
        }

        const yesPreGenesisTx = new TransactionBuilder({ provider })
          .addInput(fundingUtxo1, sigTemplate.unlockP2PKH())
          .addOutput({ to: coordinator.address, amount: 1000n });
        const yesChange = fundingUtxo1.satoshis - 1500n;
        if (yesChange > 546n) {
          yesPreGenesisTx.addOutput({ to: coordinator.address, amount: yesChange });
        }
        const yesPreGenesisResult = await yesPreGenesisTx.send();
        const yesPreGenesisTxid = typeof yesPreGenesisResult === 'string' ? yesPreGenesisResult : yesPreGenesisResult.txid;

        await new Promise(r => setTimeout(r, 1500));

        // Step 2: Create pre-genesis UTXO for NO
        const utxos2 = await provider.getUtxos(coordinator.address);
        const fundingUtxo2 = utxos2.find(u => !u.token && u.satoshis >= 5000n && u.txid !== yesPreGenesisTxid);
        if (!fundingUtxo2) {
          return c.json({ error: `Coordinator needs BCH for market ${i} NO pre-genesis` }, 500);
        }

        const noPreGenesisTx = new TransactionBuilder({ provider })
          .addInput(fundingUtxo2, sigTemplate.unlockP2PKH())
          .addOutput({ to: coordinator.address, amount: 1000n });
        const noChange = fundingUtxo2.satoshis - 1500n;
        if (noChange > 546n) {
          noPreGenesisTx.addOutput({ to: coordinator.address, amount: noChange });
        }
        const noPreGenesisResult = await noPreGenesisTx.send();
        const noPreGenesisTxid = typeof noPreGenesisResult === 'string' ? noPreGenesisResult : noPreGenesisResult.txid;

        console.log(`    YES pre-genesis: ${yesPreGenesisTxid.slice(0, 8)}...`);
        console.log(`    NO pre-genesis: ${noPreGenesisTxid.slice(0, 8)}...`);

        await new Promise(r => setTimeout(r, 3000));

        // Step 3: Build genesis transaction
        const allUtxos = await provider.getUtxos(coordinator.address);
        const yesPreGenesisUtxo = allUtxos.find(u => u.txid === yesPreGenesisTxid && u.vout === 0);
        const noPreGenesisUtxo = allUtxos.find(u => u.txid === noPreGenesisTxid && u.vout === 0);

        if (!yesPreGenesisUtxo || !noPreGenesisUtxo) {
          return c.json({ error: `Pre-genesis UTXOs not found for market ${i}` }, 500);
        }

        const fundingUtxo = allUtxos.find(u =>
          !u.token && u.satoshis >= 10000n &&
          u.txid !== yesPreGenesisTxid && u.txid !== noPreGenesisTxid
        );
        if (!fundingUtxo) {
          return c.json({ error: `Coordinator needs BCH for market ${i} genesis` }, 500);
        }

        const yesCategoryBytes = hexToBin(yesPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || yesPreGenesisTxid);
        const noCategoryBytes = hexToBin(noPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || noPreGenesisTxid);

        const contract = new Contract(
          ConditionalTokensArtifact,
          [yesCategoryBytes, noCategoryBytes, oracle.publicKey, BigInt(minResolutionBlock), musdCategoryBytes],
          { provider },
        );

        const initialState = new Uint8Array(6);
        let tx = new TransactionBuilder({ provider })
          .addInput(yesPreGenesisUtxo, sigTemplate.unlockP2PKH())
          .addInput(noPreGenesisUtxo, sigTemplate.unlockP2PKH())
          .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
          .addOutput({
            to: contract.tokenAddress,
            amount: 5000n,
            token: {
              category: yesPreGenesisTxid,
              amount: 0n,
              nft: { capability: 'mutable', commitment: Buffer.from(initialState).toString('hex') },
            },
          })
          .addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: { category: yesPreGenesisTxid, amount: TOTAL_TOKEN_SUPPLY },
          })
          .addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: { category: noPreGenesisTxid, amount: TOTAL_TOKEN_SUPPLY },
          });

        const inputTotal = yesPreGenesisUtxo.satoshis + noPreGenesisUtxo.satoshis + fundingUtxo.satoshis;
        const outputTotal = 5000n + 1000n + 1000n;
        const changeAmount = inputTotal - outputTotal - 1000n;
        if (changeAmount > 546n) {
          tx = tx.addOutput({ to: coordinator.address, amount: changeAmount });
        }

        const genesisResult = await tx.send();
        const genesisTxid = typeof genesisResult === 'string' ? genesisResult : genesisResult.txid;

        const yesCategoryHex = yesPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || yesPreGenesisTxid;
        const noCategoryHex = noPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || noPreGenesisTxid;

        console.log(`    Genesis: ${genesisTxid.slice(0, 8)}...`);
        console.log(`    Contract: ${contract.address.slice(0, 20)}...`);

        // Update stored market with active status and token info
        storedMarket = {
          ...storedMarket,
          status: 'active',
          contractAddress: contract.address,
          tokenAddress: contract.tokenAddress,
          yesCategory: yesCategoryHex,
          yesCategoryTxid: yesPreGenesisTxid,
          noCategory: noCategoryHex,
          noCategoryTxid: noPreGenesisTxid,
          genesisTxid,
          activatedAt: new Date().toISOString(),
          totalSupply: TOTAL_TOKEN_SUPPLY.toString(),
          yesCirculating: '0',
          noCirculating: '0',
          musdCollateral: '0',
        };

        activatedMarkets.push(storedMarket);

        // Wait before next market
        await new Promise(r => setTimeout(r, 2000));
      }

      marketRegistry.set(marketId, storedMarket);
      console.log(`  Created market ${i}: ${question} (${marketId.slice(0, 8)}...) [${storedMarket.status}]`);
    }

    // Register activated markets with orderbook
    if (autoActivate && activatedMarkets.length > 0) {
      console.log(`[Coordinator] Registering ${activatedMarkets.length} markets with orderbook...`);
      for (const market of activatedMarkets) {
        await registerWithOrderBook(market);
      }
    }

    // Create the linked markets group
    const linkedMarkets: LinkedMarkets = {
      id: linkedId,
      name,
      description: description || '',
      outcomes: outcomeNames,  // Store just the names for backward compatibility
      marketIds,
      oraclePk: oracle.publicKeyHex,
      minResolutionBlock,
      status: autoActivate ? 'active' : 'pending',
      createdAt: new Date().toISOString(),
      // Category/metadata fields for the group
      category: category || undefined,
      subcategory: subcategory || undefined,
      competition: competition || undefined,
      competitionName: competitionName,
      resolutionDate: parsedResolutionDate,
      resolutionCriteria: resolutionCriteria || undefined,
    };

    linkedMarketsRegistry.set(linkedId, linkedMarkets);

    console.log(`[Coordinator] Linked markets group created: ${linkedId} [${linkedMarkets.status}]`);

    const responseMarkets = marketIds.map((id, i) => {
      const market = marketRegistry.get(id);
      return {
        id,
        outcome: outcomeNames[i],
        question: `Does "${outcomeNames[i]}" win?`,
        status: market?.status || 'pending',
        contractAddress: market?.contractAddress,
        yesCategory: market?.yesCategory,
        noCategory: market?.noCategory,
      };
    });

    return c.json({
      success: true,
      linkedMarkets,
      markets: responseMarkets,
      message: autoActivate
        ? `All ${marketIds.length} markets created and activated. Ready for trading!`
        : 'Linked markets created. Activate each market individually with /markets/:id/activate',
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
