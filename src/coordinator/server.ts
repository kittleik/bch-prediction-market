/**
 * BCH Prediction Market - Coordinator API Server
 * 
 * Backend service that runs with coordinator credentials.
 * Handles market registration and activation (on-the-fly minting).
 * 
 * ARCHITECTURE (On-the-Fly Minting):
 * - POST /markets registers market OFF-CHAIN (no transactions)
 * - POST /markets/:id/activate triggered on first complementary match
 * - Tokens created dynamically, not pre-minted
 * 
 * Run: npm run coordinator
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { 
  ElectrumNetworkProvider, 
  TransactionBuilder, 
  SignatureTemplate 
} from 'cashscript';
import {
  decodeCashAddress,
  encodeCashAddress,
  CashAddressType,
} from '@bitauth/libauth';
import { coordinator, oracle, hexToBin, alice, bob } from '../../scripts/common.js';
import { MarketFactory, createMarketFactory } from '../sdk/MarketFactory.js';
import { 
  MarketActivationStatus, 
  PendingMarket, 
  ActiveMarket,
  ActivationOrder,
  OrderTokenType,
  MintingNftUtxo,
  MarketOutcome,
} from '../sdk/types.js';
import { Contract } from 'cashscript';
import ConditionalTokensArtifact from '../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };
import { resolveMarket as dbResolveMarket, getAllMarketsFromDb } from '../db/index.js';

/**
 * Convert a regular BCH address to a token-aware address
 * Regular: bchtest:q... (p2pkh) or bchtest:p... (p2sh)
 * Token:   bchtest:z... (p2pkhWithTokens) or bchtest:r... (p2shWithTokens)
 * 
 * If already a token address, returns unchanged.
 */
function toTokenAddress(address: string): string {
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string') {
    throw new Error(`Invalid address: ${decoded}`);
  }

  // If already a token-aware address, return as-is
  if (decoded.type === CashAddressType.p2pkhWithTokens || 
      decoded.type === CashAddressType.p2shWithTokens) {
    return address;
  }

  // Determine the network prefix
  let prefix: 'bchtest' | 'bitcoincash';
  if (address.startsWith('bchtest:')) {
    prefix = 'bchtest';
  } else if (address.startsWith('bitcoincash:')) {
    prefix = 'bitcoincash';
  } else {
    throw new Error('Unknown address prefix');
  }

  // Re-encode with token-aware type
  const tokenType = decoded.type === CashAddressType.p2pkh 
    ? CashAddressType.p2pkhWithTokens 
    : CashAddressType.p2shWithTokens;

  const result = encodeCashAddress({
    prefix,
    type: tokenType,
    payload: decoded.payload,
  });

  if (typeof result === 'string') {
    throw new Error(`Failed to encode token address: ${result}`);
  }

  return result.address;
}

// Order book server URL
const ORDERBOOK_URL = 'http://localhost:3003';

/**
 * Stored market (in-memory registry)
 * Supports both pending and active markets
 */
interface StoredMarket {
  id: string;
  question: string;
  oraclePk: string;
  minResolutionBlock: number;
  createdAt: string;
  
  // Status: pending (just registered) or active (first trade done)
  status: 'pending' | 'active';
  
  // Active market fields (set after activation)
  contractAddress?: string;
  tokenAddress?: string;
  yesCategory?: string;           // Token category (hex, little-endian)
  yesCategoryTxid?: string;       // Genesis txid for YES tokens
  noCategory?: string;            // Token category (hex, little-endian)
  noCategoryTxid?: string;        // Genesis txid for NO tokens
  genesisTxid?: string;           // Combined activation TX
  activatedAt?: string;
  
  // Minting NFT UTXOs (coordinator keeps these for future mints)
  yesMintingNftUtxo?: MintingNftUtxo;
  noMintingNftUtxo?: MintingNftUtxo;
  
  // Supply tracking
  yesMintedSupply?: string;
  noMintedSupply?: string;
  
  // Resolution
  outcome?: 'yes' | 'no';
}

/**
 * Register a market with the order book server
 * Supports both pending and active markets
 */
