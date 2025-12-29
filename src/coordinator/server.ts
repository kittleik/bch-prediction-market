/**
 * BCH Prediction Market - Coordinator API Server
 * 
 * Backend service that runs with coordinator credentials.
 * Handles instant market creation with pre-minted tokens.
 * 
 * ARCHITECTURE (Pre-Minted / Instant Market):
 * - POST /markets creates market instantly with 1B YES + 1B NO tokens
 * - All tokens held by coordinator, distributed on order matches
 * - POST /markets/:id/distribute transfers tokens to buyers
 * 
 * Run: npm run coordinator
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import {
  ElectrumNetworkProvider,
  TransactionBuilder,
  SignatureTemplate,
  placeholderP2PKHUnlocker,
} from 'cashscript';
import { stringify } from '@bitauth/libauth';
import {
  decodeCashAddress,
  encodeCashAddress,
  CashAddressType,
  hash160,
  binToHex,
  cashAddressToLockingBytecode,
} from '@bitauth/libauth';
import { coordinator, oracle, hexToBin, alice, bob, signResolution } from '../../scripts/common.js';
import { MarketFactory, createMarketFactory } from '../sdk/MarketFactory.js';
import {
  MUSD_CATEGORY,
  MUSD_CATEGORY_TXID,
  formatMusd,
  getMusdCategoryBytes,
} from '../config/musd.js';
import { 
  MarketActivationStatus, 
  PendingMarket, 
  ActiveMarket,
  ActivationOrder,
  OrderTokenType,
  MintingNftUtxo,
  MarketOutcome,
  InstantMarket,
  TOTAL_TOKEN_SUPPLY,
  TOKEN_DECIMALS,
} from '../sdk/types.js';
import { Contract } from 'cashscript';
import ConditionalTokensArtifact from '../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };
import BuyOrderArtifact from '../../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../../artifacts/SellOrder.json' with { type: 'json' };
import {
  resolveMarket as dbResolveMarket,
  getAllMarketsFromDb,
  createEvent as dbCreateEvent,
  getEvent as dbGetEvent,
  getAllEvents as dbGetAllEvents,
  activateEvent as dbActivateEvent,
  resolveEvent as dbResolveEvent,
  getEventWithMarkets,
  getEventProbabilities,
  Event as DbEvent,
  recordTrade,
} from '../db/index.js';
import MultiOutcomeMarketArtifact from '../../artifacts/MultiOutcomeMarket.json' with { type: 'json' };

/**
 * Convert a regular BCH address to a token-aware address
 * Regular: bchtest:q... (p2pkh) or bchtest:p... (p2sh)
 * Token:   bchtest:z... (p2pkhWithTokens) or bchtest:r... (p2shWithTokens)
 * 
 * If already a token address, returns unchanged.
 */
/**
 * Ensure address has proper network prefix
 */
function ensurePrefixGlobal(addr: string): string {
  if (!addr.includes(':')) {
    // Address missing prefix - add bchtest: for chipnet
    return `bchtest:${addr}`;
  }
  return addr;
}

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

/**
 * Reverse a hex string (convert between big-endian and little-endian)
 * Used to convert token category txid (BE) to contract format (LE)
 */
function reverseHex(hex: string): string {
  const bytes = hex.match(/.{2}/g);
  if (!bytes) return hex;
  return bytes.reverse().join('');
}

// Order book server URL
const ORDERBOOK_URL = 'http://localhost:3003';

/**
 * Stored market (in-memory registry)
 * Uses instant market creation with pre-minted tokens
 */
interface StoredMarket {
  id: string;
  question: string;
  oraclePk: string;
  minResolutionBlock: number;
  createdAt: string;
  
  // Status: 'active' immediately after creation (instant markets)
  // Legacy 'pending' status no longer used for new markets
  // 'resolved' when market has been resolved with an outcome
  status: 'pending' | 'active' | 'resolved';
  
  // Linked markets fields (when part of a multi-outcome group)
  linkedGroupId?: string;        // ID of the LinkedMarkets group
  linkedOutcomeIndex?: number;   // Which outcome this market represents (0-based)
  
  // Market fields (set on creation for instant markets)
  contractAddress?: string;
  tokenAddress?: string;
  yesCategory?: string;           // Token category (hex, little-endian)
  yesCategoryTxid?: string;       // Genesis txid for YES tokens
  noCategory?: string;            // Token category (hex, little-endian)
  noCategoryTxid?: string;        // Genesis txid for NO tokens
  genesisTxid?: string;           // Genesis TX (creates all tokens)
  activatedAt?: string;
  
  // Pre-minted supply (instant markets)
  totalSupply?: string;           // Total supply per token type (1B)
  yesCirculating?: string;        // YES tokens distributed to users
  noCirculating?: string;         // NO tokens distributed to users
  musdCollateral?: string;        // MUSD collected from distributions
  
  // Legacy fields (for backwards compatibility)
  yesMintingNftUtxo?: MintingNftUtxo;
  noMintingNftUtxo?: MintingNftUtxo;
  yesMintedSupply?: string;
  noMintedSupply?: string;
  
  // Resolution
  outcome?: 'yes' | 'no';
  resolutionTxid?: string;
  resolvedAt?: string;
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
  const active = allMarkets.filter(m => m.status === 'active').length;
  const pending = allMarkets.filter(m => m.status === 'pending').length;
  
  return c.json({ 
    service: 'BCH Prediction Market - Coordinator API',
    status: 'running',
    network: 'chipnet',
    coordinator: coordinator.address,
    markets: {
      total: marketRegistry.size,
      active,
      pending, // Legacy - should be 0 for new markets
    },
    architecture: 'instant-premint',
    tokenSupply: TOTAL_TOKEN_SUPPLY.toString(),
  });
});

