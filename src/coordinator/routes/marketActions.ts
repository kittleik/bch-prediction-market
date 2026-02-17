/**
 * Coordinator Market Action Routes
 *
 * Handles market activation, minting, distribution, resolution, and redemption.
 * These are the complex multi-step operations on markets.
 */

import { Hono } from 'hono';
import {
  TransactionBuilder,
  SignatureTemplate,
  Contract,
  placeholderP2PKHUnlocker,
} from 'cashscript';
import {
  encodeCashAddress,
  decodeCashAddress,
  CashAddressType,
  binToHex,
  stringify,
} from '@bitauth/libauth';
import { coordinator, oracle, hexToBin, alice, bob, signResolution, type Wallet } from '../../../scripts/common.js';
import {
  MUSD_CATEGORY_TXID,
  formatMusd,
  getMusdCategoryBytes,
} from '../../config/musd.js';
import {
  ActivationOrder,
  OrderTokenType,
  TOTAL_TOKEN_SUPPLY,
  MarketActivationStatus,
  ActiveMarket,
} from '../../sdk/types.js';
import type { StoredMarket } from '../types.js';
import {
  getMarketRegistry,
  getPendingMarkets,
  getProvider,
  getFactory,
  getMarketWallet,
  ORDERBOOK_URL,
} from '../state.js';
import {
  ensurePrefixGlobal,
  toTokenAddress,
  registerWithOrderBook,
} from '../utils.js';
import { fundMarketWallet } from './markets.js';
import BuyOrderArtifact from '../../../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../../../artifacts/SellOrder.json' with { type: 'json' };
import ConditionalTokensArtifact from '../../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };
import {
  resolveMarket as dbResolveMarket,
  recordTrade,
} from '../../db/index.js';
import { calculateRedemptionFee, REDEMPTION_FEE, TRADING_FEES, calculateMakerFee, calculateTakerFee } from '../../config/fees.js';
import { getFeeWalletPkhBytes, getFeeWalletTokenAddress } from '../../config/feeWallet.js';

export const marketActionRoutes = new Hono();

// Get state via getters
const provider = getProvider();
const factory = getFactory();
const marketRegistry = getMarketRegistry();
const pendingMarkets = getPendingMarkets();

/**
 * Notify orderbook about a partial fill so it can update the covenant UTXO reference.
 * After a partial fill, the original UTXO is spent and a new one is created.
 */
async function notifyOrderbookPartialFill(
  orderId: string,
  fillTxid: string,
  fillVout: number,
  filledAmount: string
): Promise<void> {
  try {
    const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}/partial-fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fillTxid, fillVout, filledAmount }),
    });

    if (response.ok) {
      console.log(`[Coordinator] 📝 Notified orderbook: order ${orderId} partial fill at ${fillTxid}:${fillVout}`);
    } else {
      const data = await response.json().catch(() => ({}));
      console.warn(`[Coordinator] ⚠️ Failed to notify orderbook of partial fill:`, data);
    }
  } catch (err) {
    console.warn(`[Coordinator] ⚠️ Error notifying orderbook of partial fill:`, err);
  }
}

/**
 * Sweep dust MUSD from a partially-filled covenant back to the buyer.
 *
 * After price-improved fills, taker fees are computed on the effective (lower)
 * price, leaving small MUSD dust in the covenant that can't buy another share.
 * This uses coordinatorCancel to return that dust to the buyer.
 *
 * Uses global coordinator BCH for the sweep fee (contract requires exactly
 * 1 output, so all input BCH becomes miner fee).
 */
async function sweepDustCovenant(
  contract: Contract,
  fillTxid: string,
  remainingMusd: bigint,
  buyerTokenAddr: string,
  wallet: Wallet,
): Promise<string | null> {
  const dustUtxo = {
    txid: fillTxid,
    vout: 0,
    satoshis: 1000n,
    token: {
      category: MUSD_CATEGORY_TXID,
      amount: remainingMusd,
    },
  };

  // Use global coordinator's smallest BCH UTXO for sweep fee
  // (contract requires tx.outputs.length == 1, so no change — all BCH becomes miner fee)
  const coordUtxos = await provider.getUtxos(coordinator.tokenAddress);
  const sweepFeeUtxo = coordUtxos
    .filter((u: any) => !u.token && u.satoshis >= 2000n)
    .sort((a: any, b: any) => Number(a.satoshis - b.satoshis))[0];

  if (!sweepFeeUtxo) {
    console.error(`[Coordinator]   ⚠️ No BCH available for dust sweep`);
    return null;
  }

  const walletSig = new SignatureTemplate(wallet.privateKey);
  const coordSig = new SignatureTemplate(coordinator.privateKey);

  const sweepBuilder = new TransactionBuilder({ provider });
  sweepBuilder.addInput(dustUtxo, contract.unlock.coordinatorCancel(wallet.publicKey, walletSig));
  sweepBuilder.addInput(sweepFeeUtxo, coordSig.unlockP2PKH());
  sweepBuilder.addOutput({
    to: buyerTokenAddr,
    amount: 800n,
    token: {
      category: MUSD_CATEGORY_TXID,
      amount: remainingMusd,
    },
  });

  const txHex = await sweepBuilder.build();
  return await provider.sendRawTransaction(txHex);
}

// =============================================================================
// FEE UTXO STATUS
// =============================================================================

/**
 * GET /fee-utxos - Check coordinator's available fee UTXOs
 *
 * Used by orderbook for pre-flight checks before multi-match operations.
 * Returns count of UTXOs meeting minimum satoshi threshold for fees.
 */
marketActionRoutes.get('/fee-utxos', async (c) => {
  try {
    // Check market-specific wallet if marketId provided, otherwise global coordinator
    const marketId = c.req.query('marketId');
    const targetAddress = marketId ? getMarketWallet(marketId).address : coordinator.address;
    const bchUtxos = await provider.getUtxos(targetAddress);
    const feeUtxos = bchUtxos.filter(u => u.satoshis >= 10000n && !u.token);

    return c.json({
      available: feeUtxos.length,
      minSatoshis: 10000,
      totalSatoshis: feeUtxos.reduce((sum, u) => sum + u.satoshis, 0n).toString(),
    });
  } catch (error: any) {
    console.error('[Coordinator] Error checking fee UTXOs:', error);
    return c.json({ error: error.message }, 500);
  }
});

// =============================================================================
// MARKET WALLET FUNDING
// =============================================================================

/**
 * POST /:id/fund-wallet - Fund a market wallet with BCH from global coordinator
 *
 * Used by simulator and admin tools to ensure market wallets have BCH for fees.
 * Body: { amount?: number } — sats to send (default 50,000)
 */
marketActionRoutes.post('/:id/fund-wallet', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const amount = BigInt(body.amount || 50000);

    const wallet = getMarketWallet(id);
    const txid = await fundMarketWallet(wallet, amount);

    return c.json({ success: true, txid, amount: amount.toString() });
  } catch (error: any) {
    console.error('[Coordinator] Error funding market wallet:', error);
    return c.json({ error: error.message }, 500);
  }
});

// =============================================================================
// MARKET ACTIVATION
// =============================================================================

/**
 * POST /activate - Activate a pending market with first trade
 */
