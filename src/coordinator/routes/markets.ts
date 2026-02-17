/**
 * Coordinator Markets Routes
 *
 * Routes for market CRUD operations.
 * - GET /markets - List all markets
 * - GET /markets/:id - Get single market
 * - POST /markets - Create new instant market with pre-minted tokens
 */

import { Hono } from 'hono';
import {
  TransactionBuilder,
  SignatureTemplate,
  Contract,
} from 'cashscript';
import { coordinator, oracle, hexToBin, type Wallet } from '../../../scripts/common.js';
import { getMusdCategoryBytes } from '../../config/musd.js';
import { TOTAL_TOKEN_SUPPLY } from '../../sdk/types.js';
import type { StoredMarket } from '../types.js';
import {
  getMarketRegistry,
  getProvider,
  registerMarketManager,
} from '../state.js';
import { registerWithOrderBook } from '../utils.js';
import { isValidCategory, isValidSubcategory, isValidCompetition, getCompetitionName, MARKET_CATEGORIES } from '../../constants/categories.js';
import ConditionalTokensArtifact from '../../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };

// MarketManager infrastructure
import { deriveWallet, isMasterSeedConfigured } from '../walletDerivation.js';
import { MarketManager, createActiveMarketState } from '../MarketManager.js';
import {
  getNextDerivationIndex,
  createMarket as dbCreateMarket,
  activateMarket as dbActivateMarket,
  updateMarketMetadata as dbUpdateMarketMetadata,
} from '../../db/index.js';

// Feature flag for new MarketManager architecture
const USE_MARKET_MANAGERS = process.env.USE_MARKET_MANAGERS === 'true';

// Auto-funding amount for new market wallets (50,000 sats covers genesis + buffer)
const MARKET_WALLET_FUNDING_AMOUNT = 50000n;

/**
 * Fund a derived wallet from the global coordinator
 * Used when MarketManager architecture is enabled to bootstrap new wallets
 */
export async function fundMarketWallet(targetWallet: Wallet, amount: bigint): Promise<string> {
  console.log(`[Coordinator] Auto-funding market wallet: ${targetWallet.address}`);
  console.log(`[Coordinator] Amount: ${amount} sats`);

  // Get coordinator UTXOs
  const coordinatorUtxos = await provider.getUtxos(coordinator.address);
  const fundingUtxo = coordinatorUtxos.find(u => !u.token && u.satoshis >= amount + 1000n);

  if (!fundingUtxo) {
    throw new Error(`Global coordinator needs BCH for auto-funding (need ${amount + 1000n} sats)`);
  }

  const sigTemplate = new SignatureTemplate(coordinator.privateKey);

  const tx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    .addOutput({ to: targetWallet.address, amount });

  // Change back to coordinator
  const change = fundingUtxo.satoshis - amount - 500n;
  if (change > 546n) {
    tx.addOutput({ to: coordinator.address, amount: change });
  }

  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;

  console.log(`[Coordinator] Funded wallet with ${amount} sats, txid: ${txid}`);
  return txid;
}

export const marketRoutes = new Hono();

// Get state references
const provider = getProvider();
const marketRegistry = getMarketRegistry();

/**
 * List all markets
 */
marketRoutes.get('/', (c) => {
  const markets = Array.from(marketRegistry.values());
  return c.json(markets);
});

/**
 * Get single market
 */
marketRoutes.get('/:id', (c) => {
  const id = c.req.param('id');
  const market = marketRegistry.get(id);

  if (!market) {
    return c.json({ error: 'Market not found' }, 404);
  }

  return c.json(market);
});

/**
 * Update market metadata (off-chain fields only)
 *
 * PATCH /markets/:id
 * Body: { question?, category?, subcategory?, description?, resolutionDate?, resolutionCriteria?, groupName? }
 */
