/**
 * Activation Helper
 *
 * Functions for triggering market activation and migrating pending orders.
 */

import type { BookOrder } from '../types.js';
import {
  getOrderBookManager,
  getPendingMarketOrders,
  getMarketStatus,
  COORDINATOR_URL,
} from '../state.js';
import * as db from '../../db/index.js';

/**
 * Trigger market activation via coordinator
 */
export async function triggerMarketActivation(
  marketId: string,
  yesOrder: BookOrder,
  noOrder: BookOrder,
): Promise<{
  success: boolean;
  error?: string;
  txid?: string;
  market?: { yesCategory: string; noCategory: string; contractAddress: string };
}> {
  const orderBookManager = getOrderBookManager();
  const marketStatus = getMarketStatus();

  try {
    console.log(`[OrderBook] Calling coordinator to activate market ${marketId}`);

    // Calculate MUSD amounts for collateral:
    // - amount is in TOKEN_SCALE units (100,000 = 1 token)
    // - price is in PRICE_SCALE units (100,000,000 = $1.00)
    // - musdAmount is in raw MUSD units (1,000,000 = 1 MUSD = $1.00)
    //
    // Formula: musdAmount = tokens × price_usd × MUSD_per_dollar
    //        = (amount/TOKEN_SCALE) × (price/PRICE_SCALE) × MUSD_SCALE
    //        = amount × price × MUSD_SCALE / (TOKEN_SCALE × PRICE_SCALE)
    //        = amount × price / 10,000,000,000
    const TOKEN_SCALE = 100000n;
    const PRICE_SCALE = 100000000n;
    const MUSD_SCALE = 1000000n; // 6 decimals: 1,000,000 = 1 MUSD
    const DIVISOR = (TOKEN_SCALE * PRICE_SCALE) / MUSD_SCALE; // 10,000,000,000

    const yesMusdAmount = (yesOrder.amount * yesOrder.price) / DIVISOR;
    const noMusdAmount = (noOrder.amount * noOrder.price) / DIVISOR;

    const yesTokens = yesOrder.amount / TOKEN_SCALE;
    const noTokens = noOrder.amount / TOKEN_SCALE;
    const yesPriceUsd = Number(yesOrder.price) / Number(PRICE_SCALE);
    const noPriceUsd = Number(noOrder.price) / Number(PRICE_SCALE);
    const yesUsdTotal = Number(yesTokens) * yesPriceUsd;
    const noUsdTotal = Number(noTokens) * noPriceUsd;

    console.log(`[OrderBook] YES order: ${yesTokens} tokens @ $${yesPriceUsd.toFixed(2)} = $${yesUsdTotal.toFixed(2)} USD = ${yesMusdAmount} raw MUSD (${Number(yesMusdAmount) / 1000000} MUSD)`);
    console.log(`[OrderBook] NO order: ${noTokens} tokens @ $${noPriceUsd.toFixed(2)} = $${noUsdTotal.toFixed(2)} USD = ${noMusdAmount} raw MUSD (${Number(noMusdAmount) / 1000000} MUSD)`);
    console.log(`[OrderBook] Total collateral: ${Number(yesMusdAmount + noMusdAmount) / 1000000} MUSD for ${yesTokens} tokens (1 MUSD per token)`);

    const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        yesOrder: {
          walletAddress: yesOrder.maker,
          tokenAddress: yesOrder.maker, // For demo, same address
          amount: yesOrder.amount.toString(),
          musdAmount: yesMusdAmount.toString(), // MUSD collateral in raw units
        },
        noOrder: {
          walletAddress: noOrder.maker,
          tokenAddress: noOrder.maker,
          amount: noOrder.amount.toString(),
          musdAmount: noMusdAmount.toString(), // MUSD collateral in raw units
        },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      console.error(`[OrderBook] Activation failed: ${error}`);
      return { success: false, error };
    }

    const result = await response.json();
    console.log(`[OrderBook] Market activated! TX: ${result.transactions?.genesis}`);

    // Update market status and register with order book
    marketStatus.set(marketId, 'active');

    if (result.market) {
      orderBookManager.registerMarket(
        marketId,
        result.market.contractAddress,
        result.market.yesCategory,
        result.market.noCategory,
      );

      // Update database: activate market and record initial trades
      await db.activateMarket(
        marketId,
        result.market.yesCategory,
        result.market.noCategory,
        result.market.contractAddress,
        yesPriceUsd,  // Last YES price
        noPriceUsd,   // Last NO price
      );

      // Record the initial trades - makers are buyers receiving tokens
      await db.recordTrade(
        marketId,
        'yes',
        yesPriceUsd,
        Number(yesTokens),
        yesOrder.maker,  // recipient = YES buyer
        yesOrder.maker,
        undefined,  // No taker for activation trade
        result.transactions?.genesis,
      );
      await db.recordTrade(
        marketId,
        'no',
        noPriceUsd,
        Number(noTokens),
        noOrder.maker,   // recipient = NO buyer
        noOrder.maker,
        undefined,
        result.transactions?.genesis,
      );
    }

    return {
      success: true,
      txid: result.transactions?.genesis,
      market: result.market ? {
        yesCategory: result.market.yesCategory,
        noCategory: result.market.noCategory,
        contractAddress: result.market.contractAddress,
      } : undefined,
    };
  } catch (err: any) {
    console.error(`[OrderBook] Activation error: ${err.message}`);
    return { success: false, error: err.message };
  }
}

