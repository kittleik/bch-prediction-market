/**
 * BCH Prediction Market - Settlement Service
 * 
 * Handles the settlement of matched orders on-chain.
 * 
 * Flow for traditional matching:
 * 1. Order book matches orders → creates PendingMatch
 * 2. Settlement service receives match notification
 * 3. Builds unsigned settlement transaction
 * 4. Both parties sign and broadcast
 * 5. Trade is recorded and order book updated
 * 
 * Flow for covenant-based secondary trading:
 * 1. Seller locks tokens in SellOrder covenant
 * 2. Buyer locks BCH in BuyOrder covenant
 * 3. Settler (anyone) matches and executes atomic swap
 * 4. Tokens go to buyer, BCH goes to seller
 */

import { 
  ElectrumNetworkProvider, 
  Contract, 
  TransactionBuilder,
  SignatureTemplate,
  Utxo,
} from 'cashscript';
import { hash160, hexToBin, binToHex } from '@bitauth/libauth';
import { createMarketFactory, MarketFactoryInstance } from '../sdk/MarketFactory.js';
import { Market, Order, OrderSide, OrderTokenType, OrderStatus, ActiveMarket } from '../sdk/types.js';
import { PendingMatch, Trade, MarketId, BookOrder } from './types.js';
import { orderBookManager } from './server.js';
import { broadcastTradeExecuted, broadcastOrderUpdate } from './websocket.js';
import { Wallet } from '../../scripts/common.js';

// Import contract artifacts
import BuyOrderArtifact from '../../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../../artifacts/SellOrder.json' with { type: 'json' };
import { getMusdCategoryBytes } from '../config/musd.js';
import { getCoordinatorPkhBytes } from '../config/coordinator.js';
import { getFeeWalletPkhBytes } from '../config/feeWallet.js';
import { TRADING_FEES } from '../config/fees.js';

export interface SettlementConfig {
  network: 'mainnet' | 'chipnet';
  /** Coordinator wallet for facilitating settlements */
  coordinatorWallet?: Wallet;
}

export interface SettlementResult {
  success: boolean;
  txid?: string;
  error?: string;
  trade?: Trade;
}

// =============================================================================
// Settlement Service
// =============================================================================

export class SettlementService {
  private config: SettlementConfig;
  private provider: ElectrumNetworkProvider;
  private factories: Map<string, MarketFactoryInstance> = new Map();
  private markets: Map<MarketId, Market> = new Map();
  
  constructor(config: SettlementConfig) {
    this.config = config;
    this.provider = new ElectrumNetworkProvider(config.network);
  }
  
  /**
   * Register a market for settlement
   */
  registerMarket(marketId: MarketId, market: Market): void {
    this.markets.set(marketId, market);
  }
  
  /**
   * Create a factory for a specific wallet
   */
  private getFactory(wallet: Wallet): MarketFactoryInstance {
    const key = wallet.address;
    
    if (!this.factories.has(key)) {
      this.factories.set(key, createMarketFactory(this.config.network, wallet));
    }
    
    return this.factories.get(key)!;
  }
  