marketRoutes.patch('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const market = marketRegistry.get(id);

    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }

    const body = await c.req.json();
    const {
      question,
      category,
      subcategory,
      description,
      resolutionDate,
      resolutionCriteria,
      groupName,
    } = body;

    // Validate category if provided
    if (category !== undefined && category !== null && category !== '' && !isValidCategory(category)) {
      return c.json({
        error: 'Invalid category',
        validCategories: Object.keys(MARKET_CATEGORIES),
      }, 400);
    }

    // Validate subcategory if provided (must match category)
    const effectiveCategory = category !== undefined ? category : market.category;
    if (subcategory !== undefined && subcategory !== null && subcategory !== '' && effectiveCategory) {
      if (!isValidSubcategory(effectiveCategory, subcategory)) {
        return c.json({
          error: 'Invalid subcategory for category',
          category: effectiveCategory,
          validSubcategories: MARKET_CATEGORIES[effectiveCategory as keyof typeof MARKET_CATEGORIES],
        }, 400);
      }
    }

    // Validate resolutionDate if provided
    let parsedResolutionDate: string | undefined;
    if (resolutionDate !== undefined && resolutionDate !== null) {
      const date = new Date(resolutionDate);
      if (isNaN(date.getTime())) {
        return c.json({ error: 'Invalid resolutionDate format' }, 400);
      }
      parsedResolutionDate = date.toISOString();
    }

    // Build updates for the in-memory registry
    const registryUpdates: Partial<StoredMarket> = {};
    if (question !== undefined) registryUpdates.question = question;
    if (category !== undefined) registryUpdates.category = category || undefined;
    if (subcategory !== undefined) registryUpdates.subcategory = subcategory || undefined;
    if (description !== undefined) registryUpdates.description = description || undefined;
    if (resolutionDate !== undefined) registryUpdates.resolutionDate = parsedResolutionDate || undefined;
    if (resolutionCriteria !== undefined) registryUpdates.resolutionCriteria = resolutionCriteria || undefined;
    if (groupName !== undefined) registryUpdates.groupName = groupName || undefined;

    if (Object.keys(registryUpdates).length === 0) {
      return c.json(market);
    }

    // Update in-memory registry
    const updatedMarket = { ...market, ...registryUpdates };
    marketRegistry.set(id, updatedMarket);

    // Update database
    const dbFields: Record<string, unknown> = {};
    if (question !== undefined) dbFields.question = question;
    if (category !== undefined) dbFields.category = category || null;
    if (subcategory !== undefined) dbFields.subcategory = subcategory || null;
    if (description !== undefined) dbFields.description = description || null;
    if (resolutionDate !== undefined) dbFields.resolutionDate = parsedResolutionDate ? new Date(parsedResolutionDate).getTime() : null;
    if (resolutionCriteria !== undefined) dbFields.resolutionCriteria = resolutionCriteria || null;
    if (groupName !== undefined) dbFields.groupName = groupName || null;

    try {
      await dbUpdateMarketMetadata(id, dbFields as Parameters<typeof dbUpdateMarketMetadata>[1]);
    } catch (dbErr) {
      console.warn(`[Coordinator] Failed to persist metadata update to DB: ${dbErr}`);
    }

    // If groupName changed on a grouped market, update all siblings
    if (groupName !== undefined && market.groupId) {
      for (const [siblingId, sibling] of marketRegistry) {
        if (siblingId !== id && sibling.groupId === market.groupId) {
          sibling.groupName = groupName || undefined;
          marketRegistry.set(siblingId, sibling);
          try {
            await dbUpdateMarketMetadata(siblingId, { groupName: groupName || null });
          } catch (dbErr) {
            console.warn(`[Coordinator] Failed to update sibling ${siblingId} groupName: ${dbErr}`);
          }
        }
      }
    }

    // If category/subcategory changed on a grouped market, update all siblings
    if ((category !== undefined || subcategory !== undefined) && market.groupId) {
      for (const [siblingId, sibling] of marketRegistry) {
        if (siblingId !== id && sibling.groupId === market.groupId) {
          if (category !== undefined) sibling.category = category || undefined;
          if (subcategory !== undefined) sibling.subcategory = subcategory || undefined;
          marketRegistry.set(siblingId, sibling);
          const siblingDbFields: Record<string, unknown> = {};
          if (category !== undefined) siblingDbFields.category = category || null;
          if (subcategory !== undefined) siblingDbFields.subcategory = subcategory || null;
          try {
            await dbUpdateMarketMetadata(siblingId, siblingDbFields as Parameters<typeof dbUpdateMarketMetadata>[1]);
          } catch (dbErr) {
            console.warn(`[Coordinator] Failed to update sibling ${siblingId} category: ${dbErr}`);
          }
        }
      }
    }

    console.log(`[Coordinator] Updated metadata for market ${id}: ${Object.keys(registryUpdates).join(', ')}`);

    return c.json(updatedMarket);
  } catch (error: any) {
    console.error('[Coordinator] Market metadata update failed:', error);
    return c.json({ error: error.message }, 500);
  }
});