async function registerWithOrderBook(market: StoredMarket): Promise<boolean> {
  try {
    const payload: Record<string, any> = {
      marketId: market.id,
      question: market.question, // Include question for database storage
      status: market.status, // 'pending' or 'active'
    };
    
    // Add active market fields if available
    if (market.status === 'active') {
      payload.contractAddress = market.contractAddress;
      payload.yesCategory = market.yesCategory;
      payload.noCategory = market.noCategory;
      payload.yesCategoryTxid = market.yesCategoryTxid;
      payload.noCategoryTxid = market.noCategoryTxid;
    }
    
    const response = await fetch(`${ORDERBOOK_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    
    if (response.ok) {
      console.log(`[Coordinator] Market registered with order book (${market.status}): ${market.id}`);
      return true;
    } else {
      console.warn(`[Coordinator] Failed to register with order book:`, await response.text());
      return false;
    }
  } catch (error) {
    console.warn(`[Coordinator] Order book not available for registration`);
    return false;
  }
}

const app = new Hono();

// Enable CORS for frontend
app.use('*', cors());

// Electrum provider
const provider = new ElectrumNetworkProvider('chipnet');

// Market factory
const factory = createMarketFactory('chipnet', coordinator);

// In-memory market registry (would use DB in production)
const marketRegistry = new Map<string, StoredMarket>();

// In-memory pending market objects (for activation)
const pendingMarkets = new Map<string, PendingMarket>();

// Health check
app.get('/', (c) => {
  const allMarkets = Array.from(marketRegistry.values());
  const pending = allMarkets.filter(m => m.status === 'pending').length;
  const active = allMarkets.filter(m => m.status === 'active').length;
  
  return c.json({ 
    service: 'BCH Prediction Market - Coordinator API',
    status: 'running',
    network: 'chipnet',
    coordinator: coordinator.address,
    markets: {
      total: marketRegistry.size,
      pending,
      active,
    },
    architecture: 'on-the-fly-minting',
  });
});

// List all markets
app.get('/markets', (c) => {
  const markets = Array.from(marketRegistry.values());
  return c.json(markets);
});

// Get single market
app.get('/markets/:id', (c) => {
  const id = c.req.param('id');
  const market = marketRegistry.get(id);
  
  if (!market) {
    return c.json({ error: 'Market not found' }, 404);
  }
  
  return c.json(market);
});

/**
 * Register a new market (OFF-CHAIN ONLY)
 * 
 * No on-chain transactions occur. Market starts as 'pending'.
 * Token categories created when first complementary orders match.
 */
app.post('/markets', async (c) => {
  try {
    const body = await c.req.json();
    const { question, minResolutionBlock = 0 } = body;
    
    if (!question) {
      return c.json({ error: 'Question is required' }, 400);
    }
    
    console.log('\n[Coordinator] Registering new market (off-chain)...');
    console.log(`Question: ${question}`);
    
    // Register market using factory (NO ON-CHAIN TX)
    const pendingMarket = factory.registerMarket({
      question,
      oraclePk: oracle.publicKey,
      minResolutionBlock,
    });
    
    // Store pending market object for later activation
    pendingMarkets.set(pendingMarket.id, pendingMarket);
    
    // Store in registry
    const storedMarket: StoredMarket = {
      id: pendingMarket.id,
      question,
      oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
      minResolutionBlock,
      createdAt: new Date().toISOString(),
      status: 'pending',
    };
    
    marketRegistry.set(storedMarket.id, storedMarket);
    
    console.log(`[Coordinator] Market registered: ${storedMarket.id}`);
    console.log(`[Coordinator] Status: PENDING (no on-chain TX yet)`);
    console.log(`[Coordinator] Token categories: Will be created on first trade`);
    
    // Register with order book server (for pending order collection)
    const orderBookRegistered = await registerWithOrderBook(storedMarket);
    
    return c.json({
      success: true,
      market: storedMarket,
      orderBookRegistered,
      message: 'Market registered off-chain. Activate with first complementary orders.',
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Market registration failed:', error);
    return c.json({ 
      error: 'Market registration failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Activate a pending market with first complementary trade
 * 
 * This creates:
 * - YES and NO token categories
 * - Minting NFTs (retained by coordinator)
 * - Contract with BCH collateral
 * - Token distribution to users
 * 
 * MODES:
 * 1. Legacy (coordinator-funded): Uses alice/bob wallets for BCH
 * 2. Covenant-locked (trustless): Uses locked BCH from user covenants
 * 
 * For covenant mode, orders must include:
 * - lockTxid: Transaction ID of the BuyOrder covenant lock
 * - lockVout: Output index of the covenant UTXO
 * - covenantAddress: Address of the BuyOrder covenant
 */
app.post('/markets/:id/activate', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { yesOrder, noOrder } = body;
    
    const market = marketRegistry.get(id);
    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (market.status === 'active') {
      return c.json({ 
        error: 'Market already active',
        message: 'Use regular trading endpoints',
      }, 400);
    }
    
    // Validate orders
    if (!yesOrder || !noOrder) {
      return c.json({ 
        error: 'Both yesOrder and noOrder are required',
        format: {
          yesOrder: {
            walletAddress: 'string (BCH address)',
            tokenAddress: 'string (token address)',
            amount: 'number (token amount)',
            bchAmount: 'number (satoshis)',
            // Optional covenant fields for trustless mode
            lockTxid: 'string? (covenant lock txid)',
            lockVout: 'number? (covenant UTXO index)',
            covenantAddress: 'string? (covenant address)',
          },
          noOrder: {
            walletAddress: 'string (BCH address)', 
            tokenAddress: 'string (token address)',
            amount: 'number (token amount)',
            bchAmount: 'number (satoshis)',
            // Optional covenant fields for trustless mode
            lockTxid: 'string? (covenant lock txid)',
            lockVout: 'number? (covenant UTXO index)',
            covenantAddress: 'string? (covenant address)',
          },
        },
      }, 400);
    }
    
    // Check if this is a covenant-locked activation
    const yesCovenant = yesOrder.lockTxid && yesOrder.covenantAddress;
    const noCovenant = noOrder.lockTxid && noOrder.covenantAddress;
    
    if (yesCovenant && noCovenant) {
      console.log(`\n[Coordinator] 🔒 Covenant-locked activation for market ${id}`);
      console.log(`  YES covenant: ${yesOrder.lockTxid}:${yesOrder.lockVout}`);
      console.log(`  NO covenant: ${noOrder.lockTxid}:${noOrder.lockVout}`);
      // TODO: Implement trustless activation using covenant-locked BCH
      // For now, fall through to legacy mode
      console.log(`  ⚠️ Trustless activation not yet implemented, using legacy mode`);
    }
    
    // Get pending market object
    const pendingMarket = pendingMarkets.get(id);
    if (!pendingMarket) {
      return c.json({ 
        error: 'Pending market object not found',
        message: 'Internal error - market was registered but pending object missing',
      }, 500);
    }
    
    const TOKEN_SCALE = 100000n;
    console.log(`\n[Coordinator] Activating market ${id}...`);
    console.log(`YES buyer: ${yesOrder.tokenAddress} (${BigInt(yesOrder.amount) / TOKEN_SCALE} tokens)`);
    console.log(`NO buyer: ${noOrder.tokenAddress} (${BigInt(noOrder.amount) / TOKEN_SCALE} tokens)`);
    
    // Convert user addresses to token-aware format (q... → z...)
    // This is required because tokens can only be sent to token-aware addresses
    let yesRecipientTokenAddr: string;
    let noRecipientTokenAddr: string;
    
    try {
      yesRecipientTokenAddr = toTokenAddress(yesOrder.tokenAddress);
      console.log(`[Coordinator] Converted YES recipient: ${yesOrder.tokenAddress} → ${yesRecipientTokenAddr}`);
    } catch (e) {
      // Already a token address or conversion failed, use as-is
      yesRecipientTokenAddr = yesOrder.tokenAddress;
      console.log(`[Coordinator] Using YES address as-is: ${yesRecipientTokenAddr}`);
    }
    
    try {
      noRecipientTokenAddr = toTokenAddress(noOrder.tokenAddress);
      console.log(`[Coordinator] Converted NO recipient: ${noOrder.tokenAddress} → ${noRecipientTokenAddr}`);
    } catch (e) {
      // Already a token address or conversion failed, use as-is
      noRecipientTokenAddr = noOrder.tokenAddress;
      console.log(`[Coordinator] Using NO address as-is: ${noRecipientTokenAddr}`);
    }
    
    // Demo architecture: Coordinator funds the transaction using alice/bob wallets
    // (they have BCH and we have their private keys for signing)
    // BUT tokens are sent to the ACTUAL user's address via recipientTokenAddress
    const yesWallet = alice; // Funding wallet (has BCH, can sign)
    const noWallet = bob;    // Funding wallet (has BCH, can sign)
    
    // Build activation orders with user's actual addresses as recipients
    const yesActivationOrder: ActivationOrder = {
      wallet: yesWallet,
      tokenType: OrderTokenType.YES,
      amount: BigInt(yesOrder.amount),
      bchAmount: BigInt(yesOrder.bchAmount),
      recipientTokenAddress: yesRecipientTokenAddr, // User's token-aware address!
    };
    
    const noActivationOrder: ActivationOrder = {
      wallet: noWallet,
      tokenType: OrderTokenType.NO,
      amount: BigInt(noOrder.amount),
      bchAmount: BigInt(noOrder.bchAmount),
      recipientTokenAddress: noRecipientTokenAddr, // User's token-aware address!
    };
    
    console.log(`[Coordinator] Tokens will be sent to:`);
    console.log(`  YES → ${yesRecipientTokenAddr}`);
    console.log(`  NO  → ${noRecipientTokenAddr}`);
    
    // Activate the market
    const result = await factory.activateMarket(
      pendingMarket,
      yesActivationOrder,
      noActivationOrder,
    );
    
    // Update stored market
    const activeMarket = result.market;
    const updatedStoredMarket: StoredMarket = {
      ...market,
      status: 'active',
      contractAddress: activeMarket.address,
      tokenAddress: activeMarket.tokenAddress,
      yesCategory: activeMarket.yesCategory.categoryHex,
      yesCategoryTxid: activeMarket.yesCategory.genesisTxid,
      noCategory: activeMarket.noCategory.categoryHex,
      noCategoryTxid: activeMarket.noCategory.genesisTxid,
      genesisTxid: result.genesisTxid,
      activatedAt: new Date().toISOString(),
      yesMintingNftUtxo: activeMarket.yesMintingNftUtxo,
      noMintingNftUtxo: activeMarket.noMintingNftUtxo,
      yesMintedSupply: activeMarket.yesMintedSupply.toString(),
      noMintedSupply: activeMarket.noMintedSupply.toString(),
    };
    
    marketRegistry.set(id, updatedStoredMarket);
    
    // Clean up pending market object
    pendingMarkets.delete(id);
    
    console.log(`[Coordinator] Market activated: ${id}`);
    console.log(`Contract: ${updatedStoredMarket.contractAddress}`);
    console.log(`YES category: ${updatedStoredMarket.yesCategoryTxid}`);
    console.log(`NO category: ${updatedStoredMarket.noCategoryTxid}`);
    
    // Register with order book now that market is active
    const orderBookRegistered = await registerWithOrderBook(updatedStoredMarket);
    
    return c.json({
      success: true,
      market: updatedStoredMarket,
      transactions: {
        yesPreGenesis: result.yesPreGenesisTxid,
        noPreGenesis: result.noPreGenesisTxid,
        genesis: result.genesisTxid,
      },
      orderBookRegistered,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${result.genesisTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Market activation failed:', error);
    return c.json({ 
      error: 'Market activation failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Mint additional tokens for an active market
 * 
 * Uses minting NFT to create more tokens on demand.
 * Requires market to be active.
 */
app.post('/markets/:id/mint', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { tokenType, amount, recipientTokenAddress } = body;
    
    const storedMarket = marketRegistry.get(id);
    if (!storedMarket) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (storedMarket.status !== 'active') {
      return c.json({ 
        error: 'Market not active',
        message: 'Activate market first with /activate endpoint',
      }, 400);
    }
    
    if (!tokenType || !amount || !recipientTokenAddress) {
      return c.json({
        error: 'Missing required fields',
        required: ['tokenType (YES/NO)', 'amount', 'recipientTokenAddress'],
      }, 400);
    }
    
    // Note: In production, we'd reconstruct the ActiveMarket object
    // For now, we'll do the minting directly using the stored UTXO info
    
    // Use yesCategoryTxid (TXID format) to match UTXOs from ElectrumNetworkProvider
    const tokenCategory = tokenType === 'YES' || tokenType === 'yes'
      ? storedMarket.yesCategoryTxid
      : storedMarket.noCategoryTxid;
    
    if (!tokenCategory) {
      return c.json({ error: 'Token category not found' }, 500);
    }
    
    console.log(`\n[Coordinator] Minting ${amount} ${tokenType} tokens...`);
    
    // Find the minting NFT
    const coordinatorTokens = await provider.getUtxos(coordinator.tokenAddress);
    const mintingNft = coordinatorTokens.find(u =>
      u.token?.category === tokenCategory &&
      u.token?.nft?.capability === 'minting'
    );
    
    if (!mintingNft) {
      return c.json({ 
        error: 'Minting NFT not found',
        message: 'Coordinator does not hold the minting NFT for this token',
      }, 500);
    }
    
    // Get BCH for fees
    const bchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }
    
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    const tokenAmount = BigInt(amount);
    
    // Use the category from the found minting NFT to ensure exact byte match
    const actualCategory = mintingNft.token!.category;
    console.log(`[Coordinator] Found minting NFT with category: ${actualCategory}`);
    console.log(`[Coordinator] Minting NFT UTXO: ${mintingNft.txid}:${mintingNft.vout}`);
    console.log(`[Coordinator] Minting NFT has capability: ${mintingNft.token?.nft?.capability}`);
    console.log(`[Coordinator] Minting NFT satoshis: ${mintingNft.satoshis}`);
    
    const tx = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Keep minting NFT
      .addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: actualCategory,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: New tokens to recipient
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category: actualCategory,
          amount: tokenAmount,
        },
      });
    
    // Change
    const fee = 500n;
    const change = mintingNft.satoshis + feeUtxo.satoshis - 2000n - fee;
    if (change > 546n) {
      tx.addOutput({ to: coordinator.address, amount: change });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    // Update supply tracking
    if (tokenType === 'YES' || tokenType === 'yes') {
      storedMarket.yesMintedSupply = (BigInt(storedMarket.yesMintedSupply || '0') + tokenAmount).toString();
    } else {
      storedMarket.noMintedSupply = (BigInt(storedMarket.noMintedSupply || '0') + tokenAmount).toString();
    }
    
    console.log(`[Coordinator] Minted ${tokenAmount} ${tokenType} tokens`);
    console.log(`[Coordinator] TX: ${txid}`);
    
    return c.json({
      success: true,
      txid,
      tokenType,
      amount: tokenAmount.toString(),
      recipient: recipientTokenAddress,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${txid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Mint failed:', error);
    return c.json({ 
      error: 'Minting failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Resolve a market with oracle signature
 * 
 * Uses the oracle wallet to sign the resolution message and submit
 * the transaction to the smart contract.
 * 
 * Body: { outcome: 0 | 1 }  // 0 = NO wins, 1 = YES wins
 */
app.post('/markets/:id/resolve', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { outcome } = body;
    
    // Validate outcome
    if (outcome !== 0 && outcome !== 1) {
      return c.json({ 
        error: 'Invalid outcome',
        message: 'outcome must be 0 (NO wins) or 1 (YES wins)',
      }, 400);
    }
    
    const storedMarket = marketRegistry.get(id);
    if (!storedMarket) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (storedMarket.status === 'pending') {
      return c.json({ 
        error: 'Market not active',
        message: 'Market must be activated before resolution',
      }, 400);
    }
    
    if (storedMarket.outcome !== undefined) {
      return c.json({ 
        error: 'Market already resolved',
        outcome: storedMarket.outcome === 'yes' ? 1 : 0,
        message: `Market was resolved with outcome: ${storedMarket.outcome?.toUpperCase()}`,
      }, 400);
    }
    
    // Validate required market data
    if (!storedMarket.yesCategory || !storedMarket.noCategory || !storedMarket.contractAddress) {
      return c.json({ 
        error: 'Market data incomplete',
        message: 'Market is missing category or contract address data',
      }, 500);
    }
    
    console.log(`\n[Coordinator] Resolving market ${id}...`);
    console.log(`Outcome: ${outcome === 1 ? 'YES wins' : 'NO wins'}`);
    
    // Reconstruct the contract instance
    const yesCategoryBytes = hexToBin(storedMarket.yesCategory);
    const noCategoryBytes = hexToBin(storedMarket.noCategory);
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, oracle.publicKey, BigInt(storedMarket.minResolutionBlock)],
      { provider },
    );
    
    // Get current block height
    const currentBlock = await provider.getBlockHeight();
    console.log(`Current block: ${currentBlock}`);
    console.log(`Min resolution block: ${storedMarket.minResolutionBlock}`);
    
    // Use current block for resolution (must be >= minResolutionBlock)
    const resolutionBlock = Math.max(currentBlock, storedMarket.minResolutionBlock);
    
    // Create ActiveMarket object for the SDK
    const activeMarket: ActiveMarket = {
      id: storedMarket.id,
      question: storedMarket.question,
      oraclePk: oracle.publicKey,
      minResolutionBlock: storedMarket.minResolutionBlock,
      status: MarketActivationStatus.Active,
      yesCategory: {
        categoryId: yesCategoryBytes,
        categoryHex: storedMarket.yesCategory,
        genesisTxid: storedMarket.yesCategoryTxid!,
      },
      noCategory: {
        categoryId: noCategoryBytes,
        categoryHex: storedMarket.noCategory,
        genesisTxid: storedMarket.noCategoryTxid!,
      },
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: new Date(storedMarket.createdAt),
      activatedAt: storedMarket.activatedAt ? new Date(storedMarket.activatedAt) : new Date(),
      genesisTxid: storedMarket.genesisTxid!,
      yesMintingNftUtxo: storedMarket.yesMintingNftUtxo!,
      noMintingNftUtxo: storedMarket.noMintingNftUtxo!,
      yesMintedSupply: BigInt(storedMarket.yesMintedSupply || '0'),
      noMintedSupply: BigInt(storedMarket.noMintedSupply || '0'),
    };
    
    // Call the SDK to resolve the market
    const txid = await factory.resolveMarket(
      activeMarket,
      oracle,
      resolutionBlock,
      outcome as MarketOutcome,
    );
    
    // Update stored market
    storedMarket.outcome = outcome === 1 ? 'yes' : 'no';
    
    // Update database
    try {
      await dbResolveMarket(id, outcome, txid);
    } catch (dbError) {
      console.warn(`[Coordinator] DB update failed (non-critical):`, dbError);
    }
    
    console.log(`[Coordinator] Market resolved: ${id}`);
    console.log(`Outcome: ${outcome === 1 ? 'YES' : 'NO'} wins`);
    console.log(`TX: ${txid}`);
    
    return c.json({
      success: true,
      marketId: id,
      outcome,
      outcomeLabel: outcome === 1 ? 'YES wins' : 'NO wins',
      txid,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${txid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Resolution failed:', error);
    return c.json({ 
      error: 'Market resolution failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Redeem winning tokens for BCH after market resolution
 * 
 * Body: { 
 *   userAddress: string,      // User's BCH address for payout
 *   tokenUtxoTxid: string,    // TXID of the user's token UTXO
 *   tokenUtxoVout: number,    // Vout of the user's token UTXO
 *   amount: string            // Amount of tokens to redeem
 * }
 */
app.post('/markets/:id/redeem', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { userAddress, tokenUtxoTxid, tokenUtxoVout, amount } = body;
    
    // Validate inputs
    if (!userAddress || !tokenUtxoTxid || tokenUtxoVout === undefined || !amount) {
      return c.json({ 
        error: 'Missing required fields',
        required: ['userAddress', 'tokenUtxoTxid', 'tokenUtxoVout', 'amount'],
      }, 400);
    }
    
    const storedMarket = marketRegistry.get(id);
    if (!storedMarket) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (storedMarket.outcome === undefined) {
      return c.json({ 
        error: 'Market not resolved',
        message: 'Market must be resolved before redemption',
      }, 400);
    }
    
    console.log(`\n[Coordinator] Processing redemption for market ${id}...`);
    console.log(`User: ${userAddress}`);
    console.log(`Token UTXO: ${tokenUtxoTxid}:${tokenUtxoVout}`);
    console.log(`Amount: ${amount}`);
    
    // Reconstruct the contract instance
    const yesCategoryBytes = hexToBin(storedMarket.yesCategory!);
    const noCategoryBytes = hexToBin(storedMarket.noCategory!);
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, oracle.publicKey, BigInt(storedMarket.minResolutionBlock)],
      { provider },
    );
    
    // Create ActiveMarket object
    const activeMarket: ActiveMarket = {
      id: storedMarket.id,
      question: storedMarket.question,
      oraclePk: oracle.publicKey,
      minResolutionBlock: storedMarket.minResolutionBlock,
      status: MarketActivationStatus.Active,
      yesCategory: {
        categoryId: yesCategoryBytes,
        categoryHex: storedMarket.yesCategory!,
        genesisTxid: storedMarket.yesCategoryTxid!,
      },
      noCategory: {
        categoryId: noCategoryBytes,
        categoryHex: storedMarket.noCategory!,
        genesisTxid: storedMarket.noCategoryTxid!,
      },
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: new Date(storedMarket.createdAt),
      activatedAt: storedMarket.activatedAt ? new Date(storedMarket.activatedAt) : new Date(),
      genesisTxid: storedMarket.genesisTxid!,
      yesMintingNftUtxo: storedMarket.yesMintingNftUtxo!,
      noMintingNftUtxo: storedMarket.noMintingNftUtxo!,
      yesMintedSupply: BigInt(storedMarket.yesMintedSupply || '0'),
      noMintedSupply: BigInt(storedMarket.noMintedSupply || '0'),
    };
    
    // Get the token UTXO details
    // Note: In production, the user would provide a signed transaction
    // For demo, we use alice/bob wallets based on winning token type
    const winningOutcome = storedMarket.outcome;
    const winningWallet = winningOutcome === 'yes' ? alice : bob;
    
    // Get user's token UTXOs
    const userTokens = await provider.getUtxos(toTokenAddress(userAddress));
    const winningCategory = winningOutcome === 'yes' 
      ? storedMarket.yesCategoryTxid 
      : storedMarket.noCategoryTxid;
    
    const tokenUtxo = userTokens.find(u => 
      u.txid === tokenUtxoTxid && 
      u.vout === tokenUtxoVout &&
      u.token?.category === winningCategory
    );
    
    if (!tokenUtxo) {
      return c.json({ 
        error: 'Token UTXO not found',
        message: 'Could not find the specified token UTXO, or it does not contain winning tokens',
        expectedCategory: winningCategory,
      }, 400);
    }
    
    // Call the SDK to redeem tokens
    const result = await factory.redeemTokens(
      activeMarket,
      tokenUtxo,
      BigInt(amount),
      winningWallet,  // For demo, use alice/bob - in production, user would sign
      userAddress,
    );
    
    console.log(`[Coordinator] Redemption successful!`);
    console.log(`TX: ${result.txid}`);
    console.log(`BCH received: ${result.bchReceived} sats`);
    
    return c.json({
      success: true,
      marketId: id,
      txid: result.txid,
      bchReceived: result.bchReceived.toString(),
      explorerUrl: `https://chipnet.imaginary.cash/tx/${result.txid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Redemption failed:', error);
    return c.json({ 
      error: 'Token redemption failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Transfer existing tokens (for active markets only)
 * 
 * This transfers tokens that coordinator already holds.
 * Does NOT mint new tokens.
 */
app.post('/markets/:id/transfer', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { amount, tokenType, recipientTokenAddress } = body;
    
    const market = marketRegistry.get(id);
    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (market.status !== 'active') {
      return c.json({ 
        error: 'Market not active',
        message: 'Activate market first',
      }, 400);
    }
    
    if (!amount || !recipientTokenAddress || !tokenType) {
      return c.json({ 
        error: 'Missing required fields',
        required: ['amount', 'tokenType (yes/no)', 'recipientTokenAddress'],
      }, 400);
    }
    
    const normalizedTokenType = tokenType.toLowerCase();
    if (normalizedTokenType !== 'yes' && normalizedTokenType !== 'no') {
      return c.json({ error: 'tokenType must be "yes" or "no"' }, 400);
    }
    
    const tokenAmount = BigInt(amount);
    if (tokenAmount <= 0n || tokenAmount > 1000000n) {
      return c.json({ error: 'Amount must be between 1 and 1,000,000' }, 400);
    }
    
    console.log(`\n[Coordinator] Transferring ${tokenAmount} ${tokenType.toUpperCase()} tokens...`);
    
    // Get coordinator's token UTXOs
    const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    
    // Find the correct token UTXO
    const categoryTxid = normalizedTokenType === 'yes' ? market.yesCategoryTxid : market.noCategoryTxid;
    
    const tokenUtxo = tokenUtxos.find(u => 
      u.token?.category === categoryTxid &&
      !u.token?.nft &&  // Fungible only
      u.token?.amount >= tokenAmount
    );
    
    if (!tokenUtxo) {
      return c.json({ 
        error: `Insufficient ${tokenType.toUpperCase()} tokens`,
        message: 'Coordinator does not have enough tokens. Use /mint to create more.',
      }, 400);
    }
    
    // Get BCH UTXO for fees
    const bchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }
    
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    
    const tx = new TransactionBuilder({ provider })
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenAmount,
        },
      });
    
    // Token change
    const tokenChange = tokenUtxo.token!.amount - tokenAmount;
    if (tokenChange > 0n) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenChange,
        },
      });
    }
    
    // BCH change
    const fee = 500n;
    const bchChange = feeUtxo.satoshis + tokenUtxo.satoshis - 1000n - (tokenChange > 0n ? 1000n : 0n) - fee;
    if (bchChange > 546n) {
      tx.addOutput({ to: coordinator.address, amount: bchChange });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`[Coordinator] Transfer TX: ${txid}`);
    
    return c.json({
      success: true,
      txid,
      tokenType,
      amount: tokenAmount.toString(),
      recipient: recipientTokenAddress,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${txid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Transfer failed:', error);
    return c.json({ 
      error: 'Token transfer failed',
      message: error.message,
    }, 500);
  }
});

