/**
 * Broadcast Helper
 *
 * WebSocket broadcast functions for order book updates.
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
import { getOrderBookManager, getWsClients } from '../state.js';

// Re-export WsEventType enum value for use
const WsEventTypeValue = {
  OrderBookUpdate: 'orderbook_update',
  TradeExecuted: 'trade_executed',
  MatchPending: 'match_pending',
} as const;

export function broadcastOrderBookUpdate(marketId: MarketId, tokenType: OrderTokenType): void {
  const orderBookManager = getOrderBookManager();
  const market = orderBookManager.getMarket(marketId);
  if (!market) return;

  const snapshot = market.getSnapshot(tokenType, 20);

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