/**
 * Migrate remaining pending orders to the active market's orderbook
 * This is called after market activation to move unfilled/partially filled orders
 */
export async function migrateRemainingOrdersToActiveMarket(
  marketId: string,
  pending: { yesOrders: BookOrder[]; noOrders: BookOrder[] },
  activatedMarket: { yesCategory: string; noCategory: string; contractAddress: string },
): Promise<void> {
  const orderBookManager = getOrderBookManager();
  const pendingMarketOrders = getPendingMarketOrders();

  console.log(`[OrderBook] Migrating remaining orders to active market ${marketId}...`);

  // Get the market from orderbook manager
  const market = orderBookManager.getMarket(marketId);
  if (!market) {
    console.log(`[OrderBook] Market not found in orderbook manager, skipping migration`);
    return;
  }

  let migratedCount = 0;

  // Migrate YES orders
  for (const order of pending.yesOrders) {
    const remaining = order.amount - (order.filledAmount || 0n);
    if (remaining <= 0n) continue;

    const migratedOrder: BookOrder = {
      ...order,
      tokenCategory: activatedMarket.yesCategory,
      amount: remaining,
      filledAmount: 0n, // Reset for active market
    };

    try {
      orderBookManager.submitOrder(marketId, migratedOrder);
      migratedCount++;
      console.log(`[OrderBook]   Migrated YES order ${order.id}: ${remaining} tokens @ ${order.price}`);
    } catch (err: any) {
      console.error(`[OrderBook]   Failed to migrate YES order ${order.id}: ${err.message}`);
    }
  }

  // Migrate NO orders
  for (const order of pending.noOrders) {
    const remaining = order.amount - (order.filledAmount || 0n);
    if (remaining <= 0n) continue;

    const migratedOrder: BookOrder = {
      ...order,
      tokenCategory: activatedMarket.noCategory,
      amount: remaining,
      filledAmount: 0n, // Reset for active market
    };

    try {
      orderBookManager.submitOrder(marketId, migratedOrder);
      migratedCount++;
      console.log(`[OrderBook]   Migrated NO order ${order.id}: ${remaining} tokens @ ${order.price}`);
    } catch (err: any) {
      console.error(`[OrderBook]   Failed to migrate NO order ${order.id}: ${err.message}`);
    }
  }

  // Clear pending orders for this market
  pendingMarketOrders.delete(marketId);

  console.log(`[OrderBook] Migrated ${migratedCount} orders to active market`);
}