  /**
   * Execute settlement for a matched trade
   * 
   * Requires both seller and buyer wallets to sign the transaction.
   */
  async settleMatch(
    match: PendingMatch,
    sellerWallet: Wallet,
    buyerWallet: Wallet,
  ): Promise<SettlementResult> {
    console.log(`\n⏳ Settling match ${match.id}...`);
    console.log(`   Fill: ${match.fillAmount} tokens`);
    console.log(`   BCH: ${match.bchAmount} sats`);
    
    try {
      // Get the market
      const marketId = match.makerOrder.marketId;
      const market = this.markets.get(marketId);
      
      if (!market) {
        throw new Error(`Market not found: ${marketId}`);
      }
      
      // Determine seller and buyer from orders
      const sellOrder = match.makerOrder.side === OrderSide.Sell
        ? match.makerOrder
        : match.takerOrder;
      const buyOrder = match.makerOrder.side === OrderSide.Buy
        ? match.makerOrder
        : match.takerOrder;
      
      // Use the SDK's executeMatch method
      const sellerFactory = this.getFactory(sellerWallet);
      
      const tradeResult = await sellerFactory.executeMatch(
        market as unknown as ActiveMarket,
        {
          makerOrder: match.makerOrder as Order,
          takerOrder: match.takerOrder as Order,
          fillAmount: match.fillAmount,
          bchAmount: match.bchAmount,
          isPartialFill: false,
        },
        sellerWallet,
        buyerWallet,
      );
      
      console.log(`✅ Settlement TX: ${tradeResult.txid}`);
      
      // Record the trade in the order book
      const orderBook = orderBookManager.getMarket(marketId);
      let trade: Trade | undefined;
      
      if (orderBook) {
        trade = orderBook.recordTrade(match, tradeResult.txid);
        
        // Broadcast updates
        broadcastTradeExecuted(trade);
        
        // Update order statuses
        broadcastOrderUpdate(
          match.makerOrder.id,
          match.makerOrder.maker,
          tradeResult.makerOrder.status ?? OrderStatus.Filled,
          tradeResult.makerOrder.filledAmount ?? match.fillAmount,
          match.makerOrder.amount - (tradeResult.makerOrder.filledAmount ?? match.fillAmount),
        );
        
        broadcastOrderUpdate(
          match.takerOrder.id,
          match.takerOrder.maker,
          tradeResult.takerOrder.status ?? OrderStatus.Filled,
          tradeResult.takerOrder.filledAmount ?? match.fillAmount,
          match.takerOrder.amount - (tradeResult.takerOrder.filledAmount ?? match.fillAmount),
        );
      }
      
      return {
        success: true,
        txid: tradeResult.txid,
        trade,
      };
    } catch (err: any) {
      console.error(`❌ Settlement failed:`, err.message);
      
      return {
        success: false,
        error: err.message,
      };
    }
  }
  
  /**
   * Build an unsigned settlement transaction
   * 
   * Returns transaction hex that both parties need to sign.
   */
  async buildSettlementTx(
    match: PendingMatch,
    sellerTokenUtxo: { txid: string; vout: number },
    buyerBchUtxo: { txid: string; vout: number },
  ): Promise<{ txHex: string; sigHashAll: Uint8Array[] }> {
    // TODO: Implement raw transaction building for cases where
    // parties want to sign separately (e.g., via WalletConnect)
    throw new Error('Not implemented - use settleMatch() with both wallets');
  }
  
  /**
   * Get settlement status for a match
   */
  async getSettlementStatus(matchId: string): Promise<{
    status: 'pending' | 'settled' | 'expired' | 'not_found';
    txid?: string;
  }> {
    // Check pending matches
    const orderBook = orderBookManager.listMarkets();
    
    for (const marketId of orderBook) {
      const market = orderBookManager.getMarket(marketId);
      if (!market) continue;
      
      // Check recent trades for this match
      const trades = market.getRecentTrades(100);
      const trade = trades.find(t => t.makerOrderId === matchId || t.takerOrderId === matchId);
      
      if (trade && trade.txid) {
        return { status: 'settled', txid: trade.txid };
      }
    }
    
    return { status: 'not_found' };
  }
}

// =============================================================================
// Helper: Simple P2P Settlement
// =============================================================================

/**
 * Simple settlement for demo/testing where both wallets are available locally.
 * 
 * In production, this would be replaced by a more sophisticated flow:
 * 1. Server builds unsigned TX
 * 2. Maker signs via WalletConnect
 * 3. Taker signs via WalletConnect  
 * 4. Server broadcasts
 */
export async function settleMatchSimple(
  market: Market,
  match: PendingMatch,
  sellerWallet: Wallet,
  buyerWallet: Wallet,
  network: 'mainnet' | 'chipnet' = 'chipnet',
): Promise<SettlementResult> {
  const service = new SettlementService({ network });
  service.registerMarket(match.makerOrder.marketId, market);
  
  return service.settleMatch(match, sellerWallet, buyerWallet);
}

// =============================================================================
// Covenant-Based Settlement (Secondary Trading)
// =============================================================================

/**
 * Parameters for settling a covenant match
 */
