/**
 * BCH Prediction Market - Settlement Service
 * 
 * Handles the settlement of matched orders on-chain.
 * 
 * Flow:
 * 1. Order book matches orders → creates PendingMatch
 * 2. Settlement service receives match notification
 * 3. Builds unsigned settlement transaction
 * 4. Both parties sign and broadcast
 * 5. Trade is recorded and order book updated
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory, MarketFactoryInstance } from '../sdk/MarketFactory.js';
import { Market, Order, OrderSide, OrderTokenType, OrderStatus } from '../sdk/types.js';
import { PendingMatch, Trade, MarketId, BookOrder } from './types.js';
import { orderBookManager } from './server.js';
import { broadcastTradeExecuted, broadcastOrderUpdate } from './websocket.js';

// =============================================================================
// Types
// =============================================================================

export interface Wallet {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;
  tokenAddress: string;
  signatureTemplate: any;
}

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
        market,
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

