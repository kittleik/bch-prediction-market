/**
 * BCH Prediction Market - WebSocket Handler
 * 
 * Real-time updates for order book, trades, and orders.
 * Uses Bun's native WebSocket support.
 */

import {
  WsEventType,
  WsMessage,
  WsSubscribe,
  WsOrderBookUpdate,
  WsOrderUpdate,
  WsTradeExecuted,
  WsMatchPending,
  MarketId,
  Trade,
  PendingMatch,
  OrderBookLevel,
  bigIntToString,
} from './types.js';
import { OrderTokenType, OrderStatus } from '../sdk/types.js';
import { orderBookManager } from './server.js';

// =============================================================================
// Types
// =============================================================================

interface WebSocketClient {
  id: string;
  ws: any; // Bun WebSocket
  subscriptions: Set<string>;
  userAddress?: string;
}

// =============================================================================
// State
// =============================================================================

/** Connected clients */
const clients: Map<string, WebSocketClient> = new Map();

/** Generate unique client ID */
let clientIdCounter = 0;
function generateClientId(): string {
  return `ws-${++clientIdCounter}-${Date.now()}`;
}

// =============================================================================
// WebSocket Handlers
// =============================================================================

/**
 * Handle new WebSocket connection
 */
export function handleConnection(ws: any): string {
  const clientId = generateClientId();
  
  clients.set(clientId, {
    id: clientId,
    ws,
    subscriptions: new Set(),
  });
  
  console.log(`[WS] Client connected: ${clientId}`);
  
  // Send welcome message
  sendToClient(ws, {
    type: 'connected' as WsEventType,
    payload: { clientId },
  });
  
  return clientId;
}

/**
 * Handle WebSocket message
 */
export function handleMessage(clientId: string, message: string): void {
  const client = clients.get(clientId);
  if (!client) return;
  
  try {
    const msg = JSON.parse(message) as WsMessage;
    
    switch (msg.type) {
      case WsEventType.Subscribe:
        handleSubscribe(client, msg as WsSubscribe);
        break;
      case WsEventType.Unsubscribe:
        handleUnsubscribe(client, msg.payload as { channels: string[] });
        break;
      default:
        console.log(`[WS] Unknown message type: ${msg.type}`);
    }
  } catch (err) {
    console.error(`[WS] Failed to parse message from ${clientId}:`, err);
    sendToClient(client.ws, {
      type: WsEventType.Error,
      payload: { message: 'Invalid message format' },
    });
  }
}

/**
 * Handle WebSocket disconnect
 */
export function handleDisconnect(clientId: string): void {
  clients.delete(clientId);
  console.log(`[WS] Client disconnected: ${clientId}`);
}

/**
 * Handle subscribe request
 */
function handleSubscribe(client: WebSocketClient, msg: WsSubscribe): void {
  const { marketId, channels, userAddress } = msg.payload;
  
  if (userAddress) {
    client.userAddress = userAddress;
  }
  
  for (const channel of channels) {
    const fullChannel = channel === 'orders' && userAddress
      ? `${channel}:${userAddress}`
      : `${channel}:${marketId}`;
    
    client.subscriptions.add(fullChannel);
    console.log(`[WS] ${client.id} subscribed to ${fullChannel}`);
  }
  
  // Send current state
  if (channels.includes('orderbook')) {
    sendOrderBookSnapshot(client, marketId);
  }
}

/**
 * Handle unsubscribe request
 */
function handleUnsubscribe(client: WebSocketClient, payload: { channels: string[] }): void {
  for (const channel of payload.channels) {
    // Find and remove matching subscriptions
    for (const sub of client.subscriptions) {
      if (sub.startsWith(channel)) {
        client.subscriptions.delete(sub);
        console.log(`[WS] ${client.id} unsubscribed from ${sub}`);
      }
    }
  }
}

/**
 * Send order book snapshot to client
 */