// Get coordinator's token balances for a market
app.get('/markets/:id/supply', async (c) => {
  try {
    const id = c.req.param('id');
    const market = marketRegistry.get(id);
    
    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (market.status !== 'active') {
      return c.json({
        marketId: id,
        status: 'pending',
        message: 'Market not yet active - no tokens exist',
      });
    }
    
    // Get coordinator's token UTXOs
    const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    
    // Calculate supply for each token type
    let yesBalance = 0n;
    let noBalance = 0n;
    let yesMintingNft = false;
    let noMintingNft = false;
    
    for (const utxo of tokenUtxos) {
      if (utxo.token) {
        if (utxo.token.category === market.yesCategoryTxid) {
          if (utxo.token.nft?.capability === 'minting') {
            yesMintingNft = true;
          } else if (!utxo.token.nft) {
            yesBalance += utxo.token.amount;
          }
        } else if (utxo.token.category === market.noCategoryTxid) {
          if (utxo.token.nft?.capability === 'minting') {
            noMintingNft = true;
          } else if (!utxo.token.nft) {
            noBalance += utxo.token.amount;
          }
        }
      }
    }
    
    return c.json({
      marketId: id,
      status: 'active',
      coordinator: {
        yesBalance: yesBalance.toString(),
        noBalance: noBalance.toString(),
        yesMintingNft,
        noMintingNft,
      },
      totalMinted: {
        yes: market.yesMintedSupply || '0',
        no: market.noMintedSupply || '0',
      },
      categories: {
        yes: market.yesCategoryTxid,
        no: market.noCategoryTxid,
      },
    });
    
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// Get coordinator info
app.get('/coordinator', async (c) => {
  try {
    const { fetchBalance } = await import('../wallet/electrum.js');
    const balance = await fetchBalance(coordinator.address);
    
    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balance: {
        satoshis: balance.satoshis.toString(),
        utxoCount: balance.utxoCount,
      },
      architecture: 'on-the-fly-minting',
    });
  } catch (error: any) {
    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balanceError: error.message,
      architecture: 'on-the-fly-minting',
    });
  }
});

