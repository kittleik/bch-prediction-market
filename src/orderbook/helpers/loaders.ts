/**
 * Loader Helpers
 *
 * Functions for loading orders and markets from database on server startup.
 */

import { hexToBin } from '@bitauth/libauth';
import {
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
} from '../../sdk/types.js';
import type { BookOrder } from '../types.js';
import {
  getOrderBookManager,
  getPendingMarketOrders,
  getMarketStatus,
} from '../state.js';
import * as db from '../../db/index.js';

/**
 * Load pending orders from MongoDB on server startup
 */
export async function loadPendingOrdersFromDb(): Promise<void> {
  const pendingMarketOrders = getPendingMarketOrders();
  const marketStatus = getMarketStatus();

  try {
    console.log('[OrderBook] Loading pending orders from MongoDB...');

    const allOrders = await db.getAllPendingOrders();
    let totalOrders = 0;

    for (const [marketId, orders] of allOrders) {
      // Ensure market is registered
      if (!marketStatus.has(marketId)) {
        marketStatus.set(marketId, 'pending');
      }

      // Convert DB orders to BookOrders and add to in-memory map
      const pending = pendingMarketOrders.get(marketId) || { yesOrders: [], noOrders: [] };

      for (const order of orders.yesOrders) {
        const bookOrder: BookOrder = {
          id: order.id,
          marketId: order.market_id,
          maker: order.maker,
          makerPk: hexToBin(order.maker_pk),
          side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
          tokenCategory: '',
          tokenType: OrderTokenType.YES,
          amount: BigInt(order.amount),
          price: BigInt(order.price),
          nonce: BigInt(order.nonce),
          expiry: BigInt(order.expiry),
          signature: hexToBin(order.signature),
          status: OrderStatus.Open,
          filledAmount: BigInt(order.filled_amount),
          createdAt: new Date(order.created_at),
        };
        pending.yesOrders.push(bookOrder);
        totalOrders++;
      }

      for (const order of orders.noOrders) {
        const bookOrder: BookOrder = {
          id: order.id,
          marketId: order.market_id,
          maker: order.maker,
          makerPk: hexToBin(order.maker_pk),
          side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
          tokenCategory: '',
          tokenType: OrderTokenType.NO,
          amount: BigInt(order.amount),
          price: BigInt(order.price),
          nonce: BigInt(order.nonce),
          expiry: BigInt(order.expiry),
          signature: hexToBin(order.signature),
          status: OrderStatus.Open,
          filledAmount: BigInt(order.filled_amount),
          createdAt: new Date(order.created_at),
        };
        pending.noOrders.push(bookOrder);
        totalOrders++;
      }

      pendingMarketOrders.set(marketId, pending);
    }

    console.log(`[OrderBook] Loaded ${totalOrders} pending orders for ${allOrders.size} markets from MongoDB`);
  } catch (error) {
    console.error('[OrderBook] Failed to load pending orders from MongoDB:', error);
  }
}

/**
 * Load active markets from database on startup
 * This ensures markets are registered even if the coordinator hasn't re-registered them yet
 */
export async function loadActiveMarketsFromDb(): Promise<void> {
  const orderBookManager = getOrderBookManager();
  const marketStatus = getMarketStatus();

  try {
    console.log('[OrderBook] Loading active markets from MongoDB...');

    const allMarkets = await db.getAllMarketsFromDb();
    let activeCount = 0;

    for (const market of allMarkets) {
      // Only register markets that have token categories (indicating they're active)
      if (market.yes_category && market.no_category && market.status === 'active') {
        // Register with order book manager
        orderBookManager.registerMarket(
          market.id,
          market.contract_address || '',
          market.yes_category,
          market.no_category,
        );

        // Set status as active
        marketStatus.set(market.id, 'active');
        activeCount++;

        console.log(`[OrderBook] Registered active market: ${market.id}`);
      }
    }

    console.log(`[OrderBook] Loaded ${activeCount} active markets from MongoDB`);
  } catch (error) {
    console.error('[OrderBook] Failed to load active markets from MongoDB:', error);
  }
}

/**
 * Load covenant-locked orders from database into in-memory order book
 * This ensures the orderbook endpoint returns orders that were locked before restart
 */
export async function loadLockedOrdersIntoOrderBook(): Promise<void> {
  const orderBookManager = getOrderBookManager();

  try {
    console.log('[OrderBook] Loading covenant-locked orders into order book...');

    // Get all active markets
    const allMarkets = await db.getAllMarketsFromDb();
    console.log(`[OrderBook] Found ${allMarkets.length} total markets in DB`);

    let totalOrders = 0;
    let activeMarketCount = 0;

    for (const market of allMarkets) {
      if (market.status !== 'active' || !market.yes_category || !market.no_category) {
        continue;
      }
      activeMarketCount++;

      // Get locked orders for this market
      const lockedOrders = await db.getLockedOrders(market.id);
      if (lockedOrders.length > 0) {
        console.log(`[OrderBook] Market ${market.id}: found ${lockedOrders.length} locked orders`);
      }

      for (const order of lockedOrders) {
        try {
          // Convert DB order to the format expected by orderBookManager.submitOrder
          // Use type assertion since Order doesn't have covenant fields but submitOrder spreads them
          const bookOrder = {
            maker: order.maker,
            makerPk: hexToBin(order.maker_pk),
            side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
            tokenCategory: order.token_type === 'yes' ? market.yes_category : market.no_category,
            tokenType: order.token_type === 'yes' ? OrderTokenType.YES : OrderTokenType.NO,
            amount: BigInt(order.amount) - BigInt(order.filled_amount), // Remaining amount
            price: BigInt(order.price),
            nonce: BigInt(order.nonce),
            expiry: BigInt(order.expiry),
            signature: hexToBin(order.signature),
            // Include covenant info (spread into BookOrder by submitOrder)
            lockTxid: order.lock_txid || undefined,
            lockVout: order.lock_vout ?? undefined,
            covenantAddress: order.covenant_address || undefined,
            covenantPrice: order.price, // Store price for covenant operations
            makerPkh: order.maker_pkh || undefined, // For covenant reconstruction
          } as Order;

          // Submit to order book manager (marketId is passed as first argument)
          orderBookManager.submitOrder(market.id, bookOrder);
          totalOrders++;

          console.log(`[OrderBook] Loaded order ${order.id}: ${order.side.toUpperCase()} ${order.token_type.toUpperCase()} @ ${order.price}`);
        } catch (err: any) {
          console.error(`[OrderBook] Failed to load order ${order.id}:`, err.message);
        }
      }
    }

    console.log(`[OrderBook] Loaded ${totalOrders} covenant-locked orders from ${activeMarketCount} active markets`);
  } catch (error) {
    console.error('[OrderBook] Failed to load locked orders:', error);
  }
}