// Coordinator config (for MintingOrder covenants)
app.get('/config', (c) => {
  // Get coordinator's public key hash (needed for MintingOrder covenants)
  const coordinatorPkh = binToHex(hash160(coordinator.publicKey));
  
  return c.json({
    network: 'chipnet',
    coordinatorAddress: coordinator.address,
    coordinatorTokenAddress: coordinator.tokenAddress,
    coordinatorPkh,
    musdCategory: MUSD_CATEGORY_TXID,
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
 * Create a new market (INSTANT - with pre-minted tokens)
 * 
 * This creates the market instantly with 1 billion YES and 1 billion NO tokens.
 * All tokens are held by the coordinator and distributed when orders match.
 * 
 * Body: { question: string, minResolutionBlock?: number }
 */
app.post('/markets', async (c) => {
  try {
    const body = await c.req.json();
    const { question, minResolutionBlock = 0 } = body;
    
    if (!question) {
      return c.json({ error: 'Question is required' }, 400);
    }
    
    console.log('\n[Coordinator] Creating instant market with pre-minted tokens...');
    console.log(`Question: ${question}`);
    console.log(`Total supply: ${TOTAL_TOKEN_SUPPLY} per token type (YES/NO)`);
    
    // Generate unique market ID
    const marketId = `market_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    
    // Step 1: Create pre-genesis UTXO for YES category
    console.log('[Coordinator] Creating pre-genesis UTXO for YES...');
    const utxos1 = await provider.getUtxos(coordinator.address);
    const fundingUtxo1 = utxos1.find(u => !u.token && u.satoshis >= 5000n);
    
    if (!fundingUtxo1) {
      return c.json({ error: 'Coordinator needs BCH for pre-genesis' }, 500);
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
    console.log(`  YES pre-genesis TX: ${yesPreGenesisTxid}`);
    
    // Wait for propagation
    await new Promise(r => setTimeout(r, 2000));
    
    // Step 2: Create pre-genesis UTXO for NO category
    console.log('[Coordinator] Creating pre-genesis UTXO for NO...');
    const utxos2 = await provider.getUtxos(coordinator.address);
    const fundingUtxo2 = utxos2.find(u => !u.token && u.satoshis >= 5000n && u.txid !== yesPreGenesisTxid);
    
    if (!fundingUtxo2) {
      return c.json({ error: 'Coordinator needs more BCH for pre-genesis' }, 500);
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
    console.log(`  NO pre-genesis TX: ${noPreGenesisTxid}`);
    
    // Wait for propagation
    console.log('[Coordinator] Waiting for pre-genesis propagation...');
    await new Promise(r => setTimeout(r, 5000));
    
    // Step 3: Build genesis transaction with full supply
    console.log('[Coordinator] Building genesis transaction with full supply...');
    
    // Get UTXOs for genesis
    const allUtxos = await provider.getUtxos(coordinator.address);
    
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
    const fundingUtxo = allUtxos.find(u => 
      !u.token && 
      u.satoshis >= 10000n && 
      u.txid !== yesPreGenesisTxid && 
      u.txid !== noPreGenesisTxid
    );
    
    if (!fundingUtxo) {
      return c.json({ error: 'Coordinator needs BCH for genesis transaction' }, 500);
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
      // Output 1: All YES tokens to coordinator
      .addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: yesPreGenesisTxid,
          amount: TOTAL_TOKEN_SUPPLY,
        },
      })
      // Output 2: All NO tokens to coordinator
      .addOutput({
        to: coordinator.tokenAddress,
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
      tx = tx.addOutput({ to: coordinator.address, amount: changeAmount });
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
    
    marketRegistry.set(storedMarket.id, storedMarket);
    
    console.log(`[Coordinator] Market created: ${storedMarket.id}`);
    console.log(`[Coordinator] Status: ACTIVE (ready to trade immediately)`);
    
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
      explorerUrl: `https://chipnet.imaginary.cash/tx/${genesisTxid}`,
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
            musdAmount: 'number (MUSD raw units, 6 decimals)',
            // Optional covenant fields for trustless mode
            lockTxid: 'string? (covenant lock txid)',
            lockVout: 'number? (covenant UTXO index)',
            covenantAddress: 'string? (covenant address)',
          },
          noOrder: {
            walletAddress: 'string (BCH address)', 
            tokenAddress: 'string (token address)',
            amount: 'number (token amount)',
            musdAmount: 'number (MUSD raw units, 6 decimals)',
            // Optional covenant fields for trustless mode
            lockTxid: 'string? (covenant lock txid)',
            lockVout: 'number? (covenant UTXO index)',
            covenantAddress: 'string? (covenant address)',
          },
        },
        musdCategory: MUSD_CATEGORY_TXID,
      }, 400);
    }
    
    // Check if this is a covenant-locked activation
    const yesCovenant = yesOrder.lockTxid && yesOrder.covenantAddress;
    const noCovenant = noOrder.lockTxid && noOrder.covenantAddress;
    
    if (yesCovenant && noCovenant) {
      console.log(`\n[Coordinator] 🔒 Covenant-locked orders detected for market ${id}`);
      console.log(`  YES MintingOrder: ${yesOrder.lockTxid}:${yesOrder.lockVout}`);
      console.log(`  NO MintingOrder: ${noOrder.lockTxid}:${noOrder.lockVout}`);
      console.log(`  ✅ Ghost orders prevented - MUSD is locked in covenants on-chain`);
      // Note: Currently using coordinator's MUSD for simplicity.
      // The user's MintingOrder covenants prove their funds exist (no ghost orders).
      // Future: Spend directly from MintingOrder covenants for full trustlessness.
    } else if (yesCovenant || noCovenant) {
      console.log(`\n[Coordinator] ⚠️ Partial covenant lock detected`);
      console.log(`  YES covenant: ${yesCovenant ? `${yesOrder.lockTxid}:${yesOrder.lockVout}` : 'NONE'}`);
      console.log(`  NO covenant: ${noCovenant ? `${noOrder.lockTxid}:${noOrder.lockVout}` : 'NONE'}`);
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
    
    // Helper to ensure address has proper prefix
    const ensurePrefix = (addr: string): string => {
      if (!addr.includes(':')) {
        // Address missing prefix - add bchtest: for chipnet
        return `bchtest:${addr}`;
      }
      return addr;
    };
    
    try {
      const yesAddrWithPrefix = ensurePrefix(yesOrder.tokenAddress);
      yesRecipientTokenAddr = toTokenAddress(yesAddrWithPrefix);
      console.log(`[Coordinator] Converted YES recipient: ${yesOrder.tokenAddress} → ${yesRecipientTokenAddr}`);
    } catch (e) {
      // Already a token address or conversion failed, try with prefix
      yesRecipientTokenAddr = ensurePrefix(yesOrder.tokenAddress);
      console.log(`[Coordinator] Using YES address with prefix: ${yesRecipientTokenAddr}`);
    }
    
    try {
      const noAddrWithPrefix = ensurePrefix(noOrder.tokenAddress);
      noRecipientTokenAddr = toTokenAddress(noAddrWithPrefix);
      console.log(`[Coordinator] Converted NO recipient: ${noOrder.tokenAddress} → ${noRecipientTokenAddr}`);
    } catch (e) {
      // Already a token address or conversion failed, try with prefix
      noRecipientTokenAddr = ensurePrefix(noOrder.tokenAddress);
      console.log(`[Coordinator] Using NO address with prefix: ${noRecipientTokenAddr}`);
    }
    
    // Demo architecture: Coordinator funds the transaction using alice/bob wallets
    // (they have BCH and we have their private keys for signing)
    // BUT tokens are sent to the ACTUAL user's address via recipientTokenAddress
    const yesWallet = alice; // Funding wallet (has BCH, can sign)
    const noWallet = bob;    // Funding wallet (has BCH, can sign)
    
    // Build activation orders with user's actual addresses as recipients
    // Note: musdAmount can be provided or we fall back to deprecated bchAmount for compatibility
    const yesMusdAmount = BigInt(yesOrder.musdAmount ?? yesOrder.bchAmount ?? 0);
    const noMusdAmount = BigInt(noOrder.musdAmount ?? noOrder.bchAmount ?? 0);
    
    console.log(`[Coordinator] MUSD collateral:`);
    console.log(`  YES: ${formatMusd(yesMusdAmount)} MUSD`);
    console.log(`  NO: ${formatMusd(noMusdAmount)} MUSD`);
    
    const yesActivationOrder: ActivationOrder = {
      wallet: yesWallet,
      tokenType: OrderTokenType.YES,
      amount: BigInt(yesOrder.amount),
      musdAmount: yesMusdAmount,
      recipientTokenAddress: yesRecipientTokenAddr, // User's token-aware address!
      // Track covenant info if user locked funds (for future trustless activation)
      mintingOrderCovenant: yesCovenant ? {
        lockTxid: yesOrder.lockTxid!,
        lockVout: yesOrder.lockVout!,
        covenantAddress: yesOrder.covenantAddress!,
        lockedMusdAmount: yesMusdAmount, // Validated by orderbook
      } : undefined,
    };
    
    const noActivationOrder: ActivationOrder = {
      wallet: noWallet,
      tokenType: OrderTokenType.NO,
      amount: BigInt(noOrder.amount),
      musdAmount: noMusdAmount,
      recipientTokenAddress: noRecipientTokenAddr, // User's token-aware address!
      // Track covenant info if user locked funds (for future trustless activation)
      mintingOrderCovenant: noCovenant ? {
        lockTxid: noOrder.lockTxid!,
        lockVout: noOrder.lockVout!,
        covenantAddress: noOrder.covenantAddress!,
        lockedMusdAmount: noMusdAmount, // Validated by orderbook
      } : undefined,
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
 * Mint a pair of tokens (YES + NO) for cross-book matching
 * 
 * Called by the orderbook when complementary YES BUY + NO BUY orders
 * have prices that sum to >= $1.00.
 * 
 * This creates new token pairs and distributes them atomically.
 * In the future, this should use covenants to spend locked MUSD.
 * 
 * Body: {
 *   amount: string,              // Token amount to mint
 *   yesRecipientTokenAddress: string,
 *   noRecipientTokenAddress: string,
 *   yesMusdAmount?: string,      // MUSD locked by YES buyer
 *   noMusdAmount?: string,       // MUSD locked by NO buyer
 *   yesCovenant?: { lockTxid, lockVout, covenantAddress },
 *   noCovenant?: { lockTxid, lockVout, covenantAddress },
 * }
 */
app.post('/markets/:id/mint-pair', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { 
      amount, 
      yesRecipientTokenAddress, 
      noRecipientTokenAddress,
      yesMusdAmount,
      noMusdAmount,
    } = body;
    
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
    
    if (!amount || !yesRecipientTokenAddress || !noRecipientTokenAddress) {
      return c.json({
        error: 'Missing required fields',
        required: ['amount', 'yesRecipientTokenAddress', 'noRecipientTokenAddress'],
      }, 400);
    }
    
    const tokenAmount = BigInt(amount);
    
    // Convert recipient addresses to token addresses (z-prefix)
    // This is required because tokens can only be sent to token-aware addresses
    let yesTokenAddr: string;
    let noTokenAddr: string;
    
    try {
      const yesWithPrefix = ensurePrefixGlobal(yesRecipientTokenAddress);
      console.log(`[Coordinator] Converting YES address: ${yesWithPrefix}`);
      yesTokenAddr = toTokenAddress(yesWithPrefix);
    } catch (e: any) {
      console.error(`[Coordinator] YES address conversion failed:`, e.message);
      return c.json({
        error: 'Invalid YES recipient address',
        message: `Could not convert ${yesRecipientTokenAddress} to token address: ${e.message}`,
      }, 400);
    }
    
    try {
      const noWithPrefix = ensurePrefixGlobal(noRecipientTokenAddress);
      console.log(`[Coordinator] Converting NO address: ${noWithPrefix}`);
      noTokenAddr = toTokenAddress(noWithPrefix);
    } catch (e: any) {
      console.error(`[Coordinator] NO address conversion failed:`, e.message);
      return c.json({
        error: 'Invalid NO recipient address',
        message: `Could not convert ${noRecipientTokenAddress} to token address: ${e.message}`,
      }, 400);
    }
    
    console.log(`\n[Coordinator] 🎯 Minting token pair for cross-book match...`);
    console.log(`  Market: ${id}`);
    console.log(`  Amount: ${tokenAmount} tokens`);
    console.log(`  YES recipient: ${yesRecipientTokenAddress} → ${yesTokenAddr}`);
    console.log(`  NO recipient: ${noRecipientTokenAddress} → ${noTokenAddr}`);
    if (yesMusdAmount) console.log(`  YES MUSD: ${formatMusd(BigInt(yesMusdAmount))} MUSD`);
    if (noMusdAmount) console.log(`  NO MUSD: ${formatMusd(BigInt(noMusdAmount))} MUSD`);
    
    // Find both minting NFTs
    const coordinatorTokens = await provider.getUtxos(coordinator.tokenAddress);
    
    console.log(`[Coordinator] Looking for minting NFTs...`);
    console.log(`  Expected YES category: ${storedMarket.yesCategoryTxid}`);
    console.log(`  Expected NO category: ${storedMarket.noCategoryTxid}`);
    console.log(`  Total coordinator token UTXOs: ${coordinatorTokens.length}`);
    
    const yesMintingNft = coordinatorTokens.find(u =>
      u.token?.category === storedMarket.yesCategoryTxid &&
      u.token?.nft?.capability === 'minting'
    );
    
    const noMintingNft = coordinatorTokens.find(u =>
      u.token?.category === storedMarket.noCategoryTxid &&
      u.token?.nft?.capability === 'minting'
    );
    
    if (!yesMintingNft) {
      // Debug: show what categories we have
      const allMinting = coordinatorTokens.filter(u => u.token?.nft?.capability === 'minting');
      console.log(`[Coordinator] Available minting NFTs (${allMinting.length}):`);
      allMinting.slice(0, 5).forEach(m => console.log(`    - ${m.token?.category}`));
      
      return c.json({ 
        error: 'YES minting NFT not found',
        message: 'Coordinator does not hold the YES minting NFT',
      }, 500);
    }
    
    if (!noMintingNft) {
      return c.json({ 
        error: 'NO minting NFT not found',
        message: 'Coordinator does not hold the NO minting NFT',
      }, 500);
    }
    
    console.log(`[Coordinator] ✅ Found YES minting NFT: ${yesMintingNft.txid}:${yesMintingNft.vout}`);
    console.log(`    Category: ${yesMintingNft.token?.category}`);
    console.log(`    Capability: ${yesMintingNft.token?.nft?.capability}`);
    console.log(`    FT amount: ${yesMintingNft.token?.amount}`);
    console.log(`[Coordinator] ✅ Found NO minting NFT: ${noMintingNft.txid}:${noMintingNft.vout}`);
    console.log(`    Category: ${noMintingNft.token?.category}`);
    console.log(`    Capability: ${noMintingNft.token?.nft?.capability}`);
    console.log(`    FT amount: ${noMintingNft.token?.amount}`);
    
    // Get BCH for fees
    const bchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }
    
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    
    // Build transaction to mint both YES and NO tokens
    // Inputs: YES minting NFT, NO minting NFT, BCH for fees
    // Outputs: 
    //   1. Keep YES minting NFT
    //   2. YES tokens to buyer
    //   3. Keep NO minting NFT
    //   4. NO tokens to buyer
    //   5. Change
    
    // Mint YES and NO tokens in separate transactions
    // (Minting from multiple categories in one TX has issues)
    
    console.log(`[Coordinator] Minting YES tokens...`);
    
    // Transaction 1: Mint YES tokens
    const yesTx = new TransactionBuilder({ provider })
      .addInput(yesMintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Keep YES minting NFT
      .addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: yesMintingNft.token!.category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: YES tokens to recipient
      .addOutput({
        to: yesTokenAddr,
        amount: 1000n,
        token: {
          category: yesMintingNft.token!.category,
          amount: tokenAmount,
        },
      });
    
    // Change for YES tx
    const yesFee = 500n;
    const yesChange = yesMintingNft.satoshis + feeUtxo.satoshis - 2000n - yesFee;
    if (yesChange > 546n) {
      yesTx.addOutput({ to: coordinator.address, amount: yesChange });
    }
    
    const yesResult = await yesTx.send();
    const yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
    console.log(`[Coordinator] ✅ YES tokens minted: ${yesTxid}`);
    
    // Wait a moment for the first transaction to propagate
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    console.log(`[Coordinator] Minting NO tokens...`);
    
    // Get fresh fee UTXO for second transaction
    const bchUtxos2 = await provider.getUtxos(coordinator.address);
    const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 2000n && !u.token);
    
    if (!feeUtxo2) {
      // Return partial success
      return c.json({
        success: true,
        partial: true,
        yesTxid,
        amount: tokenAmount.toString(),
        yesRecipient: yesTokenAddr,
        error: 'Could not mint NO tokens - no fee UTXO available',
      });
    }
    
    // Transaction 2: Mint NO tokens
    const noTx = new TransactionBuilder({ provider })
      .addInput(noMintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo2, sigTemplate.unlockP2PKH())
      // Output 0: Keep NO minting NFT
      .addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: noMintingNft.token!.category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: NO tokens to recipient
      .addOutput({
        to: noTokenAddr,
        amount: 1000n,
        token: {
          category: noMintingNft.token!.category,
          amount: tokenAmount,
        },
      });
    
    // Change for NO tx
    const noFee = 500n;
    const noChange = noMintingNft.satoshis + feeUtxo2.satoshis - 2000n - noFee;
    if (noChange > 546n) {
      noTx.addOutput({ to: coordinator.address, amount: noChange });
    }
    
    const noResult = await noTx.send();
    const noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
    console.log(`[Coordinator] ✅ NO tokens minted: ${noTxid}`);
    
    const txid = `${yesTxid},${noTxid}`;
    
    // Update supply tracking
    storedMarket.yesMintedSupply = (BigInt(storedMarket.yesMintedSupply || '0') + tokenAmount).toString();
    storedMarket.noMintedSupply = (BigInt(storedMarket.noMintedSupply || '0') + tokenAmount).toString();
    
    console.log(`[Coordinator] ✅ Minted ${tokenAmount} YES + ${tokenAmount} NO tokens`);
    console.log(`[Coordinator]   YES TX: ${yesTxid}`);
    console.log(`[Coordinator]   NO TX: ${noTxid}`);
    console.log(`[Coordinator]   YES Explorer: https://chipnet.imaginary.cash/tx/${yesTxid}`);
    console.log(`[Coordinator]   NO Explorer: https://chipnet.imaginary.cash/tx/${noTxid}`);
    
    return c.json({
      success: true,
      txid: yesTxid, // Primary txid for backwards compatibility
      yesTxid,
      noTxid,
      amount: tokenAmount.toString(),
      yesRecipient: yesTokenAddr,
      noRecipient: noTokenAddr,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${yesTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Mint-pair failed:', error);
    return c.json({ 
      error: 'Minting pair failed',
      message: error.message,
    }, 500);
  }
});

/**
 * Distribute tokens from coordinator supply to buyers
 * 
 * Called when YES BUY + NO BUY orders match (cross-book match).
 * Transfers pre-minted tokens from coordinator to buyers.
 * 
 * If buyers have covenant-locked MUSD (BuyOrder contracts), this endpoint
 * will fill those covenants and collect MUSD for the coordinator.
 * 
 * Body: {
 *   amount: string,              // Token amount to distribute
 *   yesRecipient: string,        // YES buyer's token address
 *   noRecipient: string,         // NO buyer's token address
 *   yesMusdAmount?: string,      // MUSD to collect from YES buyer
 *   noMusdAmount?: string,       // MUSD to collect from NO buyer
 *   yesCovenant?: {              // YES buyer's covenant info (optional)
 *     lockTxid: string,
 *     lockVout: number,
 *     address: string,
 *     makerPkh: string,
 *     price: string,
 *   },
 *   noCovenant?: {               // NO buyer's covenant info (optional)
 *     lockTxid: string,
 *     lockVout: number,
 *     address: string,
 *     makerPkh: string,
 *     price: string,
 *   },
 * }
 */
app.post('/markets/:id/distribute', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { 
      amount, 
      yesRecipient, 
      noRecipient,
      yesMusdAmount,
      noMusdAmount,
      yesCovenant,
      noCovenant,
    } = body;
    
    const storedMarket = marketRegistry.get(id);
    if (!storedMarket) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (storedMarket.status !== 'active') {
      return c.json({ 
        error: 'Market not active',
        message: 'Market must be created before distribution',
      }, 400);
    }
    
    if (!amount || !yesRecipient || !noRecipient) {
      return c.json({
        error: 'Missing required fields',
        required: ['amount', 'yesRecipient', 'noRecipient'],
      }, 400);
    }
    
    const tokenAmount = BigInt(amount);
    
    // Check we have enough tokens in supply
    const yesCirculating = BigInt(storedMarket.yesCirculating || '0');
    const noCirculating = BigInt(storedMarket.noCirculating || '0');
    const totalSupply = BigInt(storedMarket.totalSupply || TOTAL_TOKEN_SUPPLY.toString());
    const yesAvailable = totalSupply - yesCirculating;
    const noAvailable = totalSupply - noCirculating;
    
    if (tokenAmount > yesAvailable || tokenAmount > noAvailable) {
      return c.json({
        error: 'Insufficient token supply',
        requested: tokenAmount.toString(),
        yesAvailable: yesAvailable.toString(),
        noAvailable: noAvailable.toString(),
      }, 400);
    }
    
    // Convert recipient addresses to token addresses (z-prefix)
    let yesTokenAddr: string;
    let noTokenAddr: string;
    
    try {
      yesTokenAddr = toTokenAddress(ensurePrefixGlobal(yesRecipient));
    } catch (e: any) {
      return c.json({
        error: 'Invalid YES recipient address',
        message: e.message,
      }, 400);
    }
    
    try {
      noTokenAddr = toTokenAddress(ensurePrefixGlobal(noRecipient));
    } catch (e: any) {
      return c.json({
        error: 'Invalid NO recipient address',
        message: e.message,
      }, 400);
    }
    
    console.log(`\n[Coordinator] 🎯 Distributing tokens for cross-book match...`);
    console.log(`  Market: ${id}`);
    console.log(`  Amount: ${tokenAmount} tokens`);
    console.log(`  YES recipient: ${yesTokenAddr}`);
    console.log(`  NO recipient: ${noTokenAddr}`);
    if (yesMusdAmount) console.log(`  YES MUSD: ${formatMusd(BigInt(yesMusdAmount))} MUSD`);
    if (noMusdAmount) console.log(`  NO MUSD: ${formatMusd(BigInt(noMusdAmount))} MUSD`);
    if (yesCovenant) console.log(`  YES covenant: ${yesCovenant.lockTxid}:${yesCovenant.lockVout}`);
    if (noCovenant) console.log(`  NO covenant: ${noCovenant.lockTxid}:${noCovenant.lockVout}`);
    
    // Find coordinator's token UTXOs
    const coordinatorTokens = await provider.getUtxos(coordinator.tokenAddress);
    
    const yesTokenUtxo = coordinatorTokens.find(u =>
      u.token?.category === storedMarket.yesCategoryTxid &&
      !u.token?.nft && // Fungible only (not the state NFT)
      u.token?.amount >= tokenAmount
    );
    
    const noTokenUtxo = coordinatorTokens.find(u =>
      u.token?.category === storedMarket.noCategoryTxid &&
      !u.token?.nft && // Fungible only
      u.token?.amount >= tokenAmount
    );
    
    if (!yesTokenUtxo) {
      return c.json({ 
        error: 'Insufficient YES token balance',
        message: 'Coordinator does not have enough YES tokens',
      }, 500);
    }
    
    if (!noTokenUtxo) {
      return c.json({ 
        error: 'Insufficient NO token balance',
        message: 'Coordinator does not have enough NO tokens',
      }, 500);
    }
    
    console.log(`[Coordinator] ✅ Found YES tokens: ${yesTokenUtxo.token?.amount}`);
    console.log(`[Coordinator] ✅ Found NO tokens: ${noTokenUtxo.token?.amount}`);
    
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    let musdCollected = 0n;
    
    // =========================================================================
    // Transaction 1: Distribute YES tokens
    // If yesCovenant is provided, fill the BuyOrder covenant and collect MUSD
    // Otherwise, just send tokens directly (fallback for non-covenant orders)
    // =========================================================================
    let yesTxid: string;
    
    if (yesCovenant && yesCovenant.lockTxid && yesCovenant.makerPkh && yesCovenant.price) {
      console.log(`[Coordinator] Filling YES BuyOrder covenant...`);
      
      // Reconstruct the BuyOrder contract
      // NOTE: storedMarket.yesCategory is already in little-endian (contract format)
      // Do NOT reverse it - it was stored as categoryHex which is LE bytes
      const makerPkhBytes = hexToBin(yesCovenant.makerPkh);
      const tokenCategoryBytes = hexToBin(storedMarket.yesCategory!);
      const pricePerToken = BigInt(yesCovenant.price);
      const makerTokenPkhBytes = makerPkhBytes; // Same as maker (tokens go to same address)
      const musdCategoryBytes = getMusdCategoryBytes();
      const coordinatorPkhBytes = coordinator.publicKeyHash;

      const buyOrderContract = new Contract(
        BuyOrderArtifact,
        [makerPkhBytes, tokenCategoryBytes, pricePerToken, makerTokenPkhBytes, musdCategoryBytes, coordinatorPkhBytes],
        { provider },
      );
      
      console.log(`[Coordinator]   Reconstructed BuyOrder at: ${buyOrderContract.address}`);
      
      // Derive the recipient address from makerTokenPkh (this MUST match the contract's expectation)
      // The contract builds: bytes25 makerTokenLockingBytecode = 0x76a914 + makerTokenPkh + 0x88ac
      // So we need to send to a P2PKH address derived from makerTokenPkh
      const yesBuyerTokenAddrResult = encodeCashAddress({
        prefix: 'bchtest',
        type: CashAddressType.p2pkhWithTokens, // Token-aware z-prefix address
        payload: makerTokenPkhBytes,
      });

      // encodeCashAddress returns either a string or an object with 'address' property
      let yesBuyerTokenAddr: string;
      if (typeof yesBuyerTokenAddrResult === 'string') {
        yesBuyerTokenAddr = yesBuyerTokenAddrResult;
      } else if (typeof yesBuyerTokenAddrResult === 'object' && 'address' in yesBuyerTokenAddrResult) {
        yesBuyerTokenAddr = yesBuyerTokenAddrResult.address;
      } else {
        console.error(`[Coordinator] ❌ Failed to encode buyer token address:`, yesBuyerTokenAddrResult);
        return c.json({ error: 'Invalid buyer address encoding' }, 500);
      }

      console.log(`[Coordinator]   Buyer token address (from PKH): ${yesBuyerTokenAddr}`);
      
      // Get the covenant UTXO
      // First try exact txid:vout match, then fall back to finding any MUSD UTXO at the address
      // (needed for partial fills where the covenant recreates at a new txid:vout)
      const covenantUtxos = await provider.getUtxos(buyOrderContract.address);
      let covenantUtxo = covenantUtxos.find(u => 
        u.txid === yesCovenant.lockTxid && 
        u.vout === yesCovenant.lockVout
      );
      
      // If not found by exact match, look for any MUSD UTXO with sufficient amount
      if (!covenantUtxo) {
        const requiredMusd = BigInt(yesMusdAmount || '0');
        covenantUtxo = covenantUtxos.find(u => 
          u.token?.category === MUSD_CATEGORY_TXID && 
          u.token?.amount >= requiredMusd
        );
        if (covenantUtxo) {
          console.log(`[Coordinator]   Found covenant UTXO at different location: ${covenantUtxo.txid}:${covenantUtxo.vout}`);
        }
      }
      
      if (!covenantUtxo) {
        console.log(`[Coordinator] ⚠️ YES covenant UTXO not found at ${buyOrderContract.address}, falling back to direct send`);
        // Fall back to direct send
        const bchUtxos = await provider.getUtxos(coordinator.address);
        const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);
        
        if (!feeUtxo) {
          return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
        }
        
        let yesTx = new TransactionBuilder({ provider })
          .addInput(yesTokenUtxo, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo, sigTemplate.unlockP2PKH())
          .addOutput({
            to: yesTokenAddr,
            amount: 1000n,
            token: {
              category: yesTokenUtxo.token!.category,
              amount: tokenAmount,
            },
          });
        
        const yesTokenChange = yesTokenUtxo.token!.amount - tokenAmount;
        if (yesTokenChange > 0n) {
          yesTx = yesTx.addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: {
              category: yesTokenUtxo.token!.category,
              amount: yesTokenChange,
            },
          });
        }
        
        const yesFee = 500n;
        const yesBchChange = yesTokenUtxo.satoshis + feeUtxo.satoshis - 1000n - (yesTokenChange > 0n ? 1000n : 0n) - yesFee;
        if (yesBchChange > 546n) {
          yesTx = yesTx.addOutput({ to: coordinator.address, amount: yesBchChange });
        }
        
        const yesResult = await yesTx.send();
        yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
      } else {
        // Fill the BuyOrder covenant using BuyOrder.fill()
        // 
        // BuyOrder.fill() expects:
        // - Input 0: BuyOrder covenant (MUSD locked)
        // - Input 1: Filler's outcome tokens (coordinator's YES tokens)
        // - Input 2+: BCH for fees (optional)
        //
        // For FULL fill:
        // - Output 0: Outcome tokens to maker (buyer)
        // - Output 1: MUSD to filler (coordinator)
        //
        // For PARTIAL fill:
        // - Output 0: Covenant continues with remaining MUSD
        // - Output 1: Outcome tokens to maker (buyer)
        // - Output 2: MUSD to filler (coordinator)
        
        const covenantMusd = covenantUtxo.token?.amount || 0n;

        // CRITICAL: Calculate MUSD the same way the contract does!
        // Contract formula: musdAmount = (fillAmount * pricePerShare) / 10,000,000
        // Where pricePerShare is in PRICE_SCALE format (100M = $1.00)
        const contractMusdAmount = (tokenAmount * pricePerToken) / 10000000n;
        const remainingMusd = covenantMusd - contractMusdAmount;
        const isPartialFill = remainingMusd > 0n;

        // Use contract's MUSD calculation for the fill
        const fillMusdAmount = contractMusdAmount;

        console.log(`[Coordinator]   Covenant MUSD: ${formatMusd(covenantMusd)}`);
        console.log(`[Coordinator]   Fill amount: ${tokenAmount} tokens`);
        console.log(`[Coordinator]   Price per share (PRICE_SCALE): ${pricePerToken}`);
        console.log(`[Coordinator]   MUSD to collect (contract formula): ${formatMusd(fillMusdAmount)}`);
        console.log(`[Coordinator]   Remaining MUSD: ${formatMusd(remainingMusd)}`);
        console.log(`[Coordinator]   Partial fill: ${isPartialFill}`);
        
        // Get BCH for fees
        const bchUtxos = await provider.getUtxos(coordinator.address);
        const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
        
        if (!feeUtxo) {
          return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
        }
        
        // Build fill transaction using new TransactionBuilder API
        let fillTx = new TransactionBuilder({ provider })
          .addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount))
          .addInput(yesTokenUtxo, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo, sigTemplate.unlockP2PKH());

        // Use MUSD category directly from covenant UTXO (same format as provider returns)
        const musdCategory = covenantUtxo.token!.category;

        // Build outputs based on full vs partial fill
        // IMPORTANT: Must use yesBuyerTokenAddr (derived from contract's makerTokenPkh)
        // NOT yesTokenAddr (from request), because the contract verifies the output
        // matches the P2PKH built from makerTokenPkh
        if (isPartialFill) {
          // Partial fill: covenant continues
          fillTx = fillTx
            // Output 0: Covenant continues with remaining MUSD
            .addOutput({
              to: buyOrderContract.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: remainingMusd,
              },
            })
            // Output 1: YES tokens to buyer (must use address from contract's makerTokenPkh)
            .addOutput({
              to: yesBuyerTokenAddr,
              amount: 1000n,
              token: {
                category: yesTokenUtxo.token!.category,
                amount: tokenAmount,
              },
            })
            // Output 2: MUSD to coordinator
            .addOutput({
              to: coordinator.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: fillMusdAmount,
              },
            });
        } else {
          // Full fill: covenant consumed
          fillTx = fillTx
            // Output 0: YES tokens to buyer (must use address from contract's makerTokenPkh)
            .addOutput({
              to: yesBuyerTokenAddr,
              amount: 1000n,
              token: {
                category: yesTokenUtxo.token!.category,
                amount: tokenAmount,
              },
            })
            // Output 1: MUSD to coordinator
            .addOutput({
              to: coordinator.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: fillMusdAmount,
              },
            });
        }

        // Handle YES token change if we have more than needed
        const yesTokenChange = yesTokenUtxo.token!.amount - tokenAmount;
        if (yesTokenChange > 0n) {
          fillTx = fillTx.addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: {
              category: yesTokenUtxo.token!.category,
              amount: yesTokenChange,
            },
          });
        }
        
        // Calculate BCH change manually (no automatic change in TransactionBuilder)
        const totalBchIn = covenantUtxo.satoshis + yesTokenUtxo.satoshis + feeUtxo.satoshis;
        const numOutputs = isPartialFill ? (yesTokenChange > 0n ? 4 : 3) : (yesTokenChange > 0n ? 3 : 2);
        const bchInOutputs = BigInt(numOutputs) * 1000n;
        const estimatedFee = 1500n;
        const bchChange = totalBchIn - bchInOutputs - estimatedFee;

        // Validate BCH is sufficient
        if (bchChange < 0n) {
          throw new Error(`Insufficient BCH in inputs for YES fill: need ${bchInOutputs + estimatedFee} sats, have ${totalBchIn} sats`);
        }
        if (bchChange > 546n) {
          fillTx = fillTx.addOutput({ to: coordinator.address, amount: bchChange });
        }
        
        const yesResult = await fillTx.send();
        yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
        musdCollected += fillMusdAmount;
        
        console.log(`[Coordinator] ✅ YES BuyOrder filled: ${yesTxid}`);
        console.log(`[Coordinator]   MUSD collected: ${formatMusd(fillMusdAmount)}`);
      }
    } else {
      // No covenant - direct token send (legacy/fallback mode)
      console.log(`[Coordinator] Sending YES tokens directly (no covenant)...`);
      
      const bchUtxos = await provider.getUtxos(coordinator.address);
      const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);
      
      if (!feeUtxo) {
        return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
      }
      
      let yesTx = new TransactionBuilder({ provider })
        .addInput(yesTokenUtxo, sigTemplate.unlockP2PKH())
        .addInput(feeUtxo, sigTemplate.unlockP2PKH())
        .addOutput({
          to: yesTokenAddr,
          amount: 1000n,
          token: {
            category: yesTokenUtxo.token!.category,
            amount: tokenAmount,
          },
        });
      
      const yesTokenChange = yesTokenUtxo.token!.amount - tokenAmount;
      if (yesTokenChange > 0n) {
        yesTx = yesTx.addOutput({
          to: coordinator.tokenAddress,
          amount: 1000n,
          token: {
            category: yesTokenUtxo.token!.category,
            amount: yesTokenChange,
          },
        });
      }
      
      const yesFee = 500n;
      const yesBchChange = yesTokenUtxo.satoshis + feeUtxo.satoshis - 1000n - (yesTokenChange > 0n ? 1000n : 0n) - yesFee;
      if (yesBchChange > 546n) {
        yesTx = yesTx.addOutput({ to: coordinator.address, amount: yesBchChange });
      }
      
      const yesResult = await yesTx.send();
      yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
    }
    
    console.log(`[Coordinator] ✅ YES tokens sent: ${yesTxid}`);
    
    // Wait for propagation
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // =========================================================================
    // Transaction 2: Distribute NO tokens
    // Same logic as YES tokens - fill covenant if provided, otherwise direct send
    // =========================================================================
    let noTxid: string;
    
    if (noCovenant && noCovenant.lockTxid && noCovenant.makerPkh && noCovenant.price) {
      console.log(`[Coordinator] Filling NO BuyOrder covenant...`);
      
      // Reconstruct the BuyOrder contract
      // NOTE: storedMarket.noCategory is already in little-endian (contract format)
      // Do NOT reverse it - it was stored as categoryHex which is LE bytes
      const noMakerPkhBytes = hexToBin(noCovenant.makerPkh);
      const noTokenCategoryBytes = hexToBin(storedMarket.noCategory!);
      const noPricePerToken = BigInt(noCovenant.price);
      const noMakerTokenPkhBytes = noMakerPkhBytes;
      const noMusdCategoryBytes = getMusdCategoryBytes();
      const noCoordinatorPkhBytes = coordinator.publicKeyHash;

      const buyOrderContract = new Contract(
        BuyOrderArtifact,
        [noMakerPkhBytes, noTokenCategoryBytes, noPricePerToken, noMakerTokenPkhBytes, noMusdCategoryBytes, noCoordinatorPkhBytes],
        { provider },
      );
      
      console.log(`[Coordinator]   Reconstructed BuyOrder at: ${buyOrderContract.address}`);

      // Derive the recipient address from makerTokenPkh (must match contract's expectation)
      const noBuyerTokenAddrResult = encodeCashAddress({
        prefix: 'bchtest',
        type: CashAddressType.p2pkhWithTokens,
        payload: noMakerTokenPkhBytes,
      });

      // encodeCashAddress returns either a string or an object with 'address' property
      let noBuyerTokenAddr: string;
      if (typeof noBuyerTokenAddrResult === 'string') {
        noBuyerTokenAddr = noBuyerTokenAddrResult;
      } else if (typeof noBuyerTokenAddrResult === 'object' && 'address' in noBuyerTokenAddrResult) {
        noBuyerTokenAddr = noBuyerTokenAddrResult.address;
      } else {
        console.error(`[Coordinator] ❌ Failed to encode NO buyer token address:`, noBuyerTokenAddrResult);
        return c.json({ error: 'Invalid NO buyer address encoding' }, 500);
      }

      console.log(`[Coordinator]   Buyer token address (from PKH): ${noBuyerTokenAddr}`);
      
      // Get the covenant UTXO
      // First try exact txid:vout match, then fall back to finding any MUSD UTXO at the address
      // (needed for partial fills where the covenant recreates at a new txid:vout)
      const covenantUtxos = await provider.getUtxos(buyOrderContract.address);
      let covenantUtxo = covenantUtxos.find(u => 
        u.txid === noCovenant.lockTxid && 
        u.vout === noCovenant.lockVout
      );
      
      // If not found by exact match, look for any MUSD UTXO with sufficient amount
      if (!covenantUtxo) {
        const requiredMusd = BigInt(noMusdAmount || '0');
        covenantUtxo = covenantUtxos.find(u => 
          u.token?.category === MUSD_CATEGORY_TXID && 
          u.token?.amount >= requiredMusd
        );
        if (covenantUtxo) {
          console.log(`[Coordinator]   Found covenant UTXO at different location: ${covenantUtxo.txid}:${covenantUtxo.vout}`);
        }
      }
      
      if (!covenantUtxo) {
        console.log(`[Coordinator] ⚠️ NO covenant UTXO not found at ${buyOrderContract.address}, falling back to direct send`);
        // Fall back to direct send
        const bchUtxos2 = await provider.getUtxos(coordinator.address);
        const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 2000n && !u.token);
        
        if (!feeUtxo2) {
          return c.json({
            success: true,
            partial: true,
            yesTxid,
            amount: tokenAmount.toString(),
            yesRecipient: yesTokenAddr,
            error: 'Could not send NO tokens - no fee UTXO available',
          });
        }
        
        // Refresh NO token UTXO (might have changed after YES tx)
        const coordinatorTokens2 = await provider.getUtxos(coordinator.tokenAddress);
        const noTokenUtxo2 = coordinatorTokens2.find(u =>
          u.token?.category === storedMarket.noCategoryTxid &&
          !u.token?.nft &&
          u.token?.amount >= tokenAmount
        );
        
        if (!noTokenUtxo2) {
          return c.json({
            success: true,
            partial: true,
            yesTxid,
            error: 'NO token UTXO not found after YES distribution',
          });
        }
        
        let noTx = new TransactionBuilder({ provider })
          .addInput(noTokenUtxo2, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo2, sigTemplate.unlockP2PKH())
          .addOutput({
            to: noTokenAddr,
            amount: 1000n,
            token: {
              category: noTokenUtxo2.token!.category,
              amount: tokenAmount,
            },
          });
        
        const noTokenChange = noTokenUtxo2.token!.amount - tokenAmount;
        if (noTokenChange > 0n) {
          noTx = noTx.addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: {
              category: noTokenUtxo2.token!.category,
              amount: noTokenChange,
            },
          });
        }
        
        const noFee = 500n;
        const noBchChange = noTokenUtxo2.satoshis + feeUtxo2.satoshis - 1000n - (noTokenChange > 0n ? 1000n : 0n) - noFee;
        if (noBchChange > 546n) {
          noTx = noTx.addOutput({ to: coordinator.address, amount: noBchChange });
        }
        
        const noResult = await noTx.send();
        noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
      } else {
        // Fill the NO BuyOrder covenant
        const covenantMusd = covenantUtxo.token?.amount || 0n;

        // CRITICAL: Calculate MUSD the same way the contract does!
        // Contract formula: musdAmount = (fillAmount * pricePerShare) / 10,000,000
        // Where pricePerShare is in PRICE_SCALE format (100M = $1.00)
        const contractMusdAmount = (tokenAmount * noPricePerToken) / 10000000n;
        const remainingMusd = covenantMusd - contractMusdAmount;
        const isPartialFill = remainingMusd > 0n;

        // Use contract's MUSD calculation for the fill
        const fillMusdAmount = contractMusdAmount;

        console.log(`[Coordinator]   Covenant MUSD: ${formatMusd(covenantMusd)}`);
        console.log(`[Coordinator]   Fill amount: ${tokenAmount} tokens`);
        console.log(`[Coordinator]   Price per share (PRICE_SCALE): ${noPricePerToken}`);
        console.log(`[Coordinator]   MUSD to collect (contract formula): ${formatMusd(fillMusdAmount)}`);
        console.log(`[Coordinator]   Remaining MUSD: ${formatMusd(remainingMusd)}`);
        console.log(`[Coordinator]   Partial fill: ${isPartialFill}`);
        
        // Refresh NO token UTXO (might have changed after YES tx)
        const coordinatorTokens2 = await provider.getUtxos(coordinator.tokenAddress);
        const noTokenUtxo2 = coordinatorTokens2.find(u =>
          u.token?.category === storedMarket.noCategoryTxid &&
          !u.token?.nft &&
          u.token?.amount >= tokenAmount
        );
        
        if (!noTokenUtxo2) {
          return c.json({
            success: true,
            partial: true,
            yesTxid,
            musdCollected: musdCollected.toString(),
            error: 'NO token UTXO not found after YES distribution',
          });
        }
        
        // Get BCH for fees
        const bchUtxos2 = await provider.getUtxos(coordinator.address);
        const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 3000n && !u.token);
        
        if (!feeUtxo2) {
          return c.json({
            success: true,
            partial: true,
            yesTxid,
            musdCollected: musdCollected.toString(),
            error: 'Could not send NO tokens - no fee UTXO available',
          });
        }
        
        // Build fill transaction using new TransactionBuilder API
        let fillTx2 = new TransactionBuilder({ provider })
          .addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount))
          .addInput(noTokenUtxo2, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo2, sigTemplate.unlockP2PKH());

        // Use MUSD category directly from covenant UTXO (same format as provider returns)
        const musdCategory2 = covenantUtxo.token!.category;

        // Build outputs based on full vs partial fill
        // IMPORTANT: Must use noBuyerTokenAddr (derived from contract's makerTokenPkh)
        if (isPartialFill) {
          fillTx2 = fillTx2
            // Output 0: Covenant continues with remaining MUSD
            .addOutput({
              to: buyOrderContract.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: remainingMusd,
              },
            })
            // Output 1: NO tokens to buyer (must use address from contract's makerTokenPkh)
            .addOutput({
              to: noBuyerTokenAddr,
              amount: 1000n,
              token: {
                category: noTokenUtxo2.token!.category,
                amount: tokenAmount,
              },
            })
            // Output 2: MUSD to coordinator
            .addOutput({
              to: coordinator.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: fillMusdAmount,
              },
            });
        } else {
          fillTx2 = fillTx2
            // Output 0: NO tokens to buyer (must use address from contract's makerTokenPkh)
            .addOutput({
              to: noBuyerTokenAddr,
              amount: 1000n,
              token: {
                category: noTokenUtxo2.token!.category,
                amount: tokenAmount,
              },
            })
            // Output 1: MUSD to coordinator
            .addOutput({
              to: coordinator.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: fillMusdAmount,
              },
            });
        }

        // Handle NO token change
        const noTokenChange = noTokenUtxo2.token!.amount - tokenAmount;
        if (noTokenChange > 0n) {
          fillTx2 = fillTx2.addOutput({
            to: coordinator.tokenAddress,
            amount: 1000n,
            token: {
              category: noTokenUtxo2.token!.category,
              amount: noTokenChange,
            },
          });
        }
        
        // Calculate BCH change manually
        const totalBchIn = covenantUtxo.satoshis + noTokenUtxo2.satoshis + feeUtxo2.satoshis;
        const numOutputs = isPartialFill ? (noTokenChange > 0n ? 4 : 3) : (noTokenChange > 0n ? 3 : 2);
        const bchInOutputs = BigInt(numOutputs) * 1000n;
        const estimatedFee = 1500n;
        const bchChange = totalBchIn - bchInOutputs - estimatedFee;

        // Validate BCH is sufficient
        if (bchChange < 0n) {
          throw new Error(`Insufficient BCH in inputs for NO fill: need ${bchInOutputs + estimatedFee} sats, have ${totalBchIn} sats`);
        }
        if (bchChange > 546n) {
          fillTx2 = fillTx2.addOutput({ to: coordinator.address, amount: bchChange });
        }
        
        const noResult = await fillTx2.send();
        noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
        musdCollected += fillMusdAmount;
        
        console.log(`[Coordinator] ✅ NO BuyOrder filled: ${noTxid}`);
        console.log(`[Coordinator]   MUSD collected: ${formatMusd(fillMusdAmount)}`);
      }
    } else {
      // No covenant - direct token send (legacy/fallback mode)
      console.log(`[Coordinator] Sending NO tokens directly (no covenant)...`);
      
      const bchUtxos2 = await provider.getUtxos(coordinator.address);
      const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 2000n && !u.token);
      
      if (!feeUtxo2) {
        return c.json({
          success: true,
          partial: true,
          yesTxid,
          amount: tokenAmount.toString(),
          yesRecipient: yesTokenAddr,
          error: 'Could not send NO tokens - no fee UTXO available',
        });
      }
      
      // Refresh NO token UTXO
      const coordinatorTokens2 = await provider.getUtxos(coordinator.tokenAddress);
      const noTokenUtxo2 = coordinatorTokens2.find(u =>
        u.token?.category === storedMarket.noCategoryTxid &&
        !u.token?.nft &&
        u.token?.amount >= tokenAmount
      );
      
      if (!noTokenUtxo2) {
        return c.json({
          success: true,
          partial: true,
          yesTxid,
          error: 'NO token UTXO not found after YES distribution',
        });
      }
      
      let noTx = new TransactionBuilder({ provider })
        .addInput(noTokenUtxo2, sigTemplate.unlockP2PKH())
        .addInput(feeUtxo2, sigTemplate.unlockP2PKH())
        .addOutput({
          to: noTokenAddr,
          amount: 1000n,
          token: {
            category: noTokenUtxo2.token!.category,
            amount: tokenAmount,
          },
        });
      
      const noTokenChange = noTokenUtxo2.token!.amount - tokenAmount;
      if (noTokenChange > 0n) {
        noTx = noTx.addOutput({
          to: coordinator.tokenAddress,
          amount: 1000n,
          token: {
            category: noTokenUtxo2.token!.category,
            amount: noTokenChange,
          },
        });
      }
      
      const noFee = 500n;
      const noBchChange = noTokenUtxo2.satoshis + feeUtxo2.satoshis - 1000n - (noTokenChange > 0n ? 1000n : 0n) - noFee;
      if (noBchChange > 546n) {
        noTx = noTx.addOutput({ to: coordinator.address, amount: noBchChange });
      }
      
      const noResult = await noTx.send();
      noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
    }
    
    console.log(`[Coordinator] ✅ NO tokens sent: ${noTxid}`);
    
    // Update circulating supply
    storedMarket.yesCirculating = (yesCirculating + tokenAmount).toString();
    storedMarket.noCirculating = (noCirculating + tokenAmount).toString();
    
    // Update MUSD collateral (actual collected amount)
    if (musdCollected > 0n) {
      const currentMusd = BigInt(storedMarket.musdCollateral || '0');
      storedMarket.musdCollateral = (currentMusd + musdCollected).toString();
      console.log(`[Coordinator] 💰 Total MUSD collected: ${formatMusd(musdCollected)}`);
    } else if (yesMusdAmount || noMusdAmount) {
      // Legacy tracking (no covenants, just record expected amounts)
      const currentMusd = BigInt(storedMarket.musdCollateral || '0');
      const expectedMusd = BigInt(yesMusdAmount || '0') + BigInt(noMusdAmount || '0');
      storedMarket.musdCollateral = (currentMusd + expectedMusd).toString();
    }
    
    marketRegistry.set(id, storedMarket);
    
    console.log(`[Coordinator] ✅ Distribution complete!`);
    console.log(`[Coordinator]   YES TX: ${yesTxid}`);
    console.log(`[Coordinator]   NO TX: ${noTxid}`);
    console.log(`[Coordinator]   Circulating: YES=${storedMarket.yesCirculating}, NO=${storedMarket.noCirculating}`);
    console.log(`[Coordinator]   MUSD collateral: ${formatMusd(BigInt(storedMarket.musdCollateral || '0'))}`);

    // Record trades in MongoDB for volume tracking
    const tokenAmountNum = Number(tokenAmount) / 100000; // TOKEN_SCALE = 100000
    try {
      // YES trade - recipient is the buyer who receives YES tokens
      const yesMusd = BigInt(yesMusdAmount || '0');
      const yesPrice = yesMusd > 0n ? Number(yesMusd) / 1000000 / tokenAmountNum : 0; // MUSD / tokens
      await recordTrade(id, 'yes', yesPrice, tokenAmountNum, yesRecipient, yesRecipient, 'coordinator', yesTxid);
      console.log(`[Coordinator] 📊 Recorded YES trade: ${tokenAmountNum} @ $${yesPrice.toFixed(2)}`);

      // NO trade - recipient is the buyer who receives NO tokens
      const noMusd = BigInt(noMusdAmount || '0');
      const noPrice = noMusd > 0n ? Number(noMusd) / 1000000 / tokenAmountNum : 0; // MUSD / tokens
      await recordTrade(id, 'no', noPrice, tokenAmountNum, noRecipient, noRecipient, 'coordinator', noTxid);
      console.log(`[Coordinator] 📊 Recorded NO trade: ${tokenAmountNum} @ $${noPrice.toFixed(2)}`);
    } catch (tradeErr) {
      console.error('[Coordinator] Failed to record trades:', tradeErr);
      // Don't fail the distribution if trade recording fails
    }

    return c.json({
      success: true,
      yesTxid,
      noTxid,
      amount: tokenAmount.toString(),
      yesRecipient: yesTokenAddr,
      noRecipient: noTokenAddr,
      yesCirculating: storedMarket.yesCirculating,
      noCirculating: storedMarket.noCirculating,
      musdCollected: musdCollected.toString(),
      explorerUrl: `https://chipnet.imaginary.cash/tx/${yesTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Distribution failed:', error);
    return c.json({ 
      error: 'Distribution failed',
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

    // Use stored contract address - derive token address properly using libauth
    const storedContractAddress = storedMarket.contractAddress!;
    let storedTokenAddress = storedMarket.tokenAddress;

    // If token address not stored, derive it from contract address
    if (!storedTokenAddress) {
      // Decode the P2SH32 address to get the payload
      const decoded = decodeCashAddress(storedContractAddress);
      if (typeof decoded === 'string') {
        return c.json({ error: `Invalid contract address: ${decoded}` }, 500);
      }
      // Re-encode as P2SH with tokens - the hash size (32) is determined by payload length
      const encoded = encodeCashAddress({
        prefix: 'bchtest',
        type: CashAddressType.p2shWithTokens,
        payload: decoded.payload,
      });
      if (typeof encoded === 'string') {
        return c.json({ error: `Failed to encode token address: ${encoded}` }, 500);
      }
      storedTokenAddress = encoded.address;
    }

    console.log(`[Coordinator] Stored contract address: ${storedContractAddress}`);
    console.log(`[Coordinator] Token address: ${storedTokenAddress}`);

    // Query UTXOs at the stored token address (bypass contract reconstruction)
    const contractUtxos = await provider.getUtxos(storedTokenAddress);
    console.log(`[Coordinator] UTXOs at contract: ${contractUtxos.length}`);

    // Find the state NFT (mutable capability)
    const stateNftUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!stateNftUtxo) {
      console.log(`[Coordinator] No mutable NFT found. Available UTXOs:`);
      for (const utxo of contractUtxos) {
        console.log(`  - ${utxo.txid}:${utxo.vout} | ${utxo.satoshis} sats | category: ${utxo.token?.category || 'none'} | nft: ${utxo.token?.nft?.capability || 'none'}`);
      }
      return c.json({
        error: 'Contract state NFT not found',
        message: 'The market may have already been resolved or the state NFT is missing',
        contractAddress: storedTokenAddress,
        utxosFound: contractUtxos.length,
      }, 500);
    }

    console.log(`[Coordinator] Found state NFT: ${stateNftUtxo.txid}:${stateNftUtxo.vout}`);
    console.log(`  Satoshis: ${stateNftUtxo.satoshis}`);
    console.log(`  Category: ${stateNftUtxo.token?.category}`);
    console.log(`  Commitment: ${stateNftUtxo.token?.nft?.commitment || 'none'}`);

    // Ensure satoshis is BigInt for TransactionBuilder compatibility
    const normalizedUtxo = {
      ...stateNftUtxo,
      satoshis: BigInt(stateNftUtxo.satoshis),
    };

    // Get current block height
    const currentBlock = await provider.getBlockHeight();
    console.log(`Current block: ${currentBlock}`);
    console.log(`Min resolution block: ${storedMarket.minResolutionBlock}`);

    // Use current block for resolution
    const resolutionBlock = Math.max(currentBlock, storedMarket.minResolutionBlock);

    // Build resolution message and signature
    const { message, signature } = signResolution(
      oracle.privateKey,
      resolutionBlock,
      outcome as 0 | 1,
    );

    // Create new state commitment: resolved=0x01, outcome, blockHeight
    const newState = new Uint8Array(6);
    newState[0] = 0x01; // resolved
    newState[1] = outcome as number;
    new DataView(newState.buffer).setUint32(2, resolutionBlock, true);

    // Reconstruct contract for unlock function
    // IMPORTANT: Use stored oracle public key, not current environment's oracle
    const yesCategoryBytes = hexToBin(storedMarket.yesCategory);
    const noCategoryBytes = hexToBin(storedMarket.noCategory);
    const musdCategoryBytes = getMusdCategoryBytes();
    const storedOraclePk = hexToBin(storedMarket.oraclePk);

    // Debug: compare parameters
    const currentOraclePkHex = Buffer.from(oracle.publicKey).toString('hex');
    console.log(`[Coordinator] Stored oracle PK: ${storedMarket.oraclePk}`);
    console.log(`[Coordinator] Current oracle PK: ${currentOraclePkHex}`);
    console.log(`[Coordinator] Oracle PKs match: ${storedMarket.oraclePk === currentOraclePkHex}`);
    console.log(`[Coordinator] YES category: ${storedMarket.yesCategory}`);
    console.log(`[Coordinator] NO category: ${storedMarket.noCategory}`);
    console.log(`[Coordinator] MUSD category: ${binToHex(musdCategoryBytes)}`);
    console.log(`[Coordinator] Min resolution block: ${storedMarket.minResolutionBlock}`);

    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, storedOraclePk, BigInt(storedMarket.minResolutionBlock), musdCategoryBytes],
      { provider },
    );

    // Calculate output amount (use already normalized satoshis)
    const FEE = 1000n;
    const DUST = 1000n;
    const outputAmount = normalizedUtxo.satoshis > (FEE + DUST)
      ? normalizedUtxo.satoshis - FEE
      : DUST;

    // Use the reconstructed contract's tokenAddress for the output
    // This ensures the locking bytecode matches exactly
    console.log(`[Coordinator] Stored token address: ${storedTokenAddress}`);
    console.log(`[Coordinator] Contract token address: ${contract.tokenAddress}`);
    console.log(`[Coordinator] Addresses match: ${storedTokenAddress === contract.tokenAddress}`);
    console.log(`[Coordinator] Output amount: ${outputAmount}`);

    // Build resolution transaction using contract.tokenAddress
    // which guarantees the same locking bytecode as the contract
    const tx = new TransactionBuilder({ provider })
      .addInput(normalizedUtxo, contract.unlock.resolve(signature, message))
      .addOutput({
        to: contract.tokenAddress,
        amount: outputAmount,
        token: {
          category: normalizedUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: binToHex(newState),
          },
        },
      })
      .setLocktime(resolutionBlock);

    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;

    console.log(`[Coordinator] Resolution TX: ${txid}`);

    // Update stored market
    storedMarket.outcome = outcome === 1 ? 'yes' : 'no';
    storedMarket.status = 'resolved';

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
    
    // Reconstruct the contract instance using stored oracle public key
    const yesCategoryBytes = hexToBin(storedMarket.yesCategory!);
    const noCategoryBytes = hexToBin(storedMarket.noCategory!);
    const musdCategoryBytes = getMusdCategoryBytes();
    const storedOraclePk = hexToBin(storedMarket.oraclePk);

    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, storedOraclePk, BigInt(storedMarket.minResolutionBlock), musdCategoryBytes],
      { provider },
    );

    // Create ActiveMarket object
    const activeMarket: ActiveMarket = {
      id: storedMarket.id,
      question: storedMarket.question,
      oraclePk: storedOraclePk,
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
    // For demo, we look for the token in alice AND bob's wallets
    // since those are the only wallets coordinator can sign for
    const winningOutcome = storedMarket.outcome;
    const winningCategory = winningOutcome === 'yes'
      ? storedMarket.yesCategoryTxid
      : storedMarket.noCategoryTxid;

    // Look for the token in alice's wallet
    const aliceTokens = await provider.getUtxos(alice.tokenAddress);
    let tokenUtxo = aliceTokens.find(u =>
      u.txid === tokenUtxoTxid &&
      u.vout === tokenUtxoVout &&
      u.token?.category === winningCategory
    );
    let tokenOwnerWallet = alice;

    // If not in alice's wallet, check bob's wallet
    if (!tokenUtxo) {
      const bobTokens = await provider.getUtxos(bob.tokenAddress);
      tokenUtxo = bobTokens.find(u =>
        u.txid === tokenUtxoTxid &&
        u.vout === tokenUtxoVout &&
        u.token?.category === winningCategory
      );
      tokenOwnerWallet = bob;
    }

    // If still not found, check if user's address matches alice or bob
    if (!tokenUtxo) {
      const userTokenAddr = toTokenAddress(userAddress);
      if (userTokenAddr === alice.tokenAddress || userTokenAddr === bob.tokenAddress) {
        // User IS alice or bob, but token UTXO not found
        return c.json({
          error: 'Token UTXO not found',
          message: 'Could not find the specified token UTXO in your wallet',
          expectedCategory: winningCategory,
        }, 400);
      }

      // User is not alice/bob - can't sign for them in demo mode
      return c.json({
        error: 'Demo mode limitation',
        message: 'In demo mode, only tokens in alice/bob demo wallets can be redeemed. Your tokens are in a different wallet.',
        hint: 'Import alice or bob seed phrase to use demo redemption',
        aliceAddress: alice.tokenAddress,
        bobAddress: bob.tokenAddress,
        yourAddress: userTokenAddr,
      }, 400);
    }

    console.log(`[Coordinator] Token found in ${tokenOwnerWallet === alice ? 'alice' : 'bob'}'s wallet`);

    // Call the SDK to redeem tokens
    // MUSD must go to the same address that owns the tokens (contract requirement)
    const result = await factory.redeemTokens(
      activeMarket,
      tokenUtxo,
      BigInt(amount),
      tokenOwnerWallet,
      tokenOwnerWallet.tokenAddress,  // MUSD must go to token owner (contract requirement)
    );
    
    console.log(`[Coordinator] Redemption successful!`);
    console.log(`TX: ${result.txid}`);
    console.log(`MUSD received: ${result.musdReceived} base units`);
    
    return c.json({
      success: true,
      marketId: id,
      txid: result.txid,
      musdReceived: result.musdReceived.toString(),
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
 * Prepare redemption transaction for user signing via WalletConnect
 *
 * This endpoint builds a transaction that the user signs in their wallet (Cashonize).
 * The coordinator signs its inputs (MUSD + BCH), user signs their token input.
 *
 * Body: {
 *   userAddress: string,      // User's token address (where tokens are held)
 *   tokenUtxoTxid: string,    // TXID of the user's token UTXO
 *   tokenUtxoVout: number,    // Vout of the user's token UTXO
 *   amount: string            // Amount of tokens to redeem
 * }
 *
 * Returns: WcTransactionObject for signTransaction via WalletConnect
 */
app.post('/markets/:id/prepare-redemption', async (c) => {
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

    console.log(`\n[Coordinator] Preparing redemption TX for market ${id}...`);
    console.log(`User: ${userAddress}`);
    console.log(`Token UTXO: ${tokenUtxoTxid}:${tokenUtxoVout}`);
    console.log(`Amount: ${amount}`);

    // Reconstruct the contract instance
    const yesCategoryBytes = hexToBin(storedMarket.yesCategory!);
    const noCategoryBytes = hexToBin(storedMarket.noCategory!);
    const musdCategoryBytes = getMusdCategoryBytes();
    const storedOraclePk = hexToBin(storedMarket.oraclePk);

    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, storedOraclePk, BigInt(storedMarket.minResolutionBlock), musdCategoryBytes],
      { provider },
    );

    // Get contract UTXO with state NFT
    const contractUtxos = await contract.getUtxos();
    const contractUtxo = contractUtxos.find(u => u.token?.nft);
    if (!contractUtxo) {
      return c.json({ error: 'Contract state NFT not found' }, 500);
    }

    // Verify market is resolved
    const commitment = contractUtxo.token?.nft?.commitment;
    const commitmentBytes = typeof commitment === 'string'
      ? hexToBin(commitment)
      : commitment;
    if (!commitmentBytes || commitmentBytes[0] !== 0x01) {
      return c.json({ error: 'Market not yet resolved on-chain' }, 400);
    }

    // Determine winning token category
    const winningOutcome = storedMarket.outcome;
    const winningCategory = winningOutcome === 'yes'
      ? storedMarket.yesCategoryTxid
      : storedMarket.noCategoryTxid;

    // Get user's token UTXO
    const userTokenAddr = toTokenAddress(userAddress);
    const userTokens = await provider.getUtxos(userTokenAddr);
    const tokenUtxo = userTokens.find(u =>
      u.txid === tokenUtxoTxid &&
      u.vout === tokenUtxoVout &&
      u.token?.category === winningCategory
    );

    if (!tokenUtxo) {
      return c.json({
        error: 'Token UTXO not found',
        message: 'Could not find the specified token UTXO in your wallet',
        expectedCategory: winningCategory,
      }, 400);
    }

    const redeemAmount = BigInt(amount);  // Raw token units being redeemed

    // Calculate MUSD payout: 1 share = $1 MUSD
    // TOKEN_SCALE = 100,000 (1 share = 100,000 raw token units)
    // MUSD has 6 decimals (1 MUSD = 1,000,000 raw units)
    // So: musdPayout = redeemAmount * 10 (or equivalently: redeemAmount * MUSD_SCALE / TOKEN_SCALE)
    const musdPayoutAmount = redeemAmount * 10n;

    // Get coordinator's MUSD for payout
    const coordinatorTokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    const musdUtxo = coordinatorTokenUtxos.find(u =>
      u.token?.category === MUSD_CATEGORY_TXID &&
      BigInt(u.token?.amount || 0) >= musdPayoutAmount
    );

    if (!musdUtxo) {
      return c.json({
        error: 'Insufficient MUSD',
        message: `Coordinator needs at least ${formatMusd(musdPayoutAmount)} MUSD for payout`,
      }, 500);
    }

    // Get coordinator BCH for fees
    const coordinatorBchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = coordinatorBchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }

    console.log(`[Coordinator] Building transaction...`);
    console.log(`  Contract UTXO: ${contractUtxo.txid}:${contractUtxo.vout}`);
    console.log(`  Token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout}`);
    console.log(`  MUSD UTXO: ${musdUtxo.txid}:${musdUtxo.vout}`);
    console.log(`  Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout}`);

    // Build transaction with placeholder for user's signature
    const coordinatorSig = new SignatureTemplate(coordinator.privateKey);
    const userPlaceholder = placeholderP2PKHUnlocker(userTokenAddr);

    const tokenAmount = BigInt(tokenUtxo.token?.amount || 0);
    const musdUtxoAmount = BigInt(musdUtxo.token?.amount || 0);
    const hasTokenChange = tokenAmount > redeemAmount;
    const hasMusdChange = musdUtxoAmount > musdPayoutAmount;

    const tx = new TransactionBuilder({
      provider,
      allowImplicitFungibleTokenBurn: true,
    })
      // Input 0: Contract UTXO (state NFT) - covenant unlock
      .addInput(contractUtxo, contract.unlock.redeem(redeemAmount))
      // Input 1: User's tokens - PLACEHOLDER (user signs this in wallet)
      .addInput(tokenUtxo, userPlaceholder)
      // Input 2: Coordinator's MUSD (escrow) - coordinator signs
      .addInput(musdUtxo, coordinatorSig.unlockP2PKH())
      // Input 3: Coordinator BCH for fees - coordinator signs
      .addInput(feeUtxo, coordinatorSig.unlockP2PKH())

      // Output 0: Contract continues (state NFT)
      .addOutput({
        to: contract.tokenAddress,
        amount: 1000n,
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: contractUtxo.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: MUSD to user (must match input 1's lockingBytecode per contract)
      .addOutput({
        to: userTokenAddr,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdPayoutAmount,
        },
      });

    // Handle token change (if partial redemption)
    if (hasTokenChange) {
      tx.addOutput({
        to: userTokenAddr,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenAmount - redeemAmount,
        },
      });
    }

    // Handle MUSD change back to coordinator
    if (hasMusdChange) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdUtxoAmount - musdPayoutAmount,
        },
      });
    }

    // Calculate BCH change
    const totalInputBch = feeUtxo.satoshis + contractUtxo.satoshis + tokenUtxo.satoshis + musdUtxo.satoshis;
    let totalOutputBch = 1000n + 800n;
    if (hasTokenChange) totalOutputBch += 1000n;
    if (hasMusdChange) totalOutputBch += 1000n;
    const fee = 3000n;
    const bchChange = totalInputBch - totalOutputBch - fee;

    if (bchChange > 546n) {
      tx.addOutput({ to: coordinator.address, amount: bchChange });
    }

    // Generate WalletConnect transaction object
    const wcTransactionObj = tx.generateWcTransactionObject({
      broadcast: true,
      userPrompt: `Redeem ${formatMusd(redeemAmount)} MUSD from prediction market`,
    });

    console.log(`[Coordinator] Transaction prepared for user signing`);

    // Return the transaction object (use stringify for BigInt serialization)
    return c.json({
      success: true,
      marketId: id,
      wcTransactionObject: JSON.parse(stringify(wcTransactionObj)),
      musdAmount: musdPayoutAmount.toString(),
      userAddress: userTokenAddr,
    });

  } catch (error: any) {
    console.error('[Coordinator] Prepare redemption failed:', error);
    return c.json({
      error: 'Failed to prepare redemption transaction',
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

// =============================================================================
// MULTI-OUTCOME EVENT ENDPOINTS
// =============================================================================

/**
 * Stored event (in-memory registry)
 * Supports both pending and active events
 */
interface StoredEvent {
  id: string;
  name: string;
  description: string;
  outcomes: string[];
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  createdAt: string;
  
  // Active event fields (set after activation)
  contractAddress?: string;
  tokenAddress?: string;
  marketIds?: string[];
  outcomeCategories?: Array<{
    index: number;
    name: string;
    categoryTxid: string;
    categoryHex: string;
  }>;
  activatedAt?: string;
  genesisTxid?: string;
  totalCollateral?: string;
  
  // Resolution fields
  winningOutcome?: number;
  resolvedAt?: string;
  resolutionTxid?: string;
}

// In-memory event registry
const eventRegistry = new Map<string, StoredEvent>();

// =============================================================================
// LINKED BINARY MARKETS (Multi-Outcome via Multiple Binary Markets)
// =============================================================================

/**
 * Linked Binary Markets
 * 
 * Instead of a complex multi-outcome contract, we use multiple linked binary markets.
 * Each outcome becomes its own "Does X win?" YES/NO market.
 * 
 * Benefits:
 * - Reuses proven ConditionalTokensMVP contract
 * - Each market has independent 1:1 collateral (guaranteed redemption)
 * - Arbitrage opportunities keep prices balanced (sum → 1.0)
 * - Simpler implementation, less validation needed
 * 
 * Resolution:
 * - Oracle declares ONE winner
 * - Winner's market: YES wins (NO holders lose)
 * - All other markets: NO wins (YES holders lose)
 */
interface LinkedMarkets {
  id: string;
  name: string;
  description: string;
  outcomes: string[];           // ["Candidate A", "Candidate B", "Candidate C", ...]
  marketIds: string[];          // IDs of the linked binary markets (same order as outcomes)
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  createdAt: string;
  
  // Resolution fields
  winningOutcomeIndex?: number; // Index of the winning outcome (0-based)
  resolvedAt?: string;
}

// In-memory linked markets registry
const linkedMarketsRegistry = new Map<string, LinkedMarkets>();

/**
 * Create a new multi-outcome event
 * 
 * POST /events
 * Body: { name, description, outcomes[], minResolutionBlock }
 */
app.post('/events', async (c) => {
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
    // Max 256 outcomes because winningOutcome is stored as 1 byte in contract state and oracle message
    // This supports large events like FIFA World Cup (48 teams), horse races, elections, etc.
    if (outcomes.length > 256) {
      return c.json({ error: 'Maximum 256 outcomes allowed (1 byte limit in contract)' }, 400);
    }
    if (minResolutionBlock === undefined || minResolutionBlock === null || typeof minResolutionBlock !== 'number') {
      return c.json({ error: 'minResolutionBlock is required' }, 400);
    }
    
    console.log(`\n[Coordinator] Creating multi-outcome event: ${name}`);
    console.log(`  Outcomes: ${outcomes.join(', ')}`);
    
    // Generate unique event ID
    const id = `event_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    
    // Get oracle public key
    const oraclePkHex = Buffer.from(oracle.publicKey).toString('hex');
    
    // Create event in database
    const { event: dbEvent, markets: dbMarkets } = await dbCreateEvent({
      id,
      name,
      description: description || '',
      outcomes,
      oraclePk: oraclePkHex,
      minResolutionBlock,
    });
    
    // Store in registry
    const storedEvent: StoredEvent = {
      id,
      name,
      description: description || '',
      outcomes,
      oraclePk: oraclePkHex,
      minResolutionBlock,
      status: 'pending',
      createdAt: new Date().toISOString(),
      marketIds: dbMarkets.map(m => m.id),
    };
    
    eventRegistry.set(id, storedEvent);
    
    console.log(`[Coordinator] Event created: ${id}`);
    
    return c.json({
      success: true,
      event: storedEvent,
      markets: dbMarkets.map(m => ({
        id: m.id,
        question: m.question,
        outcomeIndex: m.outcome_index,
        outcomeName: m.outcome_name,
      })),
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Event creation failed:', error);
    return c.json({ error: error.message }, 500);
  }
});

/**
 * List all events
 * 
 * GET /events
 * Query: ?status=pending|active|resolved
 */
app.get('/events', async (c) => {
  const status = c.req.query('status');
  
  let events = Array.from(eventRegistry.values());
  
  if (status) {
    events = events.filter(e => e.status === status);
  }
  
  return c.json({
    total: events.length,
    events: events.map(e => ({
      id: e.id,
      name: e.name,
      description: e.description,
      outcomes: e.outcomes,
      status: e.status,
      createdAt: e.createdAt,
      activatedAt: e.activatedAt,
      winningOutcome: e.winningOutcome,
      contractAddress: e.contractAddress,
    })),
  });
});

/**
 * Get event details
 * 
 * GET /events/:id
 */
app.get('/events/:id', async (c) => {
  const id = c.req.param('id');
  const event = eventRegistry.get(id);
  
  if (!event) {
    return c.json({ error: 'Event not found' }, 404);
  }
  
  // Get probabilities if event is active
  let probabilities = null;
  if (event.status === 'active') {
    const probResult = await getEventProbabilities(id);
    if (probResult) {
      probabilities = probResult;
    }
  }
  
  return c.json({
    event,
    probabilities,
  });
});

/**
 * Activate a pending event
 * 
 * POST /events/:id/activate
 * Body: { orders: [{ outcomeIndex, amount, musdAmount, walletAddress, tokenAddress }] }
 */
app.post('/events/:id/activate', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { orders } = body;
    
    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }
    
    if (event.status !== 'pending') {
      return c.json({ error: 'Event already activated' }, 400);
    }
    
    if (!orders || !Array.isArray(orders) || orders.length === 0) {
      return c.json({ 
        error: 'orders array is required',
        example: [{ outcomeIndex: 0, amount: '100000', musdAmount: '500000' }],
        musdCategory: MUSD_CATEGORY_TXID,
      }, 400);
    }
    
    console.log(`\n[Coordinator] Activating event: ${event.name}`);
    console.log(`  Orders for ${orders.length} outcomes`);
    console.log(`  MUSD Category: ${MUSD_CATEGORY_TXID}`);
    
    // Convert eventId to bytes32
    const eventIdBytes = new TextEncoder().encode(id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));
    
    // Create contract instance with MUSD category
    const musdCategoryBytes = getMusdCategoryBytes();
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );
    
    console.log(`  Contract address: ${contract.address}`);
    
    // Create pre-genesis UTXOs for each outcome
    const preGenesisTxids: string[] = [];
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    
    for (let i = 0; i < event.outcomes.length; i++) {
      console.log(`  Creating pre-genesis for outcome ${i}: "${event.outcomes[i]}"`);
      
      // Get funding UTXO
      const utxos = await provider.getUtxos(coordinator.address);
      const fundingUtxo = utxos.find(u => !u.token && u.satoshis >= 2000n);
      
      if (!fundingUtxo) {
        return c.json({ error: 'Coordinator needs BCH for pre-genesis' }, 500);
      }
      
      const preGenesisTx = new TransactionBuilder({ provider })
        .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
        .addOutput({ to: coordinator.address, amount: 1000n });
      
      const change = fundingUtxo.satoshis - 1500n;
      if (change > 546n) {
        preGenesisTx.addOutput({ to: coordinator.address, amount: change });
      }
      
      const result = await preGenesisTx.send();
      const txid = typeof result === 'string' ? result : result.txid;
      preGenesisTxids.push(txid);
      
      console.log(`    Pre-genesis TX: ${txid.slice(0, 16)}...`);
      
      // Wait between pre-genesis transactions
      await new Promise(r => setTimeout(r, 2000));
    }
    
    // Wait for propagation
    console.log('  Waiting for pre-genesis propagation...');
    await new Promise(r => setTimeout(r, 5000));
    
    // Build genesis transaction
    console.log('  Building genesis transaction...');
    
    // Calculate MUSD collateral totals (note: musdAmount or fallback to bchAmount for compatibility)
    let totalMusdCollateral = 0n;
    for (const order of orders) {
      totalMusdCollateral += BigInt(order.musdAmount ?? order.bchAmount ?? 0);
    }
    console.log(`  Total MUSD collateral: ${formatMusd(totalMusdCollateral)}`);
    
    // Get coordinator UTXOs
    let allUtxos = await provider.getUtxos(coordinator.address);
    let allTokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    
    // Find pre-genesis UTXOs
    const preGenesisUtxos: any[] = [];
    for (const txid of preGenesisTxids) {
      const utxo = allUtxos.find(u => u.txid === txid && u.vout === 0);
      if (!utxo) {
        return c.json({ error: `Pre-genesis UTXO not found: ${txid}` }, 500);
      }
      preGenesisUtxos.push(utxo);
    }
    
    // Get BCH funding for dust outputs (still need BCH for dust)
    // Note: Only exclude vout 0 of pre-genesis txids (the actual pre-genesis UTXOs)
    // Change outputs (vout 1) from pre-genesis transactions can be used for funding
    const bchUtxos = allUtxos.filter(u => 
      !u.token && 
      !(preGenesisTxids.includes(u.txid) && u.vout === 0)
    );
    
    const bchNeeded = 50000n; // For dust outputs and fees
    let fundingTotal = 0n;
    const fundingUtxos: any[] = [];
    for (const utxo of bchUtxos) {
      if (fundingTotal >= bchNeeded) break;
      fundingUtxos.push(utxo);
      fundingTotal += utxo.satoshis;
    }
    
    if (fundingTotal < bchNeeded) {
      return c.json({ 
        error: 'Insufficient BCH funding for dust outputs',
        required: bchNeeded.toString(),
        available: fundingTotal.toString(),
      }, 500);
    }
    
    // Get coordinator's MUSD for collateral
    const musdUtxos = allTokenUtxos.filter(u => 
      u.token?.category === MUSD_CATEGORY_TXID
    );
    let musdTotal = musdUtxos.reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    
    if (musdTotal < totalMusdCollateral) {
      return c.json({
        error: 'Insufficient MUSD balance',
        required: formatMusd(totalMusdCollateral),
        available: formatMusd(musdTotal),
        musdCategory: MUSD_CATEGORY_TXID,
      }, 500);
    }
    
    // Build the transaction
    let tx = new TransactionBuilder({ provider });
    
    // Add pre-genesis inputs (one per outcome)
    for (const utxo of preGenesisUtxos) {
      tx = tx.addInput(utxo, sigTemplate.unlockP2PKH());
    }
    
    // Add BCH funding inputs
    for (const utxo of fundingUtxos) {
      tx = tx.addInput(utxo, sigTemplate.unlockP2PKH());
    }
    
    // Output 0: Contract state with initial state NFT and collateral
    const stateCategory = preGenesisTxids[0];
    const initialState = new Uint8Array(38); // All zeros = unresolved
    
    tx = tx.addOutput({
      to: contract.tokenAddress,
      amount: 10000n, // Dust for state NFT output (MUSD held by coordinator in escrow model)
      token: {
        category: stateCategory,
        amount: 0n,
        nft: {
          capability: 'mutable',
          commitment: Buffer.from(initialState).toString('hex'),
        },
      },
    });
    
    // Create outcome categories
    const outcomeCategories: StoredEvent['outcomeCategories'] = [];
    
    // Outputs for each outcome
    for (let i = 0; i < event.outcomes.length; i++) {
      const categoryTxid = preGenesisTxids[i];
      const order = orders.find((o: any) => o.outcomeIndex === i);
      
      // Reverse txid bytes for category hex
      const categoryHex = categoryTxid.match(/.{2}/g)?.reverse().join('') || categoryTxid;
      
      outcomeCategories.push({
        index: i,
        name: event.outcomes[i],
        categoryTxid,
        categoryHex,
      });
      
      // Minting NFT output (coordinator keeps for future minting)
      tx = tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: categoryTxid,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      });
      
      // Token output to buyer (if order exists for this outcome)
      if (order && order.amount) {
        const recipientAddress = order.tokenAddress || coordinator.tokenAddress;
        
        tx = tx.addOutput({
          to: toTokenAddress(recipientAddress),
          amount: 1000n,
          token: {
            category: categoryTxid,
            amount: BigInt(order.amount),
          },
        });
      }
    }
    
    // Change output (no collateral in contract under escrow model - just dust for outputs)
    const inputTotal = preGenesisUtxos.reduce((s, u) => s + u.satoshis, 0n) + fundingTotal;
    const outputCount = BigInt(1 + event.outcomes.length * 2); // state + (minting + tokens) per outcome
    const changeAmount = inputTotal - (outputCount * 1000n) - 10000n - 5000n; // 10000n for state NFT
    
    if (changeAmount > 546n) {
      tx = tx.addOutput({ to: coordinator.address, amount: changeAmount });
    }
    
    // Build and broadcast
    const txHex = await tx.build();
    const genesisTxid = await provider.sendRawTransaction(txHex);
    
    console.log(`  Genesis TX: ${genesisTxid}`);
    console.log(`  Explorer: https://chipnet.imaginary.cash/tx/${genesisTxid}`);
    
    // Update database
    const marketActivations = event.marketIds?.map((marketId, i) => ({
      marketId,
      yesCategory: outcomeCategories[i].categoryHex,
      noCategory: outcomeCategories[i].categoryHex,
      yesPrice: 1.0 / event.outcomes.length, // Default equal probability
      noPrice: 1 - (1.0 / event.outcomes.length),
    })) || [];
    
    await dbActivateEvent(id, contract.address, marketActivations);
    
    // Update registry
    event.status = 'active';
    event.contractAddress = contract.address;
    event.tokenAddress = contract.tokenAddress;
    event.outcomeCategories = outcomeCategories;
    event.activatedAt = new Date().toISOString();
    event.genesisTxid = genesisTxid;
    event.totalCollateral = totalMusdCollateral.toString();
    
    eventRegistry.set(id, event);
    
    console.log(`[Coordinator] Event activated successfully`);
    
    return c.json({
      success: true,
      event,
      genesisTxid,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${genesisTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Event activation failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Resolve a multi-outcome event
 * 
 * POST /events/:id/resolve
 * Body: { winningOutcome, oracleSignature? }
 * 
 * If oracleSignature is not provided, the coordinator signs with the oracle key
 * (for testing purposes only)
 */
app.post('/events/:id/resolve', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { winningOutcome } = body;
    
    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }
    
    if (event.status !== 'active') {
      return c.json({ error: 'Event must be active to resolve' }, 400);
    }
    
    if (typeof winningOutcome !== 'number' || winningOutcome < 0 || winningOutcome >= event.outcomes.length) {
      return c.json({ 
        error: 'Invalid winningOutcome',
        validRange: `0 to ${event.outcomes.length - 1}`,
        outcomes: event.outcomes,
      }, 400);
    }
    
    console.log(`\n[Coordinator] Resolving event: ${event.name}`);
    console.log(`  Winning outcome: ${winningOutcome} - "${event.outcomes[winningOutcome]}"`);
    
    // Get current block height
    const blockHeight = await provider.getBlockHeight();
    
    // Build oracle message: eventId (32) + blockHeight (4) + winningOutcome (1)
    const eventIdBytes = new TextEncoder().encode(id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));
    
    const blockHeightBytes = new Uint8Array(4);
    new DataView(blockHeightBytes.buffer).setUint32(0, blockHeight, true);
    
    const oracleMessage = new Uint8Array([
      ...eventIdPadded,
      ...blockHeightBytes,
      winningOutcome,
    ]);
    
    // Sign with oracle key (in production, this would come from external oracle)
    const { signData } = await import('../../scripts/common.js');
    const oracleSignature = signData(oracle.privateKey, oracleMessage);
    
    // Get contract state UTXO
    const contractUtxos = await provider.getUtxos(event.tokenAddress!);
    const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');
    
    if (!stateUtxo) {
      return c.json({ error: 'Contract state UTXO not found' }, 500);
    }
    
    // Get winning category
    const winningCategory = event.outcomeCategories![winningOutcome];
    const winningCategoryBytes = hexToBin(winningCategory.categoryHex);
    
    // Build resolved state
    const resolvedState = new Uint8Array(38);
    resolvedState[0] = 0x01; // resolved
    resolvedState[1] = winningOutcome;
    resolvedState.set(blockHeightBytes, 2);
    resolvedState.set(winningCategoryBytes.slice(0, 32), 6);
    
    // Create contract instance (with MUSD category)
    const musdCategoryBytes = getMusdCategoryBytes();
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );
    
    // Build resolution transaction
    // IMPORTANT: Must set locktime to blockHeight because contract requires tx.time >= blockHeight
    const tx = new TransactionBuilder({ provider })
      .setLocktime(blockHeight)
      .addInput(stateUtxo, contract.unlock.resolve(
        oracleSignature,
        oracleMessage,
        winningCategoryBytes,
      ))
      .addOutput({
        to: event.tokenAddress!,
        amount: stateUtxo.satoshis - 1000n,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: Buffer.from(resolvedState).toString('hex'),
          },
        },
      });
    
    const txHex = await tx.build();
    const resolutionTxid = await provider.sendRawTransaction(txHex);
    
    console.log(`  Resolution TX: ${resolutionTxid}`);
    console.log(`  Explorer: https://chipnet.imaginary.cash/tx/${resolutionTxid}`);
    
    // Update database
    await dbResolveEvent(id, winningOutcome, resolutionTxid);
    
    // Update registry
    event.status = 'resolved';
    event.winningOutcome = winningOutcome;
    event.resolvedAt = new Date().toISOString();
    event.resolutionTxid = resolutionTxid;
    
    eventRegistry.set(id, event);
    
    console.log(`[Coordinator] Event resolved successfully`);
    
    return c.json({
      success: true,
      event,
      winningOutcome,
      winningOutcomeName: event.outcomes[winningOutcome],
      resolutionTxid,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${resolutionTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Event resolution failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Redeem winning tokens for a resolved multi-outcome event
 * 
 * POST /events/:id/redeem
 * Body: {
 *   userAddress: string,        // User's BCH address (for return dust)
 *   userTokenAddress: string,   // User's token address (for MUSD payout)
 *   tokenUtxoTxid: string,      // TXID of user's winning token UTXO
 *   tokenUtxoVout: number,      // Vout of user's winning token UTXO
 *   amount: string              // Amount of tokens to redeem (equals MUSD payout)
 * }
 */
app.post('/events/:id/redeem', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { userAddress, userTokenAddress, tokenUtxoTxid, tokenUtxoVout, amount } = body;
    
    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }
    
    if (event.status !== 'resolved') {
      return c.json({ 
        error: 'Event must be resolved before redemption',
        currentStatus: event.status,
      }, 400);
    }
    
    if (!userAddress || !userTokenAddress || !tokenUtxoTxid || tokenUtxoVout === undefined || !amount) {
      return c.json({
        error: 'Missing required fields',
        required: ['userAddress', 'userTokenAddress', 'tokenUtxoTxid', 'tokenUtxoVout', 'amount'],
      }, 400);
    }
    
    console.log(`\n[Coordinator] Processing event redemption for event: ${event.name}`);
    console.log(`  Winning outcome: ${event.winningOutcome} (${event.outcomes[event.winningOutcome!]})`);
    console.log(`  Amount: ${amount} tokens`);
    
    // Find the winning category
    const winningOutcome = event.outcomeCategories?.find(oc => oc.index === event.winningOutcome);
    if (!winningOutcome) {
      return c.json({ error: 'Winning outcome category not found' }, 500);
    }
    
    // Verify the user's token UTXO contains winning tokens
    const utxos = await provider.getUtxos(userTokenAddress);
    const tokenUtxo = utxos.find(u =>
      u.txid === tokenUtxoTxid &&
      u.vout === tokenUtxoVout &&
      u.token?.category === winningOutcome.categoryTxid &&
      BigInt(u.token?.amount || 0) >= BigInt(amount)
    );
    
    if (!tokenUtxo) {
      return c.json({
        error: 'Invalid token UTXO',
        message: 'Could not find the specified UTXO with enough winning tokens',
        expectedCategory: winningOutcome.categoryTxid,
      }, 400);
    }
    
    console.log(`  Token UTXO found: ${tokenUtxo.satoshis} sats, ${tokenUtxo.token?.amount} tokens`);
    
    // Get coordinator's MUSD balance for payout
    const coordinatorMusdUtxos = await provider.getUtxos(coordinator.tokenAddress);
    const musdUtxo = coordinatorMusdUtxos.find(u =>
      u.token?.category === MUSD_CATEGORY_TXID &&
      BigInt(u.token?.amount || 0) >= BigInt(amount)
    );
    
    if (!musdUtxo) {
      const totalMusd = coordinatorMusdUtxos
        .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
        .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
      return c.json({
        error: 'Insufficient MUSD balance',
        required: formatMusd(BigInt(amount)),
        available: formatMusd(totalMusd),
      }, 500);
    }
    
    // Get the contract state UTXO
    const contractUtxos = await provider.getUtxos(event.tokenAddress!);
    const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!stateUtxo) {
      return c.json({ error: 'Contract state UTXO not found' }, 500);
    }
    
    // For demo purposes, determine which wallet holds the winning tokens
    // In production, the user would sign directly
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    
    let userWallet: typeof alice;
    if (aliceTokenUtxos.some(u => u.txid === tokenUtxoTxid && u.vout === tokenUtxoVout)) {
      userWallet = alice;
    } else if (bobTokenUtxos.some(u => u.txid === tokenUtxoTxid && u.vout === tokenUtxoVout)) {
      userWallet = bob;
    } else {
      return c.json({ error: 'Could not determine token owner for signing' }, 400);
    }
    
    console.log(`  Signer: ${userWallet === alice ? 'Alice' : 'Bob'}`);
    
    // Recreate the contract for redemption
    const musdCategoryBytes = getMusdCategoryBytes();
    const eventIdBytes = new TextEncoder().encode(event.id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));
    
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );
    
    const coordinatorSig = new SignatureTemplate(coordinator.privateKey);
    const userSig = new SignatureTemplate(userWallet.privateKey);
    
    // Get coordinator BCH for fees
    const coordinatorBchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = coordinatorBchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }
    
    // Build redemption transaction
    // Allow implicit token burn - winning tokens are intentionally burned when redeemed for MUSD
    const tx = new TransactionBuilder({ provider, allowImplicitFungibleTokenBurn: true })
      .addInput(stateUtxo, contract.unlock.redeem(BigInt(amount)))
      .addInput(tokenUtxo, userSig.unlockP2PKH())
      .addInput(musdUtxo, coordinatorSig.unlockP2PKH())
      .addInput(feeUtxo, coordinatorSig.unlockP2PKH()) // Fee UTXO
      // Output 0: Contract state (unchanged)
      .addOutput({
        to: event.tokenAddress!,
        amount: stateUtxo.satoshis,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: stateUtxo.token!.nft,
        },
      })
      // Output 1: MUSD to user
      .addOutput({
        to: userTokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: BigInt(amount),
        },
      });
    
    // Handle remaining winning tokens (change back to user)
    const tokenChange = BigInt(tokenUtxo.token!.amount) - BigInt(amount);
    if (tokenChange > 0n) {
      tx.addOutput({
        to: userTokenAddress,
        amount: 800n,
        token: {
          category: winningOutcome.categoryTxid,
          amount: tokenChange,
        },
      });
    }
    
    // Handle MUSD change (back to coordinator)
    const musdChange = BigInt(musdUtxo.token!.amount) - BigInt(amount);
    if (musdChange > 0n) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdChange,
        },
      });
    }
    
    // Calculate fee (estimate ~2000 sats for this transaction size)
    const FEE = 2000n;
    
    // BCH change: fee UTXO + MUSD UTXO BCH - outputs dust - fee
    const outputDust = 800n + (tokenChange > 0n ? 800n : 0n) + (musdChange > 0n ? 800n : 0n);
    const bchChange = feeUtxo.satoshis + musdUtxo.satoshis - stateUtxo.satoshis - outputDust - FEE;
    if (bchChange > 546n) {
      tx.addOutput({ to: coordinator.address, amount: bchChange });
    }
    
    const txHex = await tx.build();
    const redeemTxid = await provider.sendRawTransaction(txHex);
    
    console.log(`[Coordinator] Event redemption successful!`);
    console.log(`  TX: ${redeemTxid}`);
    console.log(`  MUSD received: ${formatMusd(BigInt(amount))}`);
    
    return c.json({
      success: true,
      eventId: id,
      txid: redeemTxid,
      musdReceived: amount,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${redeemTxid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Event redemption failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Get event probabilities
 * 
 * GET /events/:id/probabilities
 */
app.get('/events/:id/probabilities', async (c) => {
  try {
    const id = c.req.param('id');
    const event = eventRegistry.get(id);
    
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }
    
    if (event.status !== 'active') {
      return c.json({ 
        error: 'Event must be active to get probabilities',
        status: event.status,
      }, 400);
    }
    
    const probabilities = await getEventProbabilities(id);
    
    if (!probabilities) {
      return c.json({ error: 'Could not calculate probabilities' }, 500);
    }
    
    return c.json({
      eventId: id,
      eventName: event.name,
      ...probabilities,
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

// =============================================================================
// LINKED BINARY MARKETS ENDPOINTS
// =============================================================================

/**
 * Create a new linked markets group
 * 
 * Creates multiple binary markets (one per outcome) that are linked together.
 * Each market is a "Does X win?" YES/NO binary market.
 * 
 * POST /linked-markets
 * Body: { name, description, outcomes[], minResolutionBlock }
 */
app.post('/linked-markets', async (c) => {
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
app.get('/linked-markets', (c) => {
  const groups = Array.from(linkedMarketsRegistry.values());
  return c.json(groups);
});

/**
 * Get a specific linked markets group
 */
app.get('/linked-markets/:id', (c) => {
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
app.post('/linked-markets/:id/resolve', async (c) => {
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
app.get('/linked-markets/:id/prices', async (c) => {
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

// =============================================================================
// Covenant Order Cancellation
// =============================================================================

/**
 * Cancel a covenant order via coordinator
 *
 * This endpoint allows users to cancel their BuyOrder or SellOrder covenants
 * using the coordinator's signature (coordinatorCancel function).
 *
 * The coordinator signs the cancel transaction, but funds are always
 * returned to the maker (enforced by the contract).
 */
app.post('/orders/cancel', async (c) => {
  try {
    const body = await c.req.json();
    const {
      covenantType, // 'buy' or 'sell'
      lockTxid,     // Transaction ID of the locked covenant
      lockVout,     // Output index of the covenant
      covenantParams, // Original covenant parameters
    } = body;

    console.log('[Coordinator] Cancel order request:');
    console.log(`  Type: ${covenantType}`);
    console.log(`  Covenant: ${lockTxid}:${lockVout}`);

    if (!covenantType || !lockTxid || lockVout === undefined || !covenantParams) {
      return c.json({ error: 'Missing required fields: covenantType, lockTxid, lockVout, covenantParams' }, 400);
    }

    // Validate covenant type
    if (covenantType !== 'buy' && covenantType !== 'sell') {
      return c.json({ error: 'Invalid covenantType: must be "buy" or "sell"' }, 400);
    }

    // Create network provider
    const provider = new ElectrumNetworkProvider('chipnet');

    // Reconstruct the covenant contract
    const makerPkh = hexToBin(covenantParams.makerPkh);
    const tokenCategory = hexToBin(covenantParams.tokenCategory);
    const pricePerToken = BigInt(covenantParams.pricePerToken);
    const musdCategory = hexToBin(covenantParams.musdCategory);
    const coordinatorPkh = coordinator.publicKeyHash;

    let contract: Contract;
    if (covenantType === 'buy') {
      const makerTokenPkh = hexToBin(covenantParams.makerTokenPkh || covenantParams.makerPkh);
      contract = new Contract(
        BuyOrderArtifact,
        [makerPkh, tokenCategory, pricePerToken, makerTokenPkh, musdCategory, coordinatorPkh],
        { provider },
      );
    } else {
      const makerMusdPkh = hexToBin(covenantParams.makerMusdPkh || covenantParams.makerPkh);
      contract = new Contract(
        SellOrderArtifact,
        [makerPkh, tokenCategory, pricePerToken, makerMusdPkh, musdCategory, coordinatorPkh],
        { provider },
      );
    }

    console.log(`  Reconstructed contract: ${contract.tokenAddress}`);

    // Get the covenant UTXO
    const covenantUtxos = await contract.getUtxos();
    const covenantUtxo = covenantUtxos.find(
      (u) => u.txid === lockTxid && u.vout === lockVout
    );

    if (!covenantUtxo) {
      return c.json({
        error: 'Covenant UTXO not found. It may have been spent or the parameters do not match.',
        expectedAddress: contract.tokenAddress,
      }, 404);
    }

    console.log(`  Found UTXO: ${covenantUtxo.satoshis} sats, ${covenantUtxo.token?.amount} tokens`);

    // Get coordinator's BCH UTXOs for fees
    // IMPORTANT: Use the SMALLEST sufficient UTXO because the contract only allows
    // 1 output (no change). Everything from inputs minus output becomes miner fee!
    const coordUtxos = await provider.getUtxos(coordinator.tokenAddress);
    const bchUtxos = coordUtxos
      .filter((u) => !u.token && u.satoshis >= 2000n)
      .sort((a, b) => Number(a.satoshis - b.satoshis)); // Sort ascending by size
    const feeUtxo = bchUtxos[0]; // Use smallest sufficient UTXO

    if (!feeUtxo) {
      return c.json({ error: 'Coordinator has no BCH for transaction fees' }, 500);
    }

    // Build and send the cancel transaction using coordinatorCancel
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);

    // Build maker's token address for output
    const makerTokenAddressResult = encodeCashAddress({
      prefix: 'bchtest',
      type: CashAddressType.p2pkhWithTokens,
      payload: makerPkh,
    });

    if (typeof makerTokenAddressResult === 'string') {
      return c.json({ error: `Failed to encode maker address: ${makerTokenAddressResult}` }, 500);
    }

    const makerTokenAddress = makerTokenAddressResult.address;
    console.log(`  Maker token address: ${makerTokenAddress}`);

    // Use TransactionBuilder for proper covenant unlock
    const txBuilder = new TransactionBuilder({ provider });

    // Add the covenant input with coordinatorCancel unlock
    txBuilder.addInput(
      covenantUtxo,
      contract.unlock.coordinatorCancel(coordinator.publicKey, sigTemplate)
    );

    // Add fee input (coordinator's BCH)
    txBuilder.addInput(feeUtxo, sigTemplate.unlockP2PKH());

    // Output 0: tokens/MUSD back to maker
    // Contract requires EXACTLY 1 output, so no change output allowed
    // Coordinator pays the fee (covenant satoshis + coordinator fee UTXO - output amount - fee)
    if (covenantUtxo.token) {
      // The output gets at least 800 sats for dust
      const outputAmount = 800n;
      txBuilder.addOutput({
        to: makerTokenAddress,
        amount: outputAmount,
        token: {
          category: covenantUtxo.token.category,
          amount: covenantUtxo.token.amount,
        },
      });

      // Total fee = (covenant sats + fee UTXO sats) - output amount
      // This goes to miners, no change output
      console.log(`  Output: ${outputAmount} sats with ${covenantUtxo.token.amount} tokens`);
      console.log(`  Fee paid by coordinator: ${feeUtxo.satoshis + covenantUtxo.satoshis - outputAmount} sats`);
    }

    // Build and broadcast
    const txHex = await txBuilder.build();
    const txid = await provider.sendRawTransaction(txHex);

    console.log(`[Coordinator] ✅ Order cancelled: ${txid}`);

    return c.json({
      success: true,
      txid,
      message: `${covenantType === 'buy' ? 'MUSD' : 'Tokens'} returned to maker`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Cancel order failed:', error);
    return c.json({ error: error.message }, 500);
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

// Helper to reverse byte order of hex string (big-endian txid to little-endian category)
function reverseBytesHex(hex: string): string {
  return hex.match(/.{2}/g)?.reverse().join('') || hex;
}

// Load markets and events from database on startup
(async () => {
  try {
    // Load markets
    const dbMarkets = await getAllMarketsFromDb();
    for (const market of dbMarkets) {
      // Convert DB market to StoredMarket format
      // Note: DB stores txid format (big-endian), but yesCategory needs little-endian
      // The database yes_category field may contain txid OR category format depending on source
      const yesTxid = market.yes_category || undefined;
      const noTxid = market.no_category || undefined;

      // Convert txid (big-endian) to category (little-endian) for contract reconstruction
      const yesCategory = yesTxid ? reverseBytesHex(yesTxid) : undefined;
      const noCategory = noTxid ? reverseBytesHex(noTxid) : undefined;

      // Determine outcome and status
      const outcome = market.outcome === 1 ? 'yes' : market.outcome === 0 ? 'no' : undefined;
      // If outcome is set, status is 'resolved'; otherwise use DB status
      const status = outcome ? 'resolved' : (market.status as 'pending' | 'active' | 'resolved');

      const storedMarket: StoredMarket = {
        id: market.id,
        question: market.question,
        oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
        minResolutionBlock: 0,
        createdAt: new Date(market.created_at).toISOString(),
        status,
        yesCategory,
        noCategory,
        contractAddress: market.contract_address || undefined,
        yesCategoryTxid: yesTxid,
        noCategoryTxid: noTxid,
        activatedAt: market.activated_at ? new Date(market.activated_at).toISOString() : undefined,
        genesisTxid: yesTxid, // txid format (big-endian)
        outcome,
      };
      marketRegistry.set(market.id, storedMarket);
    }
    console.log(`[DB] Loaded ${dbMarkets.length} markets from database`);
    
    // Load events
    const dbEvents = await dbGetAllEvents();
    for (const event of dbEvents) {
      const storedEvent: StoredEvent = {
        id: event.id,
        name: event.name,
        description: event.description,
        outcomes: event.outcomes,
        oraclePk: event.oracle_pk,
        minResolutionBlock: event.min_resolution_block,
        status: event.status as 'pending' | 'active' | 'resolved',
        createdAt: new Date(event.created_at).toISOString(),
        contractAddress: event.contract_address || undefined,
        marketIds: event.market_ids,
        activatedAt: event.activated_at ? new Date(event.activated_at).toISOString() : undefined,
        winningOutcome: event.winning_outcome ?? undefined,
        resolvedAt: event.resolved_at ? new Date(event.resolved_at).toISOString() : undefined,
        resolutionTxid: event.resolution_txid || undefined,
      };
      eventRegistry.set(event.id, storedEvent);
    }
    console.log(`[DB] Loaded ${dbEvents.length} events from database`);
  } catch (err) {
    console.warn('[DB] Failed to load from database:', err);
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
console.log('\n  Binary Markets:');
console.log('  GET  /markets             - List all markets');
console.log('  POST /markets             - Register new market (off-chain)');
console.log('  GET  /markets/:id         - Get market details');
console.log('  POST /markets/:id/activate - Activate market (first trade)');
console.log('  POST /markets/:id/resolve  - Resolve market (oracle)');
console.log('  POST /markets/:id/redeem   - Redeem winning tokens');
console.log('  POST /markets/:id/mint     - Mint additional tokens');
console.log('  POST /markets/:id/transfer - Transfer existing tokens');
console.log('  GET  /markets/:id/supply   - Get coordinator token supply');
console.log('\n  Multi-Outcome Events:');
console.log('  GET  /events              - List all events');
console.log('  POST /events              - Create new multi-outcome event');
console.log('  GET  /events/:id          - Get event details');
console.log('  POST /events/:id/activate - Activate event (first trades)');
console.log('  POST /events/:id/resolve  - Resolve event with winning outcome');
console.log('  POST /events/:id/redeem   - Redeem winning tokens for MUSD');
console.log('  GET  /events/:id/probabilities - Get implied probabilities');
console.log('\n  Admin:');
console.log('  GET  /coordinator          - Coordinator info');