marketActionRoutes.post('/:id/activate', async (c) => {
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
            lockTxid: 'string? (covenant lock txid)',
            lockVout: 'number? (covenant UTXO index)',
            covenantAddress: 'string? (covenant address)',
          },
          noOrder: {
            walletAddress: 'string (BCH address)',
            tokenAddress: 'string (token address)',
            amount: 'number (token amount)',
            musdAmount: 'number (MUSD raw units, 6 decimals)',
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
    let yesRecipientTokenAddr: string;
    let noRecipientTokenAddr: string;

    const ensurePrefix = (addr: string): string => {
      if (!addr.includes(':')) {
        return `bchtest:${addr}`;
      }
      return addr;
    };

    try {
      const yesAddrWithPrefix = ensurePrefix(yesOrder.tokenAddress);
      yesRecipientTokenAddr = toTokenAddress(yesAddrWithPrefix);
      console.log(`[Coordinator] Converted YES recipient: ${yesOrder.tokenAddress} → ${yesRecipientTokenAddr}`);
    } catch (e) {
      yesRecipientTokenAddr = ensurePrefix(yesOrder.tokenAddress);
      console.log(`[Coordinator] Using YES address with prefix: ${yesRecipientTokenAddr}`);
    }

    try {
      const noAddrWithPrefix = ensurePrefix(noOrder.tokenAddress);
      noRecipientTokenAddr = toTokenAddress(noAddrWithPrefix);
      console.log(`[Coordinator] Converted NO recipient: ${noOrder.tokenAddress} → ${noRecipientTokenAddr}`);
    } catch (e) {
      noRecipientTokenAddr = ensurePrefix(noOrder.tokenAddress);
      console.log(`[Coordinator] Using NO address with prefix: ${noRecipientTokenAddr}`);
    }

    // Demo architecture: Coordinator funds the transaction
    const yesWallet = alice;
    const noWallet = bob;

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
      recipientTokenAddress: yesRecipientTokenAddr,
      mintingOrderCovenant: yesCovenant ? {
        lockTxid: yesOrder.lockTxid!,
        lockVout: yesOrder.lockVout!,
        covenantAddress: yesOrder.covenantAddress!,
        lockedMusdAmount: yesMusdAmount,
      } : undefined,
    };

    const noActivationOrder: ActivationOrder = {
      wallet: noWallet,
      tokenType: OrderTokenType.NO,
      amount: BigInt(noOrder.amount),
      musdAmount: noMusdAmount,
      recipientTokenAddress: noRecipientTokenAddr,
      mintingOrderCovenant: noCovenant ? {
        lockTxid: noOrder.lockTxid!,
        lockVout: noOrder.lockVout!,
        covenantAddress: noOrder.covenantAddress!,
        lockedMusdAmount: noMusdAmount,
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${result.genesisTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Market activation failed:', error);
    return c.json({
      error: 'Market activation failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN MINTING
// =============================================================================

/**
 * POST /mint - Mint additional tokens for an active market
 */
marketActionRoutes.post('/:id/mint', async (c) => {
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

    const tokenCategory = tokenType === 'YES' || tokenType === 'yes'
      ? storedMarket.yesCategoryTxid
      : storedMarket.noCategoryTxid;

    if (!tokenCategory) {
      return c.json({ error: 'Token category not found' }, 500);
    }

    console.log(`\n[Coordinator] Minting ${amount} ${tokenType} tokens...`);

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Find the minting NFT
    const walletTokens = await provider.getUtxos(wallet.tokenAddress);
    const mintingNft = walletTokens.find(u =>
      u.token?.category === tokenCategory &&
      u.token?.nft?.capability === 'minting'
    );

    if (!mintingNft) {
      return c.json({
        error: 'Minting NFT not found',
        message: 'Market wallet does not hold the minting NFT for this token',
      }, 500);
    }

    // Get BCH for fees
    const bchUtxos = await provider.getUtxos(wallet.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);

    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
    }

    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    const tokenAmount = BigInt(amount);

    const actualCategory = mintingNft.token!.category;
    console.log(`[Coordinator] Found minting NFT with category: ${actualCategory}`);
    console.log(`[Coordinator] Minting NFT UTXO: ${mintingNft.txid}:${mintingNft.vout}`);

    const tx = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: wallet.tokenAddress,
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
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category: actualCategory,
          amount: tokenAmount,
        },
      });

    const fee = 500n;
    const change = mintingNft.satoshis + feeUtxo.satoshis - 2000n - fee;
    if (change > 546n) {
      tx.addOutput({ to: wallet.address, amount: change });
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${txid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Mint failed:', error);
    return c.json({
      error: 'Minting failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN PAIR MINTING (Cross-Book Matching)
// =============================================================================

/**
 * POST /mint-pair - Mint YES + NO token pair for cross-book matching
 */
marketActionRoutes.post('/:id/mint-pair', async (c) => {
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

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Convert recipient addresses to token addresses (z-prefix)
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
    const walletTokens = await provider.getUtxos(wallet.tokenAddress);

    console.log(`[Coordinator] Looking for minting NFTs...`);
    console.log(`  Expected YES category: ${storedMarket.yesCategoryTxid}`);
    console.log(`  Expected NO category: ${storedMarket.noCategoryTxid}`);

    const yesMintingNft = walletTokens.find(u =>
      u.token?.category === storedMarket.yesCategoryTxid &&
      u.token?.nft?.capability === 'minting'
    );

    const noMintingNft = walletTokens.find(u =>
      u.token?.category === storedMarket.noCategoryTxid &&
      u.token?.nft?.capability === 'minting'
    );

    if (!yesMintingNft) {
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

    // Get BCH for fees
    const bchUtxos = await provider.getUtxos(wallet.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);

    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
    }

    const sigTemplate = new SignatureTemplate(wallet.privateKey);

    // Mint YES and NO tokens in separate transactions
    console.log(`[Coordinator] Minting YES tokens...`);

    const yesTx = new TransactionBuilder({ provider })
      .addInput(yesMintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesMintingNft.token!.category,
          amount: 0n,
          nft: { capability: 'minting', commitment: '' },
        },
      })
      .addOutput({
        to: yesTokenAddr,
        amount: 1000n,
        token: {
          category: yesMintingNft.token!.category,
          amount: tokenAmount,
        },
      });

    const yesFee = 500n;
    const yesChange = yesMintingNft.satoshis + feeUtxo.satoshis - 2000n - yesFee;
    if (yesChange > 546n) {
      yesTx.addOutput({ to: wallet.address, amount: yesChange });
    }

    const yesResult = await yesTx.send();
    const yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
    console.log(`[Coordinator] ✅ YES tokens minted: ${yesTxid}`);

    // Wait for propagation
    await new Promise(resolve => setTimeout(resolve, 2000));

    console.log(`[Coordinator] Minting NO tokens...`);

    const bchUtxos2 = await provider.getUtxos(wallet.address);
    const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 2000n && !u.token);

    if (!feeUtxo2) {
      return c.json({
        success: true,
        partial: true,
        yesTxid,
        amount: tokenAmount.toString(),
        yesRecipient: yesTokenAddr,
        error: 'Could not mint NO tokens - no fee UTXO available',
      });
    }

    const noTx = new TransactionBuilder({ provider })
      .addInput(noMintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo2, sigTemplate.unlockP2PKH())
      .addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noMintingNft.token!.category,
          amount: 0n,
          nft: { capability: 'minting', commitment: '' },
        },
      })
      .addOutput({
        to: noTokenAddr,
        amount: 1000n,
        token: {
          category: noMintingNft.token!.category,
          amount: tokenAmount,
        },
      });

    const noFee = 500n;
    const noChange = noMintingNft.satoshis + feeUtxo2.satoshis - 2000n - noFee;
    if (noChange > 546n) {
      noTx.addOutput({ to: wallet.address, amount: noChange });
    }

    const noResult = await noTx.send();
    const noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
    console.log(`[Coordinator] ✅ NO tokens minted: ${noTxid}`);

    // Update supply tracking
    storedMarket.yesMintedSupply = (BigInt(storedMarket.yesMintedSupply || '0') + tokenAmount).toString();
    storedMarket.noMintedSupply = (BigInt(storedMarket.noMintedSupply || '0') + tokenAmount).toString();

    return c.json({
      success: true,
      txid: yesTxid,
      yesTxid,
      noTxid,
      amount: tokenAmount.toString(),
      yesRecipient: yesTokenAddr,
      noRecipient: noTokenAddr,
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${yesTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Mint-pair failed:', error);
    return c.json({
      error: 'Minting pair failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN DISTRIBUTION (Cross-Book Matching)
// =============================================================================

/**
 * Distribute tokens from coordinator supply to buyers
 *
 * Called when YES BUY + NO BUY orders match (cross-book match).
 * Transfers pre-minted tokens from coordinator to buyers.
 *
 * If buyers have covenant-locked MUSD (BuyOrder contracts), this endpoint
 * will fill those covenants and collect MUSD for the coordinator.
 */
marketActionRoutes.post('/:id/distribute', async (c) => {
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
      yesMakerOrTaker,
      noMakerOrTaker,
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

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Find wallet's token UTXOs
    const walletTokens = await provider.getUtxos(wallet.tokenAddress);

    const yesTokenUtxo = walletTokens.find(u =>
      u.token?.category === storedMarket.yesCategoryTxid &&
      !u.token?.nft && // Fungible only (not the state NFT)
      u.token?.amount >= tokenAmount
    );

    const noTokenUtxo = walletTokens.find(u =>
      u.token?.category === storedMarket.noCategoryTxid &&
      !u.token?.nft && // Fungible only
      u.token?.amount >= tokenAmount
    );

    if (!yesTokenUtxo) {
      return c.json({
        error: 'Insufficient YES token balance',
        message: 'Market wallet does not have enough YES tokens',
      }, 500);
    }

    if (!noTokenUtxo) {
      return c.json({
        error: 'Insufficient NO token balance',
        message: 'Market wallet does not have enough NO tokens',
      }, 500);
    }

    console.log(`[Coordinator] ✅ Found YES tokens: ${yesTokenUtxo.token?.amount}`);
    console.log(`[Coordinator] ✅ Found NO tokens: ${noTokenUtxo.token?.amount}`);

    const sigTemplate = new SignatureTemplate(wallet.privateKey);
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
      // Use the passed tokenCategory if available (most accurate), otherwise fallback to market's category
      // The passed tokenCategory is in LE hex format (same as storedMarket.yesCategory)
      const makerPkhBytes = hexToBin(yesCovenant.makerPkh);
      const actualTokenCategory = yesCovenant.tokenCategory || storedMarket.yesCategory!;
      console.log(`[Coordinator]   Using tokenCategory: ${actualTokenCategory} (passed: ${!!yesCovenant.tokenCategory})`);
      const tokenCategoryBytes = hexToBin(actualTokenCategory);
      const pricePerToken = BigInt(yesCovenant.price);
      const makerTokenPkhBytes = makerPkhBytes; // Same as maker (tokens go to same address)
      const musdCategoryBytes = getMusdCategoryBytes();
      const walletPkhBytes = wallet.publicKeyHash;

      const feeRecipientPkhBytes = getFeeWalletPkhBytes();
      const buyOrderContract = new Contract(
        BuyOrderArtifact,
        [
          makerPkhBytes,
          tokenCategoryBytes,
          pricePerToken,
          makerTokenPkhBytes,
          musdCategoryBytes,
          walletPkhBytes,
          feeRecipientPkhBytes,
          BigInt(TRADING_FEES.makerFeeBps),
          BigInt(TRADING_FEES.takerFeeBps),
        ],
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
      // First try exact txid:vout match at the PASSED covenant address (most reliable)
      // The passed address is the actual address where the covenant was created
      const storedCovenantAddress = yesCovenant.address || buyOrderContract.address;
      console.log(`[Coordinator]   Looking for UTXO at stored covenant address: ${storedCovenantAddress}`);
      console.log(`[Coordinator]   Reconstructed contract address: ${buyOrderContract.address}`);

      let covenantUtxos = await provider.getUtxos(storedCovenantAddress);
      let covenantUtxo = covenantUtxos.find(u =>
        u.txid === yesCovenant.lockTxid &&
        u.vout === yesCovenant.lockVout
      );

      // If not found at stored address, try reconstructed address (fallback)
      if (!covenantUtxo && storedCovenantAddress !== buyOrderContract.address) {
        console.log(`[Coordinator]   UTXO not found at stored address, trying reconstructed address...`);
        covenantUtxos = await provider.getUtxos(buyOrderContract.address);
        covenantUtxo = covenantUtxos.find(u =>
          u.txid === yesCovenant.lockTxid &&
          u.vout === yesCovenant.lockVout
        );
      }

      // If still not found by exact match, look for any MUSD UTXO with sufficient amount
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
        console.log(`[Coordinator] ⚠️ YES covenant UTXO not found at ${storedCovenantAddress}, falling back to direct send`);
        // Fall back to direct send
        const bchUtxos = await provider.getUtxos(wallet.address);
        const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);

        if (!feeUtxo) {
          return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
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
            to: wallet.tokenAddress,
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
          yesTx = yesTx.addOutput({ to: wallet.address, amount: yesBchChange });
        }

        const yesResult = await yesTx.send();
        yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
      } else {
        // Fill the BuyOrder covenant using BuyOrder.fill() with price improvement
        //
        // BuyOrder.fill(fillAmount, effectivePrice) expects:
        // - Input 0: BuyOrder covenant (MUSD locked)
        // - Input 1: Filler's outcome tokens (coordinator's YES tokens)
        // - Input 2+: BCH for fees (optional)
        //
        // For FULL fill (no improvement):
        // - Output 0: Outcome tokens to maker (buyer)
        // - Output 1: MUSD to filler (coordinator)
        //
        // For FULL fill (with improvement):
        // - Output 0: Outcome tokens to maker (buyer)
        // - Output 1: MUSD to filler (coordinator) - effective amount
        // - Output 2: MUSD improvement to maker
        //
        // For PARTIAL fill (no improvement):
        // - Output 0: Covenant continues with remaining MUSD
        // - Output 1: Outcome tokens to maker (buyer)
        // - Output 2: MUSD to filler (coordinator)
        //
        // For PARTIAL fill (with improvement):
        // - Output 0: Covenant continues with remaining MUSD
        // - Output 1: Outcome tokens to maker (buyer)
        // - Output 2: MUSD to filler (coordinator) - effective amount
        // - Output 3: MUSD improvement to maker

        const covenantMusd = covenantUtxo.token?.amount || 0n;

        // Calculate limit MUSD (at maker's limit price)
        const limitMusdAmount = (tokenAmount * pricePerToken) / 10000000n;

        // Calculate effective MUSD (from orderbook's price improvement calculation)
        // If yesMusdAmount is provided, use it as the effective amount
        const effectiveMusdAmount = yesMusdAmount ? BigInt(yesMusdAmount) : limitMusdAmount;

        // Calculate effective price from the effective MUSD amount
        // effectivePrice = (effectiveMusdAmount * 10000000) / tokenAmount
        const effectivePrice = tokenAmount > 0n ? (effectiveMusdAmount * 10000000n) / tokenAmount : pricePerToken;

        // Price improvement = limit - effective (returned to maker)
        const improvementAmount = limitMusdAmount - effectiveMusdAmount;
        const hasImprovement = improvementAmount > 0n;

        // Calculate single trading fee based on maker/taker status
        // Only ONE fee is charged per party - maker (0.5%) or taker (1.5%)
        //
        // IMPORTANT: Honor the locked fee type. If the covenant was locked with maker fee
        // buffer only (0.5%), we must fill as maker even if FIFO says it should be taker.
        // This handles the rare race condition where order was locked as maker but another
        // order was placed before submission, making it "should be" taker.
        const takerFeeRequired = calculateTakerFee(effectiveMusdAmount);
        const canSupportTakerFee = covenantMusd >= limitMusdAmount + takerFeeRequired;
        const yesIsMaker = canSupportTakerFee ? (yesMakerOrTaker === 'maker') : true;

        if (!canSupportTakerFee && yesMakerOrTaker === 'taker') {
          console.log(`[Coordinator]   ⚠️ YES covenant can only support maker fee, forcing maker status (race condition)`);
        }

        const yesFee = yesIsMaker
          ? calculateMakerFee(limitMusdAmount)
          : calculateTakerFee(effectiveMusdAmount);

        // Remaining MUSD for covenant continuation
        // Must deduct both the trade value AND the fee for this fill
        const remainingMusd = covenantMusd - limitMusdAmount - yesFee;
        const isPartialFill = remainingMusd > 0n;

        // MUSD to market wallet = full effective amount (fee comes from covenant buffer)
        const marketWalletMusd = effectiveMusdAmount;
        const feeWalletTokenAddr = getFeeWalletTokenAddress();

        console.log(`[Coordinator]   Covenant MUSD: ${formatMusd(covenantMusd)}`);
        console.log(`[Coordinator]   Fill amount: ${tokenAmount} tokens`);
        console.log(`[Coordinator]   Limit price (PRICE_SCALE): ${pricePerToken}`);
        console.log(`[Coordinator]   Effective price (PRICE_SCALE): ${effectivePrice}`);
        console.log(`[Coordinator]   Limit MUSD: ${formatMusd(limitMusdAmount)}`);
        console.log(`[Coordinator]   Effective MUSD to collect: ${formatMusd(effectiveMusdAmount)}`);
        if (hasImprovement) {
          console.log(`[Coordinator]   💰 Price improvement: ${formatMusd(improvementAmount)} MUSD returned to maker`);
        }
        console.log(`[Coordinator]   Remaining MUSD: ${formatMusd(remainingMusd)}`);
        console.log(`[Coordinator]   Partial fill: ${isPartialFill}`);
        console.log(`[Coordinator]   💸 YES is ${yesIsMaker ? 'MAKER' : 'TAKER'}: ${formatMusd(yesFee)} MUSD (${yesIsMaker ? '0.5%' : '1.5%'}) → ${feeWalletTokenAddr}`);

        // Get BCH for fees (auto-refill if needed)
        const bchUtxos = await provider.getUtxos(wallet.address);
        let feeUtxo = bchUtxos.find(u => u.satoshis >= 10000n && !u.token);

        if (!feeUtxo) {
          console.log(`[Coordinator] ⚠️ Market wallet low on BCH, auto-refilling...`);
          try {
            await fundMarketWallet(wallet, 50000n);
            const refreshedUtxos = await provider.getUtxos(wallet.address);
            feeUtxo = refreshedUtxos.find(u => u.satoshis >= 10000n && !u.token);
          } catch (err) {
            console.error('[Coordinator] BCH auto-refill failed:', err);
          }
        }

        if (!feeUtxo) {
          console.error(`[Coordinator] ❌ Market wallet needs BCH for fees — auto-refill failed`);
          return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
        }

        // Derive maker's regular address (for improvement refund)
        // The makerPkhBytes is from yesCovenant.makerPkh
        const yesMakerAddrResult = encodeCashAddress({
          prefix: 'bchtest',
          type: CashAddressType.p2pkhWithTokens,
          payload: makerPkhBytes,
        });
        const yesMakerAddr = typeof yesMakerAddrResult === 'string'
          ? yesMakerAddrResult
          : (yesMakerAddrResult as any).address;

        // Build fill transaction using new TransactionBuilder API
        // Pass effectivePrice and isMaker to the fill function
        const yesIsMakerBigInt = yesIsMaker ? 1n : 0n;
        let fillTx = new TransactionBuilder({ provider })
          .addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount, effectivePrice, yesIsMakerBigInt))
          .addInput(yesTokenUtxo, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo, sigTemplate.unlockP2PKH());

        // Use MUSD category directly from covenant UTXO (same format as provider returns)
        const musdCategory = covenantUtxo.token!.category;

        // Build outputs based on full vs partial fill and price improvement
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
            // Output 2: MUSD to market wallet (effective - taker fee)
            .addOutput({
              to: wallet.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: marketWalletMusd,
              },
            })
            // Output 3: Fee to fee wallet (single maker or taker fee)
            .addOutput({
              to: feeWalletTokenAddr,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: yesFee,
              },
            });

          // Output 4: Price improvement to maker (if any)
          if (hasImprovement) {
            fillTx = fillTx.addOutput({
              to: yesMakerAddr,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: improvementAmount,
              },
            });
          }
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
            // Output 1: MUSD to market wallet (effective - taker fee)
            .addOutput({
              to: wallet.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: marketWalletMusd,
              },
            })
            // Output 2: Fee to fee wallet (single maker or taker fee)
            .addOutput({
              to: feeWalletTokenAddr,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: yesFee,
              },
            });

          // Output 3: Price improvement to maker (if any)
          if (hasImprovement) {
            fillTx = fillTx.addOutput({
              to: yesMakerAddr,
              amount: 1000n,
              token: {
                category: musdCategory,
                amount: improvementAmount,
              },
            });
          }
        }

        // Handle YES token change if we have more than needed
        const yesTokenChange = yesTokenUtxo.token!.amount - tokenAmount;
        if (yesTokenChange > 0n) {
          fillTx = fillTx.addOutput({
            to: wallet.tokenAddress,
            amount: 1000n,
            token: {
              category: yesTokenUtxo.token!.category,
              amount: yesTokenChange,
            },
          });
        }

        // Calculate BCH change manually (no automatic change in TransactionBuilder)
        const totalBchIn = covenantUtxo.satoshis + yesTokenUtxo.satoshis + feeUtxo.satoshis;
        // Count outputs: base outputs + fee output + optional improvement + optional token change
        let numOutputs = isPartialFill ? 4 : 3;  // Base: partial=covenant+tokens+musd+fees, full=tokens+musd+fees
        if (hasImprovement) numOutputs++;        // Price improvement output
        if (yesTokenChange > 0n) numOutputs++;   // Token change output
        const bchInOutputs = BigInt(numOutputs) * 1000n;
        const estimatedFee = 2000n;
        const bchChange = totalBchIn - bchInOutputs - estimatedFee;

        // Validate BCH is sufficient
        if (bchChange < 0n) {
          throw new Error(`Insufficient BCH in inputs for YES fill: need ${bchInOutputs + estimatedFee} sats, have ${totalBchIn} sats`);
        }
        if (bchChange > 546n) {
          fillTx = fillTx.addOutput({ to: wallet.address, amount: bchChange });
        }

        const yesResult = await fillTx.send();
        yesTxid = typeof yesResult === 'string' ? yesResult : yesResult.txid;
        musdCollected += effectiveMusdAmount;

        console.log(`[Coordinator] ✅ YES BuyOrder filled: ${yesTxid}`);
        console.log(`[Coordinator]   MUSD collected: ${formatMusd(effectiveMusdAmount)}`);

        // Handle partial fill notification or dust sweep
        if (isPartialFill && yesCovenant.orderId) {
          // Check if remaining MUSD is unfillable dust (< cost of 1 share + min fee)
          const oneShareMusd = (100000n * pricePerToken) / 10000000n;
          const oneShareWithFee = oneShareMusd + (oneShareMusd * BigInt(TRADING_FEES.makerFeeBps)) / 10000n;
          const isDustPartialFill = remainingMusd < oneShareWithFee;

          if (isDustPartialFill) {
            console.log(`[Coordinator]   🧹 Dust partial fill: ${formatMusd(remainingMusd)} MUSD remaining — sweeping back to buyer`);
            try {
              const sweepTxid = await sweepDustCovenant(buyOrderContract, yesTxid, remainingMusd, yesBuyerTokenAddr, wallet);
              if (sweepTxid) {
                console.log(`[Coordinator]   🧹 Swept ${formatMusd(remainingMusd)} MUSD → buyer: ${sweepTxid}`);
              } else {
                // No BCH for sweep — fall back to partial fill notification
                await notifyOrderbookPartialFill(yesCovenant.orderId, yesTxid, 0, tokenAmount.toString());
              }
            } catch (sweepErr: any) {
              console.error(`[Coordinator]   ⚠️ Dust sweep failed: ${sweepErr.message}`);
              await notifyOrderbookPartialFill(yesCovenant.orderId, yesTxid, 0, tokenAmount.toString());
            }
          } else {
            await notifyOrderbookPartialFill(yesCovenant.orderId, yesTxid, 0, tokenAmount.toString());
          }
        }
      }
    } else {
      // No covenant - direct token send (legacy/fallback mode)
      console.log(`[Coordinator] Sending YES tokens directly (no covenant)...`);

      const bchUtxos = await provider.getUtxos(wallet.address);
      const feeUtxo = bchUtxos.find(u => u.satoshis >= 5000n && !u.token);

      if (!feeUtxo) {
        return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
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
          to: wallet.tokenAddress,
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
        yesTx = yesTx.addOutput({ to: wallet.address, amount: yesBchChange });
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
      // Use the passed tokenCategory if available (most accurate), otherwise fallback to market's category
      // The passed tokenCategory is in LE hex format (same as storedMarket.noCategory)
      const noMakerPkhBytes = hexToBin(noCovenant.makerPkh);
      const noActualTokenCategory = noCovenant.tokenCategory || storedMarket.noCategory!;
      console.log(`[Coordinator]   Using tokenCategory: ${noActualTokenCategory} (passed: ${!!noCovenant.tokenCategory})`);
      const noTokenCategoryBytes = hexToBin(noActualTokenCategory);
      const noPricePerToken = BigInt(noCovenant.price);
      const noMakerTokenPkhBytes = noMakerPkhBytes;
      const noMusdCategoryBytes = getMusdCategoryBytes();
      const noWalletPkhBytes = wallet.publicKeyHash;

      const noFeeRecipientPkhBytes = getFeeWalletPkhBytes();
      const buyOrderContract = new Contract(
        BuyOrderArtifact,
        [
          noMakerPkhBytes,
          noTokenCategoryBytes,
          noPricePerToken,
          noMakerTokenPkhBytes,
          noMusdCategoryBytes,
          noWalletPkhBytes,
          noFeeRecipientPkhBytes,
          BigInt(TRADING_FEES.makerFeeBps),
          BigInt(TRADING_FEES.takerFeeBps),
        ],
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
      // First try exact txid:vout match at the PASSED covenant address (most reliable)
      // The passed address is the actual address where the covenant was created
      const noStoredCovenantAddress = noCovenant.address || buyOrderContract.address;
      console.log(`[Coordinator]   Looking for UTXO at stored covenant address: ${noStoredCovenantAddress}`);
      console.log(`[Coordinator]   Reconstructed contract address: ${buyOrderContract.address}`);

      let covenantUtxos = await provider.getUtxos(noStoredCovenantAddress);
      let covenantUtxo = covenantUtxos.find(u =>
        u.txid === noCovenant.lockTxid &&
        u.vout === noCovenant.lockVout
      );

      // If not found at stored address, try reconstructed address (fallback)
      if (!covenantUtxo && noStoredCovenantAddress !== buyOrderContract.address) {
        console.log(`[Coordinator]   UTXO not found at stored address, trying reconstructed address...`);
        covenantUtxos = await provider.getUtxos(buyOrderContract.address);
        covenantUtxo = covenantUtxos.find(u =>
          u.txid === noCovenant.lockTxid &&
          u.vout === noCovenant.lockVout
        );
      }

      // If still not found by exact match, look for any MUSD UTXO with sufficient amount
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
        console.log(`[Coordinator] ⚠️ NO covenant UTXO not found at ${noStoredCovenantAddress}, falling back to direct send`);
        // Fall back to direct send
        const bchUtxos2 = await provider.getUtxos(wallet.address);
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
        const walletTokens2 = await provider.getUtxos(wallet.tokenAddress);
        const noTokenUtxo2 = walletTokens2.find(u =>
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
            to: wallet.tokenAddress,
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
          noTx = noTx.addOutput({ to: wallet.address, amount: noBchChange });
        }

        const noResult = await noTx.send();
        noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
      } else {
        // Fill the NO BuyOrder covenant with price improvement support
        const covenantMusd = covenantUtxo.token?.amount || 0n;

        // Calculate limit MUSD (at maker's limit price)
        const noLimitMusdAmount = (tokenAmount * noPricePerToken) / 10000000n;

        // Calculate effective MUSD (from orderbook's price improvement calculation)
        const noEffectiveMusdAmount = noMusdAmount ? BigInt(noMusdAmount) : noLimitMusdAmount;

        // Calculate effective price from the effective MUSD amount
        const noEffectivePrice = tokenAmount > 0n ? (noEffectiveMusdAmount * 10000000n) / tokenAmount : noPricePerToken;

        // Price improvement = limit - effective (returned to maker)
        const noImprovementAmount = noLimitMusdAmount - noEffectiveMusdAmount;
        const noHasImprovement = noImprovementAmount > 0n;

        // Calculate single trading fee based on maker/taker status
        // Only ONE fee is charged per party - maker (0.5%) or taker (1.5%)
        //
        // IMPORTANT: Honor the locked fee type. If the covenant was locked with maker fee
        // buffer only (0.5%), we must fill as maker even if FIFO says it should be taker.
        const noTakerFeeRequired = calculateTakerFee(noEffectiveMusdAmount);
        const noCanSupportTakerFee = covenantMusd >= noLimitMusdAmount + noTakerFeeRequired;
        const noIsMaker = noCanSupportTakerFee ? (noMakerOrTaker === 'maker') : true;

        if (!noCanSupportTakerFee && noMakerOrTaker === 'taker') {
          console.log(`[Coordinator]   ⚠️ NO covenant can only support maker fee, forcing maker status (race condition)`);
        }

        const noFee = noIsMaker
          ? calculateMakerFee(noLimitMusdAmount)
          : calculateTakerFee(noEffectiveMusdAmount);

        // Remaining MUSD for covenant continuation
        // Must deduct both the trade value AND the fee for this fill
        const remainingMusd = covenantMusd - noLimitMusdAmount - noFee;
        const isPartialFill = remainingMusd > 0n;

        // MUSD to market wallet = full effective amount (fee comes from covenant buffer)
        const noMarketWalletMusd = noEffectiveMusdAmount;
        const feeWalletTokenAddr2 = getFeeWalletTokenAddress();

        console.log(`[Coordinator]   Covenant MUSD: ${formatMusd(covenantMusd)}`);
        console.log(`[Coordinator]   Fill amount: ${tokenAmount} tokens`);
        console.log(`[Coordinator]   Limit price (PRICE_SCALE): ${noPricePerToken}`);
        console.log(`[Coordinator]   Effective price (PRICE_SCALE): ${noEffectivePrice}`);
        console.log(`[Coordinator]   Limit MUSD: ${formatMusd(noLimitMusdAmount)}`);
        console.log(`[Coordinator]   Effective MUSD to collect: ${formatMusd(noEffectiveMusdAmount)}`);
        if (noHasImprovement) {
          console.log(`[Coordinator]   💰 Price improvement: ${formatMusd(noImprovementAmount)} MUSD returned to maker`);
        }
        console.log(`[Coordinator]   Remaining MUSD: ${formatMusd(remainingMusd)}`);
        console.log(`[Coordinator]   Partial fill: ${isPartialFill}`);
        console.log(`[Coordinator]   💸 NO is ${noIsMaker ? 'MAKER' : 'TAKER'}: ${formatMusd(noFee)} MUSD (${noIsMaker ? '0.5%' : '1.5%'}) → ${feeWalletTokenAddr2}`);

        // Refresh NO token UTXO (might have changed after YES tx)
        const walletTokens3 = await provider.getUtxos(wallet.tokenAddress);
        const noTokenUtxo2 = walletTokens3.find(u =>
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

        // Get BCH for fees (auto-refill if needed)
        const bchUtxos2 = await provider.getUtxos(wallet.address);
        let feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 10000n && !u.token);

        if (!feeUtxo2) {
          console.log(`[Coordinator] ⚠️ Market wallet low on BCH for NO fill, auto-refilling...`);
          try {
            await fundMarketWallet(wallet, 50000n);
            const refreshedUtxos2 = await provider.getUtxos(wallet.address);
            feeUtxo2 = refreshedUtxos2.find(u => u.satoshis >= 10000n && !u.token);
          } catch (err) {
            console.error('[Coordinator] BCH auto-refill failed:', err);
          }
        }

        if (!feeUtxo2) {
          console.error(`[Coordinator] ❌ Market wallet needs BCH for NO fill — auto-refill failed`);
          return c.json({
            success: true,
            partial: true,
            yesTxid,
            musdCollected: musdCollected.toString(),
            error: 'Could not send NO tokens - no fee UTXO available',
          });
        }

        // Derive NO maker's address (for improvement refund)
        const noMakerAddrResult = encodeCashAddress({
          prefix: 'bchtest',
          type: CashAddressType.p2pkhWithTokens,
          payload: noMakerPkhBytes,
        });
        const noMakerAddr = typeof noMakerAddrResult === 'string'
          ? noMakerAddrResult
          : (noMakerAddrResult as any).address;

        // Build fill transaction using new TransactionBuilder API
        // Pass effectivePrice and isMaker to the fill function
        const noIsMakerBigInt = noIsMaker ? 1n : 0n;
        let fillTx2 = new TransactionBuilder({ provider })
          .addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount, noEffectivePrice, noIsMakerBigInt))
          .addInput(noTokenUtxo2, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo2, sigTemplate.unlockP2PKH());

        // Use MUSD category directly from covenant UTXO (same format as provider returns)
        const musdCategory2 = covenantUtxo.token!.category;

        // Build outputs based on full vs partial fill and price improvement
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
            // Output 2: MUSD to market wallet (effective - taker fee)
            .addOutput({
              to: wallet.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noMarketWalletMusd,
              },
            })
            // Output 3: Fee to fee wallet (single maker or taker fee)
            .addOutput({
              to: feeWalletTokenAddr2,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noFee,
              },
            });

          // Output 4: Price improvement to maker (if any)
          if (noHasImprovement) {
            fillTx2 = fillTx2.addOutput({
              to: noMakerAddr,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noImprovementAmount,
              },
            });
          }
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
            // Output 1: MUSD to market wallet (effective - taker fee)
            .addOutput({
              to: wallet.tokenAddress,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noMarketWalletMusd,
              },
            })
            // Output 2: Fee to fee wallet (single maker or taker fee)
            .addOutput({
              to: feeWalletTokenAddr2,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noFee,
              },
            });

          // Output 3: Price improvement to maker (if any)
          if (noHasImprovement) {
            fillTx2 = fillTx2.addOutput({
              to: noMakerAddr,
              amount: 1000n,
              token: {
                category: musdCategory2,
                amount: noImprovementAmount,
              },
            });
          }
        }

        // Handle NO token change
        const noTokenChange = noTokenUtxo2.token!.amount - tokenAmount;
        if (noTokenChange > 0n) {
          fillTx2 = fillTx2.addOutput({
            to: wallet.tokenAddress,
            amount: 1000n,
            token: {
              category: noTokenUtxo2.token!.category,
              amount: noTokenChange,
            },
          });
        }

        // Calculate BCH change manually (account for extra improvement output if present)
        const totalBchIn = covenantUtxo.satoshis + noTokenUtxo2.satoshis + feeUtxo2.satoshis;
        // Count outputs: base outputs + fee output + optional improvement + optional token change
        let numOutputs = isPartialFill ? 4 : 3; // Base: partial=covenant+tokens+musd+fees, full=tokens+musd+fees
        if (noHasImprovement) numOutputs++; // Improvement output
        if (noTokenChange > 0n) numOutputs++; // Token change output
        const bchInOutputs = BigInt(numOutputs) * 1000n;
        const estimatedFee = 2000n;
        const bchChange = totalBchIn - bchInOutputs - estimatedFee;

        // Validate BCH is sufficient
        if (bchChange < 0n) {
          throw new Error(`Insufficient BCH in inputs for NO fill: need ${bchInOutputs + estimatedFee} sats, have ${totalBchIn} sats`);
        }
        if (bchChange > 546n) {
          fillTx2 = fillTx2.addOutput({ to: wallet.address, amount: bchChange });
        }

        const noResult = await fillTx2.send();
        noTxid = typeof noResult === 'string' ? noResult : noResult.txid;
        musdCollected += noEffectiveMusdAmount;

        console.log(`[Coordinator] ✅ NO BuyOrder filled: ${noTxid}`);
        console.log(`[Coordinator]   MUSD collected: ${formatMusd(noEffectiveMusdAmount)}`);

        // Handle partial fill notification or dust sweep
        if (isPartialFill && noCovenant.orderId) {
          // Check if remaining MUSD is unfillable dust (< cost of 1 share + min fee)
          const noOneShareMusd = (100000n * noPricePerToken) / 10000000n;
          const noOneShareWithFee = noOneShareMusd + (noOneShareMusd * BigInt(TRADING_FEES.makerFeeBps)) / 10000n;
          const noIsDustPartialFill = remainingMusd < noOneShareWithFee;

          if (noIsDustPartialFill) {
            console.log(`[Coordinator]   🧹 Dust partial fill: ${formatMusd(remainingMusd)} MUSD remaining — sweeping back to buyer`);
            try {
              const sweepTxid = await sweepDustCovenant(buyOrderContract, noTxid, remainingMusd, noBuyerTokenAddr, wallet);
              if (sweepTxid) {
                console.log(`[Coordinator]   🧹 Swept ${formatMusd(remainingMusd)} MUSD → buyer: ${sweepTxid}`);
              } else {
                // No BCH for sweep — fall back to partial fill notification
                await notifyOrderbookPartialFill(noCovenant.orderId, noTxid, 0, tokenAmount.toString());
              }
            } catch (sweepErr: any) {
              console.error(`[Coordinator]   ⚠️ Dust sweep failed: ${sweepErr.message}`);
              await notifyOrderbookPartialFill(noCovenant.orderId, noTxid, 0, tokenAmount.toString());
            }
          } else {
            await notifyOrderbookPartialFill(noCovenant.orderId, noTxid, 0, tokenAmount.toString());
          }
        }
      }
    } else {
      // No covenant - direct token send (legacy/fallback mode)
      console.log(`[Coordinator] Sending NO tokens directly (no covenant)...`);

      const bchUtxos2 = await provider.getUtxos(wallet.address);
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
      const walletTokens4 = await provider.getUtxos(wallet.tokenAddress);
      const noTokenUtxo2 = walletTokens4.find(u =>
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
          to: wallet.tokenAddress,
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
        noTx = noTx.addOutput({ to: wallet.address, amount: noBchChange });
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${yesTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Distribution failed:', error);
    return c.json({
      error: 'Distribution failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// SECONDARY MARKET FILL (BUY vs SELL on Same Token)
// =============================================================================

/**
 * Fill a secondary market match (BUY order matched with SELL order on same token)
 *
 * Two-TX coordinator-mediated fill:
 *   TX 1: Fill SellOrder — coordinator provides MUSD, gets tokens
 *   TX 2: Fill BuyOrder — coordinator provides tokens (from TX 1), gets MUSD back
 *
 * Coordinator is net-zero on both MUSD and tokens.
 *
 * Body: {
 *   amount: string,           // Token amount to fill
 *   executionPrice: string,   // Price in PRICE_SCALE
 *   musdAmount: string,       // MUSD amount for the trade
 *   buyerMakerOrTaker: 'maker' | 'taker',
 *   sellerMakerOrTaker: 'maker' | 'taker',
 *   buyCovenant: { lockTxid, lockVout, address, makerPkh, price, orderId, tokenCategory },
 *   sellCovenant: { lockTxid, lockVout, address, makerPkh, price, orderId, tokenCategory },
 * }
 */
marketActionRoutes.post('/:id/secondary-fill', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const {
      amount, executionPrice: execPriceStr, musdAmount: musdAmountStr,
      buyerMakerOrTaker, sellerMakerOrTaker,
      buyCovenant, sellCovenant,
    } = body;

    console.log(`\n[Coordinator] ========== SECONDARY FILL: Market ${id} ==========`);
    console.log(`[Coordinator]   Amount: ${amount} tokens`);
    console.log(`[Coordinator]   Execution price: ${execPriceStr}`);
    console.log(`[Coordinator]   MUSD amount: ${musdAmountStr}`);
    console.log(`[Coordinator]   Buyer: ${buyerMakerOrTaker}, Seller: ${sellerMakerOrTaker}`);

    // Get market wallet
    const wallet = getMarketWallet(id);
    if (!wallet) {
      return c.json({ error: `Market wallet not found for ${id}` }, 404);
    }

    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    const tokenAmount = BigInt(amount);
    const executionPrice = BigInt(execPriceStr);
    const musdAmount = BigInt(musdAmountStr);

    // Get shared config
    const musdCategoryBytes = getMusdCategoryBytes();
    const feeRecipientPkhBytes = getFeeWalletPkhBytes();
    const feeWalletTokenAddr = getFeeWalletTokenAddress();
    const walletPkhBytes = wallet.publicKeyHash;

    // =========================================================================
    // TX 1: Fill SellOrder — coordinator provides MUSD, gets tokens
    // =========================================================================
    console.log(`[Coordinator] --- TX 1: Filling SellOrder ---`);

    // Reconstruct SellOrder contract
    const sellerMakerPkhBytes = hexToBin(sellCovenant.makerPkh);
    const sellTokenCategoryBytes = hexToBin(sellCovenant.tokenCategory);
    const sellPricePerToken = BigInt(sellCovenant.price);

    const sellOrderContract = new Contract(
      SellOrderArtifact,
      [
        sellerMakerPkhBytes,        // makerPkh
        sellTokenCategoryBytes,     // tokenCategory
        sellPricePerToken,          // pricePerShare
        sellerMakerPkhBytes,        // makerMusdPkh (same as maker — MUSD goes back to seller)
        musdCategoryBytes,          // musdCategory
        walletPkhBytes,             // coordinatorPkh
        feeRecipientPkhBytes,       // feeRecipientPkh
        BigInt(TRADING_FEES.makerFeeBps),
        BigInt(TRADING_FEES.takerFeeBps),
      ],
      { provider },
    );

    console.log(`[Coordinator]   Reconstructed SellOrder at: ${sellOrderContract.address}`);

    // Find SellOrder covenant UTXO
    const storedSellAddr = sellCovenant.address || sellOrderContract.address;
    let sellCovenantUtxos = await provider.getUtxos(storedSellAddr);
    let sellCovenantUtxo = sellCovenantUtxos.find(u =>
      u.txid === sellCovenant.lockTxid && u.vout === sellCovenant.lockVout
    );

    if (!sellCovenantUtxo && storedSellAddr !== sellOrderContract.address) {
      sellCovenantUtxos = await provider.getUtxos(sellOrderContract.address);
      sellCovenantUtxo = sellCovenantUtxos.find(u =>
        u.txid === sellCovenant.lockTxid && u.vout === sellCovenant.lockVout
      );
    }

    if (!sellCovenantUtxo) {
      // Fallback: any token UTXO with sufficient tokens
      sellCovenantUtxo = sellCovenantUtxos.find(u =>
        u.token && !u.token.nft && u.token.amount >= tokenAmount
      );
    }

    if (!sellCovenantUtxo) {
      return c.json({ error: `SellOrder covenant UTXO not found at ${storedSellAddr}` }, 404);
    }

    console.log(`[Coordinator]   SellOrder UTXO: ${sellCovenantUtxo.txid}:${sellCovenantUtxo.vout} (${sellCovenantUtxo.token?.amount} tokens)`);

    // Find MUSD UTXO in market wallet (coordinator provides MUSD to fill the sell order)
    const walletTokenUtxos = await provider.getUtxos(wallet.tokenAddress);

    // Calculate how much MUSD the coordinator needs to provide
    // SellOrder.fill() requires input 1 to have >= tradeMusd (the trade value)
    // tradeMusd = (fillAmount * pricePerShare) / 10_000_000 — uses SELL order's embedded price
    const sellTradeMusd = (tokenAmount * sellPricePerToken) / 10_000_000n;

    const musdUtxo = walletTokenUtxos.find(u =>
      u.token?.category === MUSD_CATEGORY_TXID && u.token.amount >= sellTradeMusd
    );

    if (!musdUtxo) {
      return c.json({ error: `Insufficient MUSD in market wallet (need ${sellTradeMusd}, for sell fill)` }, 500);
    }

    console.log(`[Coordinator]   MUSD UTXO: ${musdUtxo.txid}:${musdUtxo.vout} (${musdUtxo.token?.amount} MUSD)`);

    // Get BCH fee UTXO (auto-refill if needed)
    let bchUtxos = await provider.getUtxos(wallet.address);
    let feeUtxo = bchUtxos.find(u => u.satoshis >= 10000n && !u.token);

    if (!feeUtxo) {
      console.log(`[Coordinator] ⚠️ Market wallet low on BCH, auto-refilling...`);
      try {
        await fundMarketWallet(wallet, 50000n);
        bchUtxos = await provider.getUtxos(wallet.address);
        feeUtxo = bchUtxos.find(u => u.satoshis >= 10000n && !u.token);
      } catch (err) {
        console.error('[Coordinator] BCH auto-refill failed:', err);
      }
    }

    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
    }

    // Calculate seller fee
    const sellerIsMaker = sellerMakerOrTaker === 'maker';
    const sellerIsMakerBigInt = sellerIsMaker ? 1n : 0n;
    const sellerFee = sellerIsMaker
      ? calculateMakerFee(sellTradeMusd)
      : calculateTakerFee(sellTradeMusd);

    // SellOrder.fill(): seller receives tradeMusd - feeForFill
    // feeForFill is computed inside the contract
    const sellerReceives = sellTradeMusd - sellerFee;
    const covenantTokens = sellCovenantUtxo.token?.amount || 0n;
    const remainingTokens = covenantTokens - tokenAmount;
    const isPartialSellFill = remainingTokens > 0n;

    console.log(`[Coordinator]   Sell trade MUSD: ${formatMusd(sellTradeMusd)}`);
    console.log(`[Coordinator]   Seller is ${sellerIsMaker ? 'MAKER' : 'TAKER'}: fee ${formatMusd(sellerFee)}`);
    console.log(`[Coordinator]   Seller receives: ${formatMusd(sellerReceives)} MUSD`);
    console.log(`[Coordinator]   Partial fill: ${isPartialSellFill} (${remainingTokens} tokens remaining)`);

    // Derive seller's MUSD address from makerMusdPkh (same as makerPkh for sell orders)
    const sellerMusdAddrResult = encodeCashAddress({
      prefix: 'bchtest',
      type: CashAddressType.p2pkhWithTokens,
      payload: sellerMakerPkhBytes,
    });
    const sellerMusdAddr = typeof sellerMusdAddrResult === 'string'
      ? sellerMusdAddrResult
      : (sellerMusdAddrResult as any).address;

    // Build TX 1: Fill SellOrder
    const tokenCategory = sellCovenantUtxo.token!.category;
    const musdCategory = musdUtxo.token!.category;

    let sellFillTx = new TransactionBuilder({ provider })
      .addInput(sellCovenantUtxo, sellOrderContract.unlock.fill(tokenAmount, sellerIsMakerBigInt))
      .addInput(musdUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH());

    if (isPartialSellFill) {
      // Partial fill: covenant continues
      sellFillTx = sellFillTx
        // Output 0: Covenant continues with remaining tokens
        .addOutput({
          to: sellOrderContract.tokenAddress,
          amount: 1000n,
          token: { category: tokenCategory, amount: remainingTokens },
        })
        // Output 1: MUSD to seller
        .addOutput({
          to: sellerMusdAddr,
          amount: 1000n,
          token: { category: musdCategory, amount: sellerReceives },
        })
        // Output 2: Tokens to coordinator (filler = input 1's locking bytecode)
        .addOutput({
          to: wallet.tokenAddress,
          amount: 1000n,
          token: { category: tokenCategory, amount: tokenAmount },
        })
        // Output 3: Fee to fee wallet
        .addOutput({
          to: feeWalletTokenAddr,
          amount: 1000n,
          token: { category: musdCategory, amount: sellerFee },
        });
    } else {
      // Full fill: covenant consumed
      sellFillTx = sellFillTx
        // Output 0: MUSD to seller
        .addOutput({
          to: sellerMusdAddr,
          amount: 1000n,
          token: { category: musdCategory, amount: sellerReceives },
        })
        // Output 1: Tokens to coordinator (filler = input 1's locking bytecode)
        .addOutput({
          to: wallet.tokenAddress,
          amount: 1000n,
          token: { category: tokenCategory, amount: tokenAmount },
        })
        // Output 2: Fee to fee wallet
        .addOutput({
          to: feeWalletTokenAddr,
          amount: 1000n,
          token: { category: musdCategory, amount: sellerFee },
        });
    }

    // MUSD change back to market wallet (coordinator had more MUSD than needed)
    const musdChange = musdUtxo.token!.amount - sellTradeMusd;
    if (musdChange > 0n) {
      sellFillTx = sellFillTx.addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: { category: musdCategory, amount: musdChange },
      });
    }

    // BCH change
    const sellNumOutputs = (isPartialSellFill ? 4 : 3) + (musdChange > 0n ? 1 : 0);
    const sellBchIn = sellCovenantUtxo.satoshis + musdUtxo.satoshis + feeUtxo.satoshis;
    const sellBchUsed = BigInt(sellNumOutputs) * 1000n + 2000n; // outputs + estimated miner fee
    const sellBchChange = sellBchIn - sellBchUsed;
    if (sellBchChange > 546n) {
      sellFillTx = sellFillTx.addOutput({ to: wallet.address, amount: sellBchChange });
    }

    const sellResult = await sellFillTx.send();
    const sellFillTxid = typeof sellResult === 'string' ? sellResult : sellResult.txid;

    console.log(`[Coordinator] ✅ TX 1 SellOrder filled: ${sellFillTxid}`);

    // Notify orderbook of partial sell fill if applicable
    if (isPartialSellFill && sellCovenant.orderId) {
      await notifyOrderbookPartialFill(sellCovenant.orderId, sellFillTxid, 0, tokenAmount.toString());
    }

    // Wait for mempool propagation before TX 2
    console.log(`[Coordinator]   Waiting 3s for mempool propagation...`);
    await new Promise(resolve => setTimeout(resolve, 3000));

    // =========================================================================
    // TX 2: Fill BuyOrder — coordinator provides tokens (from TX 1), gets MUSD
    // =========================================================================
    console.log(`[Coordinator] --- TX 2: Filling BuyOrder ---`);

    // Reconstruct BuyOrder contract
    const buyerMakerPkhBytes = hexToBin(buyCovenant.makerPkh);
    const buyTokenCategoryBytes = hexToBin(buyCovenant.tokenCategory);
    const buyPricePerToken = BigInt(buyCovenant.price);

    const buyOrderContract = new Contract(
      BuyOrderArtifact,
      [
        buyerMakerPkhBytes,         // makerPkh
        buyTokenCategoryBytes,      // tokenCategory
        buyPricePerToken,           // pricePerShare
        buyerMakerPkhBytes,         // makerTokenPkh (same as maker — tokens go to buyer)
        musdCategoryBytes,          // musdCategory
        walletPkhBytes,             // coordinatorPkh
        feeRecipientPkhBytes,       // feeRecipientPkh
        BigInt(TRADING_FEES.makerFeeBps),
        BigInt(TRADING_FEES.takerFeeBps),
      ],
      { provider },
    );

    console.log(`[Coordinator]   Reconstructed BuyOrder at: ${buyOrderContract.address}`);

    // Find BuyOrder covenant UTXO
    const storedBuyAddr = buyCovenant.address || buyOrderContract.address;
    let buyCovenantUtxos = await provider.getUtxos(storedBuyAddr);
    let buyCovenantUtxo = buyCovenantUtxos.find(u =>
      u.txid === buyCovenant.lockTxid && u.vout === buyCovenant.lockVout
    );

    if (!buyCovenantUtxo && storedBuyAddr !== buyOrderContract.address) {
      buyCovenantUtxos = await provider.getUtxos(buyOrderContract.address);
      buyCovenantUtxo = buyCovenantUtxos.find(u =>
        u.txid === buyCovenant.lockTxid && u.vout === buyCovenant.lockVout
      );
    }

    if (!buyCovenantUtxo) {
      // Fallback: any MUSD UTXO with sufficient amount
      const buyLimitMusd = (tokenAmount * buyPricePerToken) / 10_000_000n;
      buyCovenantUtxo = buyCovenantUtxos.find(u =>
        u.token?.category === MUSD_CATEGORY_TXID && u.token.amount >= buyLimitMusd
      );
    }

    if (!buyCovenantUtxo) {
      return c.json({ error: `BuyOrder covenant UTXO not found at ${storedBuyAddr}` }, 404);
    }

    console.log(`[Coordinator]   BuyOrder UTXO: ${buyCovenantUtxo.txid}:${buyCovenantUtxo.vout} (${buyCovenantUtxo.token?.amount} MUSD)`);

    // Find the tokens in market wallet (received from TX 1)
    const refreshedTokenUtxos = await provider.getUtxos(wallet.tokenAddress);
    // Need to find the token UTXO with the right category (matching the sell order's token)
    // Look for exact txid match from TX 1 first, then fallback to any matching token
    let tokenUtxo = refreshedTokenUtxos.find(u =>
      u.txid === sellFillTxid && u.token && u.token.category !== MUSD_CATEGORY_TXID && u.token.amount >= tokenAmount
    );
    if (!tokenUtxo) {
      // Fallback: any token UTXO with the right category and enough tokens
      // The token category from the sell covenant is in LE hex format
      const targetCategory = sellCovenant.tokenCategory;
      // Electrum returns categories in display (BE) format, but we stored LE
      // Need to reverse for comparison
      const targetCategoryBE = targetCategory.match(/../g)!.reverse().join('');
      tokenUtxo = refreshedTokenUtxos.find(u =>
        u.token && u.token.category === targetCategoryBE && u.token.amount >= tokenAmount
      );
    }

    if (!tokenUtxo) {
      return c.json({ error: `Token UTXO not found in market wallet after TX 1` }, 500);
    }

    console.log(`[Coordinator]   Token UTXO (from TX 1): ${tokenUtxo.txid}:${tokenUtxo.vout} (${tokenUtxo.token?.amount} tokens)`);

    // Get BCH fee UTXO for TX 2
    const bchUtxos2 = await provider.getUtxos(wallet.address);
    let feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 10000n && !u.token);

    if (!feeUtxo2) {
      console.log(`[Coordinator] ⚠️ Market wallet low on BCH for TX 2, auto-refilling...`);
      try {
        await fundMarketWallet(wallet, 50000n);
        const refreshedBch = await provider.getUtxos(wallet.address);
        feeUtxo2 = refreshedBch.find(u => u.satoshis >= 10000n && !u.token);
      } catch (err) {
        console.error('[Coordinator] BCH auto-refill failed for TX 2:', err);
      }
    }

    if (!feeUtxo2) {
      return c.json({ error: 'Market wallet needs BCH for TX 2 fees' }, 500);
    }

    // Calculate buyer fee and effective price
    const buyerIsMaker = buyerMakerOrTaker === 'maker';
    const buyerIsMakerBigInt = buyerIsMaker ? 1n : 0n;

    // BuyOrder.fill() uses effectivePrice for MUSD calculation
    // In secondary match, effectivePrice = executionPrice (the resting order's price)
    // effectivePrice must be <= pricePerShare (the buyer's limit price)
    const effectivePrice = executionPrice;

    const buyTradeMusd = (tokenAmount * effectivePrice) / 10_000_000n;
    const buyLimitMusd = (tokenAmount * buyPricePerToken) / 10_000_000n;

    // Honor locked fee type: if covenant was locked with maker fee, force maker
    const takerFeeRequired = calculateTakerFee(buyTradeMusd);
    const covenantMusd = buyCovenantUtxo.token?.amount || 0n;
    const canSupportTakerFee = covenantMusd >= buyLimitMusd + takerFeeRequired;
    const effectiveBuyerIsMaker = canSupportTakerFee ? buyerIsMaker : true;

    if (!canSupportTakerFee && !buyerIsMaker) {
      console.log(`[Coordinator]   ⚠️ BUY covenant can only support maker fee, forcing maker status`);
    }

    const effectiveBuyerIsMakerBigInt = effectiveBuyerIsMaker ? 1n : 0n;
    const buyerFee = effectiveBuyerIsMaker
      ? calculateMakerFee(buyLimitMusd)
      : calculateTakerFee(buyTradeMusd);

    const buyRemainingMusd = covenantMusd - buyLimitMusd - buyerFee;
    const isPartialBuyFill = buyRemainingMusd > 0n;
    const improvementAmount = buyLimitMusd - buyTradeMusd;
    const hasImprovement = improvementAmount > 0n;
    const marketWalletMusd = buyTradeMusd; // MUSD coordinator receives

    console.log(`[Coordinator]   Covenant MUSD: ${formatMusd(covenantMusd)}`);
    console.log(`[Coordinator]   Limit MUSD: ${formatMusd(buyLimitMusd)}, Effective MUSD: ${formatMusd(buyTradeMusd)}`);
    console.log(`[Coordinator]   Buyer is ${effectiveBuyerIsMaker ? 'MAKER' : 'TAKER'}: fee ${formatMusd(buyerFee)}`);
    if (hasImprovement) {
      console.log(`[Coordinator]   Price improvement: ${formatMusd(improvementAmount)} MUSD returned to buyer`);
    }
    console.log(`[Coordinator]   Partial fill: ${isPartialBuyFill}`);

    // Derive buyer's token address
    const buyerTokenAddrResult = encodeCashAddress({
      prefix: 'bchtest',
      type: CashAddressType.p2pkhWithTokens,
      payload: buyerMakerPkhBytes,
    });
    const buyerTokenAddr = typeof buyerTokenAddrResult === 'string'
      ? buyerTokenAddrResult
      : (buyerTokenAddrResult as any).address;

    // Derive buyer's regular address for improvement refund
    const buyerAddrResult = encodeCashAddress({
      prefix: 'bchtest',
      type: CashAddressType.p2pkhWithTokens,
      payload: buyerMakerPkhBytes,
    });
    const buyerAddr = typeof buyerAddrResult === 'string'
      ? buyerAddrResult
      : (buyerAddrResult as any).address;

    // Build TX 2: Fill BuyOrder (same pattern as distribute endpoint)
    const buyMusdCategory = buyCovenantUtxo.token!.category;

    let buyFillTx = new TransactionBuilder({ provider })
      .addInput(buyCovenantUtxo, buyOrderContract.unlock.fill(tokenAmount, effectivePrice, effectiveBuyerIsMakerBigInt))
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo2, sigTemplate.unlockP2PKH());

    if (isPartialBuyFill) {
      // Partial fill: covenant continues
      buyFillTx = buyFillTx
        // Output 0: Covenant continues with remaining MUSD
        .addOutput({
          to: buyOrderContract.tokenAddress,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: buyRemainingMusd },
        })
        // Output 1: Tokens to buyer
        .addOutput({
          to: buyerTokenAddr,
          amount: 1000n,
          token: { category: tokenUtxo.token!.category, amount: tokenAmount },
        })
        // Output 2: MUSD to coordinator (market wallet)
        .addOutput({
          to: wallet.tokenAddress,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: marketWalletMusd },
        })
        // Output 3: Fee to fee wallet
        .addOutput({
          to: feeWalletTokenAddr,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: buyerFee },
        });

      // Output 4: Price improvement to buyer (if any)
      if (hasImprovement) {
        buyFillTx = buyFillTx.addOutput({
          to: buyerAddr,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: improvementAmount },
        });
      }
    } else {
      // Full fill: covenant consumed
      buyFillTx = buyFillTx
        // Output 0: Tokens to buyer
        .addOutput({
          to: buyerTokenAddr,
          amount: 1000n,
          token: { category: tokenUtxo.token!.category, amount: tokenAmount },
        })
        // Output 1: MUSD to coordinator (market wallet)
        .addOutput({
          to: wallet.tokenAddress,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: marketWalletMusd },
        })
        // Output 2: Fee to fee wallet
        .addOutput({
          to: feeWalletTokenAddr,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: buyerFee },
        });

      // Output 3: Price improvement to buyer (if any)
      if (hasImprovement) {
        buyFillTx = buyFillTx.addOutput({
          to: buyerAddr,
          amount: 1000n,
          token: { category: buyMusdCategory, amount: improvementAmount },
        });
      }
    }

    // Token change (if coordinator got more tokens than needed)
    const tokenChange = tokenUtxo.token!.amount - tokenAmount;
    if (tokenChange > 0n) {
      buyFillTx = buyFillTx.addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: { category: tokenUtxo.token!.category, amount: tokenChange },
      });
    }

    // BCH change for TX 2
    let buyNumOutputs = isPartialBuyFill ? 4 : 3;
    if (hasImprovement) buyNumOutputs++;
    if (tokenChange > 0n) buyNumOutputs++;
    const buyBchIn = buyCovenantUtxo.satoshis + tokenUtxo.satoshis + feeUtxo2.satoshis;
    const buyBchUsed = BigInt(buyNumOutputs) * 1000n + 2000n;
    const buyBchChange = buyBchIn - buyBchUsed;
    if (buyBchChange > 546n) {
      buyFillTx = buyFillTx.addOutput({ to: wallet.address, amount: buyBchChange });
    }

    const buyResult = await buyFillTx.send();
    const buyFillTxid = typeof buyResult === 'string' ? buyResult : buyResult.txid;

    console.log(`[Coordinator] ✅ TX 2 BuyOrder filled: ${buyFillTxid}`);

    // Notify orderbook of partial buy fill if applicable
    if (isPartialBuyFill && buyCovenant.orderId) {
      await notifyOrderbookPartialFill(buyCovenant.orderId, buyFillTxid, 0, tokenAmount.toString());
    }

    console.log(`[Coordinator] ========== SECONDARY FILL COMPLETE ==========\n`);

    return c.json({
      sellFillTxid,
      buyFillTxid,
      amount: amount.toString(),
      executionPrice: execPriceStr,
      musdAmount: musdAmountStr,
    });

  } catch (error: any) {
    console.error('[Coordinator] Secondary fill failed:', error);
    return c.json({
      error: 'Secondary fill failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// MARKET RESOLUTION
// =============================================================================

/**
 * Resolve a market with oracle signature
 *
 * Uses the oracle wallet to sign the resolution message and submit
 * the transaction to the smart contract.
 *
 * Body: { outcome: 0 | 1 }  // 0 = NO wins, 1 = YES wins
 */
marketActionRoutes.post('/:id/resolve', async (c) => {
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${txid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Resolution failed:', error);
    return c.json({
      error: 'Market resolution failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN REDEMPTION
// =============================================================================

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
marketActionRoutes.post('/:id/redeem', async (c) => {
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${result.txid}`,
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
marketActionRoutes.post('/:id/prepare-redemption', async (c) => {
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

    // Calculate flat redemption fee (5% of gross payout)
    const { grossPayout, feeAmount, netPayout } = calculateRedemptionFee(redeemAmount);
    const musdPayoutAmount = netPayout;

    console.log(`[Coordinator] Redemption fee calculation:`);
    console.log(`  Gross payout: ${formatMusd(grossPayout)}`);
    console.log(`  Fee (${REDEMPTION_FEE.rate * 100}%): ${formatMusd(feeAmount)}`);
    console.log(`  Net payout: ${formatMusd(musdPayoutAmount)}`)

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Get wallet's MUSD for payout (may need multiple UTXOs if fragmented from fills)
    const walletTokenUtxos = await provider.getUtxos(wallet.tokenAddress);
    const allMusdUtxos = walletTokenUtxos.filter(u =>
      u.token?.category === MUSD_CATEGORY_TXID &&
      BigInt(u.token?.amount || 0) > 0n
    );

    // Collect enough MUSD UTXOs to cover the payout (largest first for efficiency)
    const sortedMusdUtxos = allMusdUtxos.sort((a, b) => {
      const aAmt = BigInt(a.token?.amount || 0);
      const bAmt = BigInt(b.token?.amount || 0);
      return bAmt > aAmt ? 1 : bAmt < aAmt ? -1 : 0;
    });

    const selectedMusdUtxos: typeof sortedMusdUtxos = [];
    let totalMusdAvailable = 0n;
    for (const utxo of sortedMusdUtxos) {
      selectedMusdUtxos.push(utxo);
      totalMusdAvailable += BigInt(utxo.token?.amount || 0);
      if (totalMusdAvailable >= musdPayoutAmount) break;
    }

    if (totalMusdAvailable < musdPayoutAmount) {
      return c.json({
        error: 'Insufficient MUSD',
        message: `Market wallet has ${formatMusd(totalMusdAvailable)} MUSD across ${allMusdUtxos.length} UTXOs, needs ${formatMusd(musdPayoutAmount)} for payout`,
      }, 500);
    }

    // Get wallet BCH for fees
    const walletBchUtxos = await provider.getUtxos(wallet.address);
    const feeUtxo = walletBchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
    }

    console.log(`[Coordinator] Building transaction...`);
    console.log(`  Contract UTXO: ${contractUtxo.txid}:${contractUtxo.vout}`);
    console.log(`  Token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout}`);
    console.log(`  MUSD UTXOs: ${selectedMusdUtxos.length} (total: ${formatMusd(totalMusdAvailable)})`);
    for (const mu of selectedMusdUtxos) {
      console.log(`    ${mu.txid}:${mu.vout} = ${formatMusd(BigInt(mu.token?.amount || 0))}`);
    }
    console.log(`  Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout}`);

    // Build transaction with placeholder for user's signature
    const walletSig = new SignatureTemplate(wallet.privateKey);
    const userPlaceholder = placeholderP2PKHUnlocker(userTokenAddr);

    const tokenAmount = BigInt(tokenUtxo.token?.amount || 0);
    const hasTokenChange = tokenAmount > redeemAmount;
    const musdChange = totalMusdAvailable - musdPayoutAmount;
    const hasMusdChange = musdChange > 0n;

    const tx = new TransactionBuilder({
      provider,
      allowImplicitFungibleTokenBurn: true,
    })
      // Input 0: Contract UTXO (state NFT) - covenant unlock
      .addInput(contractUtxo, contract.unlock.redeem(redeemAmount))
      // Input 1: User's tokens - PLACEHOLDER (user signs this in wallet)
      .addInput(tokenUtxo, userPlaceholder);

    // Inputs 2..N: Market wallet's MUSD (escrow) - may be multiple UTXOs
    for (const musdUtxo of selectedMusdUtxos) {
      tx.addInput(musdUtxo, walletSig.unlockP2PKH());
    }

    // Input N+1: Market wallet BCH for fees - wallet signs
    tx.addInput(feeUtxo, walletSig.unlockP2PKH());

    // Output 0: Contract continues (state NFT)
    tx.addOutput({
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
    });
    // Output 1: MUSD to user (must match input 1's lockingBytecode per contract)
    tx.addOutput({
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

    // Handle MUSD change back to market wallet
    if (hasMusdChange) {
      tx.addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdChange,
        },
      });
    }

    // Calculate BCH change
    let totalInputBch = feeUtxo.satoshis + contractUtxo.satoshis + tokenUtxo.satoshis;
    for (const musdUtxo of selectedMusdUtxos) {
      totalInputBch += musdUtxo.satoshis;
    }
    let totalOutputBch = 1000n + 800n;
    if (hasTokenChange) totalOutputBch += 1000n;
    if (hasMusdChange) totalOutputBch += 1000n;
    const fee = 3000n;
    const bchChange = totalInputBch - totalOutputBch - fee;

    if (bchChange > 546n) {
      tx.addOutput({ to: wallet.address, amount: bchChange });
    }

    // Generate WalletConnect transaction object
    const userPrompt = feeAmount > 0n
      ? `Redeem ${formatMusd(musdPayoutAmount)} MUSD (${formatMusd(feeAmount)} fee)`
      : `Redeem ${formatMusd(musdPayoutAmount)} MUSD from prediction market`;

    const wcTransactionObj = tx.generateWcTransactionObject({
      broadcast: true,
      userPrompt,
    });

    console.log(`[Coordinator] Transaction prepared for user signing`);

    // Return the transaction object (use stringify for BigInt serialization)
    // Include fee info for frontend display
    return c.json({
      success: true,
      marketId: id,
      wcTransactionObject: JSON.parse(stringify(wcTransactionObj)),
      musdAmount: musdPayoutAmount.toString(),
      userAddress: userTokenAddr,
      // Flat redemption fee info
      feeInfo: {
        grossPayout: grossPayout.toString(),
        feeAmount: feeAmount.toString(),
        feeRate: REDEMPTION_FEE.rate,
        netPayout: musdPayoutAmount.toString(),
      },
    });

  } catch (error: any) {
    console.error('[Coordinator] Prepare redemption failed:', error);
    return c.json({
      error: 'Failed to prepare redemption transaction',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN CONSOLIDATION (for batch redemption)
// =============================================================================

/**
 * Prepare a token consolidation transaction for user signing via WalletConnect
 *
 * When a user holds winning tokens across multiple UTXOs, they must consolidate
 * into a single UTXO before redemption (the contract only checks tx.inputs[1]).
 * The coordinator provides BCH for miner fees. User signs all token inputs.
 *
 * Body: {
 *   userAddress: string,                               // User's token address
 *   tokenUtxos: Array<{txid: string, vout: number, amount: string}>  // All winning token UTXOs
 * }
 *
 * Returns: WcTransactionObject for signTransaction via WalletConnect
 */
marketActionRoutes.post('/:id/prepare-consolidation', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { userAddress, tokenUtxos } = body;

    // Validate inputs
    if (!userAddress || !tokenUtxos || !Array.isArray(tokenUtxos) || tokenUtxos.length < 2) {
      return c.json({
        error: 'Missing required fields',
        required: ['userAddress', 'tokenUtxos (array with at least 2 UTXOs)'],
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

    console.log(`\n[Coordinator] Preparing token consolidation for market ${id}...`);
    console.log(`  User: ${userAddress}`);
    console.log(`  Token UTXOs: ${tokenUtxos.length}`);

    // Determine winning token category
    const winningOutcome = storedMarket.outcome;
    const winningCategory = winningOutcome === 'yes'
      ? storedMarket.yesCategoryTxid
      : storedMarket.noCategoryTxid;

    if (!winningCategory) {
      return c.json({ error: 'Winning token category not found' }, 500);
    }

    // Verify all UTXOs exist and belong to the user
    const userTokenAddr = toTokenAddress(userAddress);
    const allUserUtxos = await provider.getUtxos(userTokenAddr);

    const verifiedUtxos = [];
    let totalTokenAmount = 0n;

    for (const claimed of tokenUtxos) {
      const found = allUserUtxos.find(u =>
        u.txid === claimed.txid &&
        u.vout === claimed.vout &&
        u.token?.category === winningCategory
      );
      if (!found) {
        return c.json({
          error: `Token UTXO not found: ${claimed.txid}:${claimed.vout}`,
          message: 'Could not verify token UTXO in user wallet',
        }, 400);
      }
      verifiedUtxos.push(found);
      totalTokenAmount += BigInt(found.token!.amount);
    }

    console.log(`  Total tokens: ${totalTokenAmount}`);
    console.log(`  Winning category: ${winningCategory}`);

    // Get market wallet for BCH fee
    const wallet = getMarketWallet(id);
    const walletSig = new SignatureTemplate(wallet.privateKey);
    const walletBchUtxos = await provider.getUtxos(wallet.address);
    const feeUtxo = walletBchUtxos.find(u => u.satoshis >= 3000n && !u.token);

    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for consolidation fee' }, 500);
    }

    // Build consolidation TX
    const userPlaceholder = placeholderP2PKHUnlocker(userTokenAddr);
    const tx = new TransactionBuilder({ provider });

    // Add all user token UTXOs as inputs (user signs via WalletConnect)
    for (const utxo of verifiedUtxos) {
      tx.addInput(utxo, userPlaceholder);
    }

    // Add market wallet BCH for miner fee (coordinator signs)
    tx.addInput(feeUtxo, walletSig.unlockP2PKH());

    // Output 0: Consolidated tokens to user
    tx.addOutput({
      to: userTokenAddr,
      amount: 1000n,
      token: { category: winningCategory, amount: totalTokenAmount },
    });

    // BCH change back to market wallet
    // Total input BCH: sum of token UTXO dust + feeUtxo
    const tokenInputBch = verifiedUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
    const totalInputBch = tokenInputBch + feeUtxo.satoshis;
    const minerFee = 500n + BigInt(verifiedUtxos.length) * 200n; // scale fee with input count
    const bchChange = totalInputBch - 1000n - minerFee;

    if (bchChange > 546n) {
      tx.addOutput({ to: wallet.address, amount: bchChange });
    }

    const wcTransactionObj = tx.generateWcTransactionObject({
      broadcast: true,
      userPrompt: `Consolidate ${tokenUtxos.length} token UTXOs for redemption`,
    });

    console.log(`[Coordinator] Consolidation TX prepared for user signing`);

    return c.json({
      success: true,
      wcTransactionObject: JSON.parse(stringify(wcTransactionObj)),
      consolidatedAmount: totalTokenAmount.toString(),
      utxoCount: tokenUtxos.length,
    });

  } catch (error: any) {
    console.error('[Coordinator] Prepare consolidation failed:', error);
    return c.json({
      error: 'Failed to prepare consolidation transaction',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN TRANSFER
// =============================================================================

/**
 * Transfer existing tokens (for active markets only)
 *
 * This transfers tokens that coordinator already holds.
 * Does NOT mint new tokens.
 */
marketActionRoutes.post('/:id/transfer', async (c) => {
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

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Get wallet's token UTXOs
    const tokenUtxos = await provider.getUtxos(wallet.tokenAddress);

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
        message: 'Market wallet does not have enough tokens. Use /mint to create more.',
      }, 400);
    }

    // Get BCH UTXO for fees
    const bchUtxos = await provider.getUtxos(wallet.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);

    if (!feeUtxo) {
      return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
    }

    const sigTemplate = new SignatureTemplate(wallet.privateKey);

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
        to: wallet.tokenAddress,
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
      tx.addOutput({ to: wallet.address, amount: bchChange });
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
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${txid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Transfer failed:', error);
    return c.json({
      error: 'Token transfer failed',
      message: error.message,
    }, 500);
  }
});

// =============================================================================
// TOKEN SUPPLY
// =============================================================================

/**
 * Get coordinator's token balances for a market
 */
marketActionRoutes.get('/:id/supply', async (c) => {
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

    // Get the market-specific wallet (or fallback to global coordinator)
    const wallet = getMarketWallet(id);

    // Get wallet's token UTXOs
    const tokenUtxos = await provider.getUtxos(wallet.tokenAddress);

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
})