/**
 * Create a new market (INSTANT - with pre-minted tokens)
 *
 * This creates the market instantly with 1 billion YES and 1 billion NO tokens.
 * All tokens are held by the coordinator and distributed when orders match.
 *
 * Body: {
 *   question: string,
 *   minResolutionBlock?: number,
 *   category?: string,
 *   subcategory?: string,
 *   competition?: string,      // Sport league key (e.g., 'soccer_epl')
 *   description?: string,
 *   resolutionDate?: string,   // ISO date string
 *   resolutionCriteria?: string
 * }
 */
marketRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const {
      question,
      minResolutionBlock = 0,
      category,
      subcategory,
      competition,
      description,
      resolutionDate,
      resolutionCriteria,
    } = body;

    if (!question) {
      return c.json({ error: 'Question is required' }, 400);
    }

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

    console.log('\n[Coordinator] Creating instant market with pre-minted tokens...');
    console.log(`Question: ${question}`);
    if (category) console.log(`Category: ${category}${subcategory ? ` > ${subcategory}` : ''}${competitionName ? ` (${competitionName})` : ''}`);
    console.log(`Total supply: ${TOTAL_TOKEN_SUPPLY} per token type (YES/NO)`);

    // Generate unique market ID
    const marketId = `market_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    // Determine which wallet to use
    let marketWallet: Wallet;
    let derivationIndex: number | undefined;
    let useMarketManager = false;

    if (USE_MARKET_MANAGERS && isMasterSeedConfigured()) {
      // New architecture: derive a unique wallet for this market
      derivationIndex = await getNextDerivationIndex('binary');
      marketWallet = deriveWallet('binary', derivationIndex);
      useMarketManager = true;
      console.log(`[Coordinator] Using MarketManager: binary/${derivationIndex}`);
      console.log(`[Coordinator] Market wallet: ${marketWallet.address}`);

      // Auto-fund the new wallet if it doesn't have enough BCH
      const existingUtxos = await provider.getUtxos(marketWallet.address);
      const existingBalance = existingUtxos.reduce((sum, u) => sum + (u.token ? 0n : u.satoshis), 0n);
      console.log(`[Coordinator] Market wallet balance: ${existingBalance} sats`);

      if (existingBalance < MARKET_WALLET_FUNDING_AMOUNT) {
        console.log(`[Coordinator] Wallet needs funding (has ${existingBalance}, need ${MARKET_WALLET_FUNDING_AMOUNT})`);
        try {
          await fundMarketWallet(marketWallet, MARKET_WALLET_FUNDING_AMOUNT);
          // Wait for funding tx to propagate
          console.log('[Coordinator] Waiting for funding tx propagation...');
          await new Promise(r => setTimeout(r, 3000));
        } catch (fundErr) {
          console.error('[Coordinator] Auto-funding failed:', fundErr);
          return c.json({ error: `Failed to auto-fund market wallet: ${fundErr}` }, 500);
        }
      }
    } else {
      // Legacy: use global coordinator wallet
      marketWallet = coordinator;
      console.log('[Coordinator] Using legacy global coordinator wallet');
    }

    const sigTemplate = new SignatureTemplate(marketWallet.privateKey);

    // Step 1: Create pre-genesis UTXO for YES category
    console.log('[Coordinator] Creating pre-genesis UTXO for YES...');
    const utxos1 = await provider.getUtxos(marketWallet.address);
    const fundingUtxo1 = utxos1.find(u => !u.token && u.satoshis >= 5000n);

    if (!fundingUtxo1) {
      return c.json({ error: 'Market wallet needs BCH for pre-genesis (auto-funding may have failed)' }, 500);
    }

    const yesPreGenesisTx = new TransactionBuilder({ provider })
      .addInput(fundingUtxo1, sigTemplate.unlockP2PKH())
      .addOutput({ to: marketWallet.address, amount: 1000n });

    const yesChange = fundingUtxo1.satoshis - 1500n;
    if (yesChange > 546n) {
      yesPreGenesisTx.addOutput({ to: marketWallet.address, amount: yesChange });
    }

    const yesPreGenesisResult = await yesPreGenesisTx.send();
    const yesPreGenesisTxid = typeof yesPreGenesisResult === 'string' ? yesPreGenesisResult : yesPreGenesisResult.txid;
    console.log(`  YES pre-genesis TX: ${yesPreGenesisTxid}`);

    // Wait for propagation
    await new Promise(r => setTimeout(r, 2000));

    // Step 2: Create pre-genesis UTXO for NO category
    console.log('[Coordinator] Creating pre-genesis UTXO for NO...');
    const utxos2 = await provider.getUtxos(marketWallet.address);
    // Exclude the YES pre-genesis UTXO (vout 0), but allow the change output (vout 1+)
    const fundingUtxo2 = utxos2.find(u => !u.token && u.satoshis >= 5000n && !(u.txid === yesPreGenesisTxid && u.vout === 0));

    if (!fundingUtxo2) {
      return c.json({ error: 'Market wallet needs more BCH for pre-genesis' }, 500);
    }

    const noPreGenesisTx = new TransactionBuilder({ provider })
      .addInput(fundingUtxo2, sigTemplate.unlockP2PKH())
      .addOutput({ to: marketWallet.address, amount: 1000n });

    const noChange = fundingUtxo2.satoshis - 1500n;
    if (noChange > 546n) {
      noPreGenesisTx.addOutput({ to: marketWallet.address, amount: noChange });
    }

    const noPreGenesisResult = await noPreGenesisTx.send();
    const noPreGenesisTxid = typeof noPreGenesisResult === 'string' ? noPreGenesisResult : noPreGenesisResult.txid;
    console.log(`  NO pre-genesis TX: ${noPreGenesisTxid}`);

    // Wait for propagation
    console.log('[Coordinator] Waiting for pre-genesis propagation...');
    await new Promise(r => setTimeout(r, 5000));

    // Step 3: Build genesis transaction with full supply
    console.log('[Coordinator] Building genesis transaction with full supply...');

    // Get UTXOs for genesis
    console.log('[Coordinator] Fetching UTXOs for genesis...');
    let allUtxos;
    try {
      allUtxos = await provider.getUtxos(marketWallet.address);
      console.log(`[Coordinator] Got ${allUtxos.length} UTXOs`);
    } catch (err) {
      console.error('[Coordinator] getUtxos failed:', err);
      return c.json({ error: 'Failed to fetch UTXOs', details: String(err) }, 500);
    }

    // Find the pre-genesis UTXOs
    const yesPreGenesisUtxo = allUtxos.find(u => u.txid === yesPreGenesisTxid && u.vout === 0);
    const noPreGenesisUtxo = allUtxos.find(u => u.txid === noPreGenesisTxid && u.vout === 0);

    if (!yesPreGenesisUtxo || !noPreGenesisUtxo) {
      return c.json({
        error: 'Pre-genesis UTXOs not found',
        yesFound: !!yesPreGenesisUtxo,
        noFound: !!noPreGenesisUtxo,
      }, 500);
    }

    // Find funding UTXO for dust outputs
    // Only exclude the specific pre-genesis UTXOs (vout 0), not their change outputs
    const fundingUtxo = allUtxos.find(u =>
      !u.token &&
      u.satoshis >= 10000n &&
      !(u.txid === yesPreGenesisTxid && u.vout === 0) &&
      !(u.txid === noPreGenesisTxid && u.vout === 0)
    );

    if (!fundingUtxo) {
      // Debug info for better error message
      const pureUtxos = allUtxos.filter(u => !u.token);
      const largeEnough = pureUtxos.filter(u => u.satoshis >= 10000n);
      const notPreGenesis = largeEnough.filter(u =>
        u.txid !== yesPreGenesisTxid && u.txid !== noPreGenesisTxid
      );
      const debug = {
        totalUtxos: allUtxos.length,
        pureUtxos: pureUtxos.length,
        largeEnough: largeEnough.length,
        notPreGenesis: notPreGenesis.length,
        yesPreGenesisTxid,
        noPreGenesisTxid,
      };
      console.error('[Coordinator] No funding UTXO found:', debug);
      return c.json({
        error: 'No suitable funding UTXO found for genesis transaction',
        debug,
      }, 500);
    }

    // Create the contract for this market (used for resolution)
    const yesCategoryBytes = hexToBin(yesPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || yesPreGenesisTxid);
    const noCategoryBytes = hexToBin(noPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || noPreGenesisTxid);
    const musdCategoryBytes = getMusdCategoryBytes();

    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, oracle.publicKey, BigInt(minResolutionBlock), musdCategoryBytes],
      { provider },
    );

    // Build genesis transaction
    // Inputs: YES pre-genesis (vout 0), NO pre-genesis (vout 0), BCH funding
    // Outputs:
    //   0: Contract state NFT (mutable, for resolution tracking)
    //   1: All YES tokens to coordinator (1 billion)
    //   2: All NO tokens to coordinator (1 billion)
    //   3: BCH change

    const initialState = new Uint8Array(6); // resolved (0) + outcome (0) + block (0)

    let tx = new TransactionBuilder({ provider })
      .addInput(yesPreGenesisUtxo, sigTemplate.unlockP2PKH())
      .addInput(noPreGenesisUtxo, sigTemplate.unlockP2PKH())
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Contract state NFT
      .addOutput({
        to: contract.tokenAddress,
        amount: 5000n,
        token: {
          category: yesPreGenesisTxid, // State NFT uses YES category
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: Buffer.from(initialState).toString('hex'),
          },
        },
      })
      // Output 1: All YES tokens to market wallet
      .addOutput({
        to: marketWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesPreGenesisTxid,
          amount: TOTAL_TOKEN_SUPPLY,
        },
      })
      // Output 2: All NO tokens to market wallet
      .addOutput({
        to: marketWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noPreGenesisTxid,
          amount: TOTAL_TOKEN_SUPPLY,
        },
      });

    // BCH change
    const inputTotal = yesPreGenesisUtxo.satoshis + noPreGenesisUtxo.satoshis + fundingUtxo.satoshis;
    const outputTotal = 5000n + 1000n + 1000n; // state + YES + NO
    const fee = 1000n;
    const changeAmount = inputTotal - outputTotal - fee;

    if (changeAmount > 546n) {
      tx = tx.addOutput({ to: marketWallet.address, amount: changeAmount });
    }

    // Send genesis transaction
    const genesisResult = await tx.send();
    const genesisTxid = typeof genesisResult === 'string' ? genesisResult : genesisResult.txid;

    console.log(`[Coordinator] Genesis TX: ${genesisTxid}`);
    console.log(`[Coordinator] YES tokens minted: ${TOTAL_TOKEN_SUPPLY}`);
    console.log(`[Coordinator] NO tokens minted: ${TOTAL_TOKEN_SUPPLY}`);
    console.log(`[Coordinator] Contract address: ${contract.address}`);

    // Category hex (little-endian)
    const yesCategoryHex = yesPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || yesPreGenesisTxid;
    const noCategoryHex = noPreGenesisTxid.match(/.{2}/g)?.reverse().join('') || noPreGenesisTxid;

    // Store in registry
    const storedMarket: StoredMarket = {
      id: marketId,
      question,
      oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
      minResolutionBlock,
      createdAt: new Date().toISOString(),
      status: 'active', // Instantly active!
      // Category/metadata fields
      category: category || undefined,
      subcategory: subcategory || undefined,
      competition: competition || undefined,
      competitionName: competitionName,
      description: description || undefined,
      resolutionDate: parsedResolutionDate,
      resolutionCriteria: resolutionCriteria || undefined,
      // Group fields (not part of a group when created directly)
      isPartOfGroup: false,
      groupId: undefined,
      groupName: undefined,
      totalOutcomes: undefined,
      // Contract/token fields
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
      // Wallet derivation fields (if using MarketManager)
      walletDerivationIndex: derivationIndex,
      walletDerivationType: useMarketManager ? 'binary' : undefined,
      walletPublicKeyHash: useMarketManager ? marketWallet.publicKeyHashHex : undefined,
    };

    marketRegistry.set(storedMarket.id, storedMarket);

    // Create and register MarketManager if using new architecture
    if (useMarketManager && derivationIndex !== undefined) {
      const marketState = createActiveMarketState({
        contractAddress: contract.address,
        yesCategory: yesCategoryHex,
        noCategory: noCategoryHex,
        genesisTxid,
      });

      const manager = new MarketManager(
        marketId,
        marketWallet,
        derivationIndex,
        'binary',
        marketState
      );

      registerMarketManager(manager);
      console.log(`[Coordinator] Registered MarketManager for ${marketId}`);

      // Store in database with derivation info and active status
      try {
        await dbCreateMarket(marketId, question, {
          category,
          subcategory,
          description,
          resolutionDate: parsedResolutionDate ? new Date(parsedResolutionDate).getTime() : undefined,
          resolutionCriteria,
          status: 'active',
          walletDerivationIndex: derivationIndex,
          walletDerivationType: 'binary',
          publicKeyHash: marketWallet.publicKeyHashHex,
        });
        // Set the token categories and contract address
        // Note: DB stores txid format (big-endian) for compatibility with frontend wallet lookups
        // Pass null for prices - fresh markets have no trades yet
        await dbActivateMarket(
          marketId,
          yesPreGenesisTxid,
          noPreGenesisTxid,
          contract.address
          // yesPrice and noPrice default to null for fresh markets
        );
      } catch (dbErr) {
        console.warn('[Coordinator] Failed to store market in DB:', dbErr);
      }
    }

    console.log(`[Coordinator] Market created: ${storedMarket.id}`);
    console.log(`[Coordinator] Status: ACTIVE (ready to trade immediately)`);
    if (useMarketManager) {
      console.log(`[Coordinator] Architecture: MarketManager (binary/${derivationIndex})`);
    }

    // Register with order book server
    const orderBookRegistered = await registerWithOrderBook(storedMarket);

    return c.json({
      success: true,
      market: storedMarket,
      transactions: {
        yesPreGenesis: yesPreGenesisTxid,
        noPreGenesis: noPreGenesisTxid,
        genesis: genesisTxid,
      },
      orderBookRegistered,
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${genesisTxid}`,
      message: 'Market created instantly with pre-minted tokens. Ready to trade!',
    });

  } catch (error: any) {
    console.error('[Coordinator] Market creation failed:', error);
    return c.json({
      error: 'Market creation failed',
      message: error.message,
    }, 500);
  }
});
