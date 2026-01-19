/**
 * Broadcast Helper
 *
 * WebSocket broadcast functions for order book updates.
 * Uses MongoDB as source of truth for orderbook data.
 */

import { OrderTokenType } from '../../sdk/types.js';
import type {
  MarketId,
  Trade,
  PendingMatch,
  WsEventType,
  WsOrderBookUpdate,
  WsTradeExecuted,
  WsMatchPending,
} from '../types.js';
import { getWsClients } from '../state.js';
import * as db from '../../db/index.js';

// Re-export WsEventType enum value for use
const WsEventTypeValue = {
  OrderBookUpdate: 'orderbook_update',
  TradeExecuted: 'trade_executed',
  MatchPending: 'match_pending',
} as const;

/**
 * Build orderbook snapshot from MongoDB orders
 */
async function buildSnapshotFromDb(marketId: MarketId, tokenType: OrderTokenType) {
  const allOrders = await db.getLockedOrders(marketId);
  const tokenTypeLC = tokenType === OrderTokenType.YES ? 'yes' : 'no';
  const orders = allOrders.filter(o => o.token_type === tokenTypeLC);

  const bidOrders = orders.filter(o => o.side === 'buy');
  const askOrders = orders.filter(o => o.side === 'sell');

  const aggregateLevels = (orderList: typeof orders, isBids: boolean) => {
    const levels: Map<string, { price: bigint; quantity: bigint; orderCount: number }> = new Map();

    for (const order of orderList) {
      const remaining = BigInt(order.amount) - BigInt(order.filled_amount);
      if (remaining <= 0n) continue;

      const priceKey = order.price;
      const existing = levels.get(priceKey);
      if (existing) {
        existing.quantity += remaining;
        existing.orderCount++;
      } else {
        levels.set(priceKey, {
          price: BigInt(order.price),
          quantity: remaining,
          orderCount: 1,
        });
      }
    }

    const sorted = Array.from(levels.values()).sort((a, b) => {
      const diff = isBids ? b.price - a.price : a.price - b.price;
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });

    return sorted.slice(0, 20);
  };

  return {
    bids: aggregateLevels(bidOrders, true),
    asks: aggregateLevels(askOrders, false),
  };
}

export async function broadcastOrderBookUpdate(marketId: MarketId, tokenType: OrderTokenType): Promise<void> {
  // Read from MongoDB (source of truth)
  const snapshot = await buildSnapshotFromDb(marketId, tokenType);

  const message: WsOrderBookUpdate = {
    type: WsEventTypeValue.OrderBookUpdate as any,
    payload: {
      marketId,
      tokenType,
      bids: snapshot.bids,
      asks: snapshot.asks,
    },
  };

  broadcastToSubscribers(`orderbook:${marketId}`, message);
}

export function broadcastTradeExecuted(trade: Trade): void {
  const message: WsTradeExecuted = {
    type: WsEventTypeValue.TradeExecuted as any,
    payload: trade,
  };

  broadcastToSubscribers(`trades:${trade.marketId}`, message);
}

export function broadcastMatchPending(match: PendingMatch): void {
  const message: WsMatchPending = {
    type: WsEventTypeValue.MatchPending as any,
    payload: match,
  };

  broadcastToSubscribers(`orders:${match.makerOrder.maker}`, message);
  broadcastToSubscribers(`orders:${match.takerOrder.maker}`, message);
}

export function broadcastToSubscribers(channel: string, message: any): void {
  const wsClients = getWsClients();
  for (const [clientId, client] of wsClients) {
    if (client.subscriptions.has(channel)) {
      try {
        client.ws.send(JSON.stringify(message));
      } catch (err) {
        console.error(`Failed to send to client ${clientId}:`, err);
      }
    }
  }
}