// Start server
const PORT = 3002;

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║ BCH Prediction Market - Coordinator API (On-the-Fly)       ║');
console.log('╚════════════════════════════════════════════════════════════╝');
console.log(`\nNetwork: Chipnet`);
console.log(`Coordinator: ${coordinator.address}`);
console.log(`Oracle: ${oracle.address}`);
console.log(`Architecture: On-the-fly minting (tokens created on first trade)`);
console.log(`\nStarting server on port ${PORT}...`);

serve({
  fetch: app.fetch,
  port: PORT,
});

console.log(`\n✅ Coordinator API running at http://localhost:${PORT}`);

// Load markets from database on startup
(async () => {
  try {
    const dbMarkets = await getAllMarketsFromDb();
    for (const market of dbMarkets) {
      // Convert DB market to StoredMarket format
      // Note: DB uses snake_case (yes_category), StoredMarket uses camelCase
      const storedMarket: StoredMarket = {
        id: market.id,
        question: market.question,
        oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
        minResolutionBlock: 0,
        createdAt: new Date(market.created_at).toISOString(),
        status: market.status as 'pending' | 'active',
        yesCategory: market.yes_category || undefined,
        noCategory: market.no_category || undefined,
        contractAddress: market.contract_address || undefined,
        yesCategoryTxid: market.yes_category || undefined,
        noCategoryTxid: market.no_category || undefined,
        activatedAt: market.activated_at ? new Date(market.activated_at).toISOString() : undefined,
        genesisTxid: market.yes_category || undefined, // Using yesCategory as proxy
        outcome: market.outcome === 1 ? 'yes' : market.outcome === 0 ? 'no' : undefined,
      };
      marketRegistry.set(market.id, storedMarket);
    }
    console.log(`[DB] Loaded ${dbMarkets.length} markets from database`);
  } catch (err) {
    console.warn('[DB] Failed to load markets from database:', err);
  }
})();

// Register existing markets with order book on startup (with delay to let orderbook start)
setTimeout(async () => {
  if (marketRegistry.size > 0) {
    console.log(`\n[Coordinator] Registering ${marketRegistry.size} existing markets with order book...`);
    for (const market of marketRegistry.values()) {
      await registerWithOrderBook(market);
    }
  }
}, 3000);
console.log('\nEndpoints:');
console.log('  GET  /                    - Health check');
console.log('  GET  /markets             - List all markets');
console.log('  POST /markets             - Register new market (off-chain)');
console.log('  GET  /markets/:id         - Get market details');
console.log('  POST /markets/:id/activate - Activate market (first trade)');
console.log('  POST /markets/:id/resolve  - Resolve market (oracle)');
console.log('  POST /markets/:id/redeem   - Redeem winning tokens');
console.log('  POST /markets/:id/mint     - Mint additional tokens');
console.log('  POST /markets/:id/transfer - Transfer existing tokens');
console.log('  GET  /markets/:id/supply   - Get coordinator token supply');
console.log('  GET  /coordinator          - Coordinator info');