function sendOrderBookSnapshot(client: WebSocketClient, marketId: MarketId): void {
  const market = orderBookManager.getMarket(marketId);
  if (!market) return;
  
  // Send YES order book
  const yesSnapshot = market.getSnapshot(OrderTokenType.YES);
  sendToClient(client.ws, {
    type: WsEventType.OrderBookUpdate,
    payload: {
      marketId,
      tokenType: OrderTokenType.YES,
      bids: serializeLevels(yesSnapshot.bids),
      asks: serializeLevels(yesSnapshot.asks),
    },
  });
  
  // Send NO order book
  const noSnapshot = market.getSnapshot(OrderTokenType.NO);
  sendToClient(client.ws, {
    type: WsEventType.OrderBookUpdate,
    payload: {
      marketId,
      tokenType: OrderTokenType.NO,
      bids: serializeLevels(noSnapshot.bids),
      asks: serializeLevels(noSnapshot.asks),
    },
  });
}

// =============================================================================
// Broadcast Functions
// =============================================================================

/**
 * Broadcast order book update
 */
export function broadcastOrderBookUpdate(
  marketId: MarketId,
  tokenType: OrderTokenType,
  bids: OrderBookLevel[],
  asks: OrderBookLevel[],
): void {
  const message: WsOrderBookUpdate = {
    type: WsEventType.OrderBookUpdate,
    payload: {
      marketId,
      tokenType,
      bids: serializeLevels(bids),
      asks: serializeLevels(asks),
    },
  };
  
  broadcast(`orderbook:${marketId}`, message);
}

/**
 * Broadcast order status update
 */
export function broadcastOrderUpdate(
  orderId: string,
  maker: string,
  status: OrderStatus,
  filledAmount: bigint,
  remainingAmount: bigint,
): void {
  const message: WsOrderUpdate = {
    type: WsEventType.OrderUpdate,
    payload: {
      orderId,
      status,
      filledAmount: bigIntToString(filledAmount),
      remainingAmount: bigIntToString(remainingAmount),
    },
  };
  
  broadcast(`orders:${maker}`, message);
}

/**
 * Broadcast trade executed
 */
export function broadcastTradeExecuted(trade: Trade): void {
  const message: WsTradeExecuted = {
    type: WsEventType.TradeExecuted,
    payload: {
      ...trade,
      price: bigIntToString(trade.price) as any,
      amount: bigIntToString(trade.amount) as any,
      bchAmount: bigIntToString(trade.bchAmount) as any,
    },
  };
  
  broadcast(`trades:${trade.marketId}`, message);
}

/**
 * Broadcast pending match
 */
export function broadcastMatchPending(match: PendingMatch): void {
  const message: WsMatchPending = {
    type: WsEventType.MatchPending,
    payload: {
      ...match,
      fillAmount: bigIntToString(match.fillAmount) as any,
      bchAmount: bigIntToString(match.bchAmount) as any,
    },
  };
  
  // Notify both maker and taker
  broadcast(`orders:${match.makerOrder.maker}`, message);
  broadcast(`orders:${match.takerOrder.maker}`, message);
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Send message to specific client
 */
function sendToClient(ws: any, message: any): void {
  try {
    ws.send(JSON.stringify(message));
  } catch (err) {
    console.error('[WS] Failed to send message:', err);
  }
}

/**
 * Broadcast to all clients subscribed to channel
 */
function broadcast(channel: string, message: any): void {
  const serialized = JSON.stringify(message);
  
  for (const client of clients.values()) {
    if (client.subscriptions.has(channel)) {
      try {
        client.ws.send(serialized);
      } catch (err) {
        console.error(`[WS] Failed to broadcast to ${client.id}:`, err);
      }
    }
  }
}

/**
 * Serialize order book levels for JSON
 */
function serializeLevels(levels: OrderBookLevel[]): any[] {
  return levels.map(l => ({
    price: bigIntToString(l.price),
    quantity: bigIntToString(l.quantity),
    orderCount: l.orderCount,
  }));
}

/**
 * Get connected client count
 */
export function getClientCount(): number {
  return clients.size;
}

/**
 * Get all clients (for debugging)
 */
export function getClients(): Map<string, WebSocketClient> {
  return clients;
}