export interface CovenantSettlementParams {
  /** Buy order covenant UTXO (contains BCH) */
  buyUtxo: Utxo;
  /** Sell order covenant UTXO (contains tokens) */
  sellUtxo: Utxo;
  /** Amount of tokens to trade */
  fillAmount: bigint;
  /** Price per token in satoshis */
  pricePerToken: bigint;
  /** Buyer's pubkey hash (receives tokens) */
  buyerPkh: Uint8Array;
  /** Buyer's token address */
  buyerTokenAddress: string;
  /** Seller's pubkey hash (receives BCH) */
  sellerPkh: Uint8Array;
  /** Seller's BCH address */
  sellerBchAddress: string;
  /** Token category ID */
  tokenCategory: Uint8Array;
}

/**
 * Covenant Settlement Service
 * 
 * Handles atomic swaps between BuyOrder and SellOrder covenants.
 */
export class CovenantSettlementService {
  private provider: ElectrumNetworkProvider;
  
  constructor(network: 'mainnet' | 'chipnet' = 'chipnet') {
    this.provider = new ElectrumNetworkProvider(network);
  }
  
  /**
   * Reconstruct a BuyOrder contract from order parameters
   * BuyOrder has 9 parameters including fee configuration
   */
  createBuyOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerTokenPkh: Uint8Array,
  ): Contract {
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();
    const feeRecipientPkh = getFeeWalletPkhBytes();
    return new Contract(
      BuyOrderArtifact,
      [
        makerPkh,
        tokenCategory,
        pricePerToken,
        makerTokenPkh,
        musdCategory,
        coordinatorPkh,
        feeRecipientPkh,
        BigInt(TRADING_FEES.makerFeeBps),
        BigInt(TRADING_FEES.takerFeeBps),
      ],
      { provider: this.provider },
    );
  }

  /**
   * Reconstruct a SellOrder contract from order parameters
   * SellOrder has 9 parameters including fee configuration
   */
  createSellOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerMusdPkh: Uint8Array,
  ): Contract {
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();
    const feeRecipientPkh = getFeeWalletPkhBytes();
    return new Contract(
      SellOrderArtifact,
      [
        makerPkh,
        tokenCategory,
        pricePerToken,
        makerMusdPkh,
        musdCategory,
        coordinatorPkh,
        feeRecipientPkh,
        BigInt(TRADING_FEES.makerFeeBps),
        BigInt(TRADING_FEES.takerFeeBps),
      ],
      { provider: this.provider },
    );
  }
  
  /**
   * Execute atomic settlement of covenant orders
   * 
   * This is a "settler" transaction - anyone can execute it.
   * The covenants ensure funds go to the correct parties.
   * 
   * Flow:
   * 1. Spend BuyOrder covenant (releases BCH)
   * 2. Spend SellOrder covenant (releases tokens)
   * 3. Tokens → buyer's token address
   * 4. BCH → seller's BCH address
   */
  async settleCovenantMatch(
    buyOrder: BookOrder,
    sellOrder: BookOrder,
    fillAmount: bigint,
  ): Promise<{ txid: string; bchAmount: bigint }> {
    console.log('\n=== Settling Covenant Match ===');
    console.log(`Fill amount: ${fillAmount} tokens`);
    console.log(`Buy order: ${buyOrder.id} @ ${buyOrder.price}`);
    console.log(`Sell order: ${sellOrder.id} @ ${sellOrder.price}`);
    
    // Use sell order's price for execution
    const pricePerToken = sellOrder.price;
    const bchAmount = fillAmount * pricePerToken;
    
    console.log(`BCH amount: ${bchAmount} sats`);
    
    // Get UTXOs
    if (!buyOrder.covenantAddress || !buyOrder.lockTxid || buyOrder.lockVout === undefined) {
      throw new Error('Buy order missing covenant info');
    }
    if (!sellOrder.covenantAddress || !sellOrder.lockTxid || sellOrder.lockVout === undefined) {
      throw new Error('Sell order missing covenant info');
    }
    
    const buyUtxos = await this.provider.getUtxos(buyOrder.covenantAddress);
    const buyUtxo = buyUtxos.find(u => u.txid === buyOrder.lockTxid && u.vout === buyOrder.lockVout);
    
    if (!buyUtxo) {
      throw new Error(`Buy covenant UTXO not found: ${buyOrder.lockTxid}:${buyOrder.lockVout}`);
    }
    
    const sellUtxos = await this.provider.getUtxos(sellOrder.covenantAddress);
    const sellUtxo = sellUtxos.find(u => u.txid === sellOrder.lockTxid && u.vout === sellOrder.lockVout);
    
    if (!sellUtxo) {
      throw new Error(`Sell covenant UTXO not found: ${sellOrder.lockTxid}:${sellOrder.lockVout}`);
    }
    
    if (!sellUtxo.token) {
      throw new Error('Sell covenant has no tokens');
    }
    
    // Derive pubkey hashes
    const buyerPkh = hash160(buyOrder.makerPk);
    const sellerPkh = hash160(sellOrder.makerPk);
    const tokenCategory = hexToBin(sellUtxo.token.category);
    
    // Create contracts
    const buyContract = this.createBuyOrderContract(
      buyerPkh,
      tokenCategory,
      buyOrder.price,
      buyerPkh, // Same pkh for token address
    );
    
    const sellContract = this.createSellOrderContract(
      sellerPkh,
      tokenCategory,
      sellOrder.price,
      sellerPkh, // Same pkh for BCH address
    );
    
    // Build the atomic swap transaction
    // This uses both covenant's fill() functions in a single TX
    const tx = new TransactionBuilder({ provider: this.provider });

    // For settlement, use the buyer's limit price as the effective price
    // (no price improvement in direct settlement - both parties get their limit prices)
    const effectivePrice = buyOrder.price;

    // Input 0: Buy order covenant (releases BCH) - requires effectivePrice
    tx.addInput(buyUtxo, buyContract.unlock.fill(fillAmount, effectivePrice));

    // Input 1: Sell order covenant (releases tokens) - no effectivePrice needed
    tx.addInput(sellUtxo, sellContract.unlock.fill(fillAmount));
    
    // Calculate outputs
    const buyRemainingBch = buyUtxo.satoshis - bchAmount;
    const sellRemainingTokens = sellUtxo.token.amount - fillAmount;
    
    // Output 0: BCH to seller
    tx.addOutput({
      to: sellOrder.maker, // Seller's address
      amount: bchAmount - 500n, // Minus fee contribution
    });
    
    // Output 1: Tokens to buyer
    tx.addOutput({
      to: buyOrder.maker, // Buyer's token address
      amount: 546n, // Dust for token output
      token: {
        category: sellUtxo.token.category,
        amount: fillAmount,
      },
    });
    
    // Output 2: Remaining BCH to buy covenant (if partial fill)
    if (buyRemainingBch > 1000n) {
      tx.addOutput({
        to: buyContract.address,
        amount: buyRemainingBch - 500n,
      });
    }
    
    // Output 3: Remaining tokens to sell covenant (if partial fill)
    if (sellRemainingTokens > 0n) {
      tx.addOutput({
        to: sellContract.tokenAddress,
        amount: 1000n,
        token: {
          category: sellUtxo.token.category,
          amount: sellRemainingTokens,
        },
      });
    }
    
    // Remaining BCH from sell covenant (dust)
    const sellRemainingBch = sellUtxo.satoshis - 1000n - 500n;
    if (sellRemainingBch > 546n) {
      // Send dust back to seller or contract
      tx.addOutput({
        to: sellOrder.maker,
        amount: sellRemainingBch,
      });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Settlement TX: ${txid}`);
    console.log('=== Settlement Complete ===\n');
    
    return { txid, bchAmount };
  }
  
  /**
   * Get all covenant UTXOs for an order
   */
  async getCovenantUtxo(
    covenantAddress: string,
    lockTxid: string,
    lockVout: number,
  ): Promise<Utxo | null> {
    const utxos = await this.provider.getUtxos(covenantAddress);
    return utxos.find(u => u.txid === lockTxid && u.vout === lockVout) || null;
  }
}

