/**
 * BCH Prediction Market - Order Book Server
 * 
 * REST API and WebSocket server using Bun + Hono.
 * 
 * Endpoints:
 * - GET  /markets              - List all markets
 * - GET  /markets/:id          - Get market details
 * - GET  /markets/:id/orderbook/:token - Get order book for YES/NO
 * - POST /orders               - Submit signed order
 * - GET  /orders/:id           - Get order status
 * - DELETE /orders/:id         - Cancel order
 * - GET  /trades               - Get recent trades
 * - GET  /trades/:marketId     - Get trades for market
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { OrderBookManager, MarketOrderBook } from './OrderBook.js';
import {
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
  serializeOrderData,
} from '../sdk/types.js';
import {
  BookOrder,
  MarketId,
  OrderId,
  Trade,
  PendingMatch,
  SubmitOrderRequest,
  SubmitOrderResponse,
  ApiError,
  MarketSummary,
  WsEventType,
  WsOrderBookUpdate,
  WsTradeExecuted,
  WsMatchPending,
  bigIntToString,
  stringToBigInt,
} from './types.js';
import { createMarketFactory } from '../sdk/MarketFactory.js';
import { binToHex, hexToBin } from '@bitauth/libauth';

// =============================================================================
// Server State
// =============================================================================

const orderBookManager = new OrderBookManager();

/** Pending matches awaiting settlement */
const pendingMatches: Map<string, PendingMatch> = new Map();

/** Connected WebSocket clients */
const wsClients: Map<string, { ws: any; subscriptions: Set<string> }> = new Map();

// =============================================================================
// Hono App
// =============================================================================

const app = new Hono();

// Middleware
app.use('*', cors());
app.use('*', logger());

// Error handler
app.onError((err, c) => {
  console.error('Server error:', err);
  return c.json<ApiError>({
    code: 'INTERNAL_ERROR',
    message: err.message,
  }, 500);
});

// =============================================================================
// Market Routes
// =============================================================================

/**
 * GET /markets - List all markets
 */
app.get('/markets', (c) => {
  const marketIds = orderBookManager.listMarkets();
  const summaries: MarketSummary[] = [];
  
  for (const id of marketIds) {
    const market = orderBookManager.getMarket(id);
    if (!market) continue;
    
    const summary = market.getSummary();
    summaries.push({
      id,
      contractAddress: market.contractAddress,
      yesCategory: market.yesCategory,
      noCategory: market.noCategory,
      yesBestBid: summary.yesSnapshot.bestBid,
      yesBestAsk: summary.yesSnapshot.bestAsk,
      noBestBid: summary.noSnapshot.bestBid,
      noBestAsk: summary.noSnapshot.bestAsk,
      impliedProbability: summary.impliedProbability,
      volume24h: summary.volume24h,
      trades24h: summary.trades24h,
    });
  }
  
  return c.json({
    markets: summaries.map(s => ({
      ...s,
      yesBestBid: s.yesBestBid ? bigIntToString(s.yesBestBid) : null,
      yesBestAsk: s.yesBestAsk ? bigIntToString(s.yesBestAsk) : null,
      noBestBid: s.noBestBid ? bigIntToString(s.noBestBid) : null,
      noBestAsk: s.noBestAsk ? bigIntToString(s.noBestAsk) : null,
      volume24h: bigIntToString(s.volume24h),
    })),
  });
});

/**
 * POST /markets - Register a market
 */
app.post('/markets', async (c) => {
  try {
    const body = await c.req.json<{
      marketId: string;
      contractAddress: string;
      yesCategory: string;
      noCategory: string;
    }>();
    
    const market = orderBookManager.registerMarket(
      body.marketId,
      body.contractAddress,
      body.yesCategory,
      body.noCategory,
    );
    
    return c.json({
      success: true,
      marketId: market.marketId,
    });
  } catch (err: any) {
    return c.json<ApiError>({
      code: 'INVALID_REQUEST',
      message: err.message,
    }, 400);
  }
});

/**
 * GET /markets/:id - Get market details
 */
app.get('/markets/:id', (c) => {
  const marketId = c.req.param('id');
  const market = orderBookManager.getMarket(marketId);
  
  if (!market) {
    return c.json<ApiError>({
      code: 'MARKET_NOT_FOUND',
      message: `Market not found: ${marketId}`,
    }, 404);
  }
  
  const summary = market.getSummary();
  
  return c.json({
    id: marketId,
    contractAddress: market.contractAddress,
    yesCategory: market.yesCategory,
    noCategory: market.noCategory,
    yesOrderBook: {
      bestBid: summary.yesSnapshot.bestBid ? bigIntToString(summary.yesSnapshot.bestBid) : null,
      bestAsk: summary.yesSnapshot.bestAsk ? bigIntToString(summary.yesSnapshot.bestAsk) : null,
      spread: summary.yesSnapshot.spread ? bigIntToString(summary.yesSnapshot.spread) : null,
      bids: summary.yesSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: summary.yesSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    noOrderBook: {
      bestBid: summary.noSnapshot.bestBid ? bigIntToString(summary.noSnapshot.bestBid) : null,
      bestAsk: summary.noSnapshot.bestAsk ? bigIntToString(summary.noSnapshot.bestAsk) : null,
      spread: summary.noSnapshot.spread ? bigIntToString(summary.noSnapshot.spread) : null,
      bids: summary.noSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: summary.noSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    impliedProbability: summary.impliedProbability,
    volume24h: bigIntToString(summary.volume24h),
    trades24h: summary.trades24h,
  });
});

/**
 * GET /markets/:id/orderbook/:token - Get order book for specific token
 */
app.get('/markets/:id/orderbook/:token', (c) => {
  const marketId = c.req.param('id');
  const tokenParam = c.req.param('token').toUpperCase();
  const depth = parseInt(c.req.query('depth') ?? '20');
  
  if (tokenParam !== 'YES' && tokenParam !== 'NO') {
    return c.json<ApiError>({
      code: 'INVALID_TOKEN',
      message: `Invalid token type: ${tokenParam}. Must be YES or NO`,
    }, 400);
  }
  
  const tokenType = tokenParam === 'YES' ? OrderTokenType.YES : OrderTokenType.NO;
  
  try {
    const snapshot = orderBookManager.getSnapshot(marketId, tokenType, depth);
    
    return c.json({
      marketId: snapshot.marketId,
      tokenType: snapshot.tokenType,
      bestBid: snapshot.bestBid ? bigIntToString(snapshot.bestBid) : null,
      bestAsk: snapshot.bestAsk ? bigIntToString(snapshot.bestAsk) : null,
      spread: snapshot.spread ? bigIntToString(snapshot.spread) : null,
      bids: snapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: snapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      timestamp: snapshot.timestamp.toISOString(),
    });
  } catch (err: any) {
    return c.json<ApiError>({
      code: 'MARKET_NOT_FOUND',
      message: err.message,
    }, 404);
  }
});

// =============================================================================
// Order Routes
// =============================================================================

/**
 * POST /orders - Submit a signed order
 */
app.post('/orders', async (c) => {
  try {
    const body = await c.req.json<SubmitOrderRequest>();
    
    // Validate required fields
    if (!body.marketId || !body.signature || !body.makerPk) {
      return c.json<ApiError>({
        code: 'MISSING_FIELDS',
        message: 'Missing required fields: marketId, signature, makerPk',
      }, 400);
    }
    
    // Parse order
    const order: Order = {
      maker: body.maker,
      makerPk: hexToBin(body.makerPk),
      side: body.side,
      tokenCategory: body.tokenType === OrderTokenType.YES
        ? orderBookManager.getMarket(body.marketId)?.yesCategory ?? ''
        : orderBookManager.getMarket(body.marketId)?.noCategory ?? '',
      tokenType: body.tokenType,
      amount: stringToBigInt(body.amount),
      price: stringToBigInt(body.price),
      nonce: stringToBigInt(body.nonce),
      expiry: body.expiry,
      signature: hexToBin(body.signature),
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };
    
    // Validate signature
    const isValid = await validateOrderSignature(order);
    if (!isValid) {
      return c.json<ApiError>({
        code: 'INVALID_SIGNATURE',
        message: 'Order signature verification failed',
      }, 400);
    }
    
    // Submit to order book
    const result = orderBookManager.submitOrder(body.marketId, order);
    
    // Store pending matches
    for (const match of result.matches) {
      pendingMatches.set(match.id, match);
    }
    
    // Broadcast to WebSocket clients
    broadcastOrderBookUpdate(body.marketId, body.tokenType);
    
    for (const match of result.matches) {
      broadcastMatchPending(match);
    }
    
    const response: SubmitOrderResponse = {
      orderId: result.orderId,
      status: result.matches.length > 0 
        ? (result.matches.reduce((sum, m) => sum + m.fillAmount, 0n) >= order.amount
          ? OrderStatus.Filled
          : OrderStatus.PartiallyFilled)
        : OrderStatus.Open,
      matches: result.matches,
    };
    
    return c.json({
      ...response,
      matches: response.matches?.map(m => ({
        id: m.id,
        fillAmount: bigIntToString(m.fillAmount),
        bchAmount: bigIntToString(m.bchAmount),
        expiresAt: m.expiresAt.toISOString(),
      })),
    });
  } catch (err: any) {
    console.error('Submit order error:', err);
    return c.json<ApiError>({
      code: 'SUBMIT_FAILED',
      message: err.message,
    }, 400);
  }
});

/**
 * GET /orders/:id - Get order status
 */
app.get('/orders/:id', (c) => {
  const orderId = c.req.param('id');
  
  // Search all markets for the order
  for (const marketId of orderBookManager.listMarkets()) {
    const market = orderBookManager.getMarket(marketId);
    if (!market) continue;
    
    const order = market.getOrder(orderId);
    if (order) {
      return c.json({
        id: order.id,
        marketId: order.marketId,
        maker: order.maker,
        side: order.side,
        tokenType: order.tokenType,
        amount: bigIntToString(order.amount),
        price: bigIntToString(order.price),
        filledAmount: bigIntToString(order.filledAmount ?? 0n),
        remainingAmount: bigIntToString(order.amount - (order.filledAmount ?? 0n)),
        status: order.status,
        createdAt: order.createdAt?.toISOString(),
      });
    }
  }
  
  return c.json<ApiError>({
    code: 'ORDER_NOT_FOUND',
    message: `Order not found: ${orderId}`,
  }, 404);
});

/**
 * DELETE /orders/:id - Cancel order
 */
app.delete('/orders/:id', async (c) => {
  const orderId = c.req.param('id');
  
  // TODO: Verify cancellation signature
  
  // Search all markets for the order
  for (const marketId of orderBookManager.listMarkets()) {
    const order = orderBookManager.cancelOrder(marketId, orderId);
    if (order) {
      broadcastOrderBookUpdate(marketId, order.tokenType);
      
      return c.json({
        success: true,
        orderId,
        status: OrderStatus.Cancelled,
      });
    }
  }
  
  return c.json<ApiError>({
    code: 'ORDER_NOT_FOUND',
    message: `Order not found: ${orderId}`,
  }, 404);
});

/**
 * GET /orders - Get orders for a maker
 */
app.get('/orders', (c) => {
  const maker = c.req.query('maker');
  const marketId = c.req.query('marketId');
  
  if (!maker) {
    return c.json<ApiError>({
      code: 'MISSING_PARAM',
      message: 'Missing required query param: maker',
    }, 400);
  }
  
  const orders: BookOrder[] = [];
  
  const marketIds = marketId ? [marketId] : orderBookManager.listMarkets();
  
  for (const id of marketIds) {
    const market = orderBookManager.getMarket(id);
    if (!market) continue;
    
    orders.push(...market.getOrdersByMaker(maker));
  }
  
  return c.json({
    orders: orders.map(o => ({
      id: o.id,
      marketId: o.marketId,
      maker: o.maker,
      side: o.side,
      tokenType: o.tokenType,
      amount: bigIntToString(o.amount),
      price: bigIntToString(o.price),
      filledAmount: bigIntToString(o.filledAmount ?? 0n),
      remainingAmount: bigIntToString(o.amount - (o.filledAmount ?? 0n)),
      status: o.status,
      createdAt: o.createdAt?.toISOString(),
    })),
  });
});

// =============================================================================
// Trade Routes
// =============================================================================

/**
 * GET /trades - Get recent trades
 */
app.get('/trades', (c) => {
  const marketId = c.req.query('marketId');
  const limit = parseInt(c.req.query('limit') ?? '50');
  
  let trades: Trade[] = [];
  
  if (marketId) {
    const market = orderBookManager.getMarket(marketId);
    if (market) {
      trades = market.getRecentTrades(limit);
    }
  } else {
    // Get trades from all markets
    for (const id of orderBookManager.listMarkets()) {
      const market = orderBookManager.getMarket(id);
      if (market) {
        trades.push(...market.getRecentTrades(limit));
      }
    }
    // Sort by timestamp and limit
    trades.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    trades = trades.slice(0, limit);
  }
  
  return c.json({
    trades: trades.map(t => ({
      id: t.id,
      marketId: t.marketId,
      tokenType: t.tokenType,
      price: bigIntToString(t.price),
      amount: bigIntToString(t.amount),
      bchAmount: bigIntToString(t.bchAmount),
      txid: t.txid,
      timestamp: t.timestamp.toISOString(),
    })),
  });
});

/**
 * GET /matches/:id - Get pending match details
 */
app.get('/matches/:id', (c) => {
  const matchId = c.req.param('id');
  const match = pendingMatches.get(matchId);
  
  if (!match) {
    return c.json<ApiError>({
      code: 'MATCH_NOT_FOUND',
      message: `Match not found: ${matchId}`,
    }, 404);
  }
  
  return c.json({
    id: match.id,
    makerOrderId: match.makerOrder.id,
    takerOrderId: match.takerOrder.id,
    fillAmount: bigIntToString(match.fillAmount),
    bchAmount: bigIntToString(match.bchAmount),
    createdAt: match.createdAt.toISOString(),
    expiresAt: match.expiresAt.toISOString(),
  });
});

/**
 * POST /matches/:id/settle - Confirm trade settlement
 */
app.post('/matches/:id/settle', async (c) => {
  const matchId = c.req.param('id');
  const body = await c.req.json<{ txid: string }>();
  
  const match = pendingMatches.get(matchId);
  if (!match) {
    return c.json<ApiError>({
      code: 'MATCH_NOT_FOUND',
      message: `Match not found: ${matchId}`,
    }, 404);
  }
  
  // Record the trade
  const market = orderBookManager.getMarket(match.makerOrder.marketId);
  if (market) {
    const trade = market.recordTrade(match, body.txid);
    
    // Remove pending match
    pendingMatches.delete(matchId);
    
    // Broadcast trade
    broadcastTradeExecuted(trade);
    
    return c.json({
      success: true,
      trade: {
        id: trade.id,
        txid: trade.txid,
        amount: bigIntToString(trade.amount),
        bchAmount: bigIntToString(trade.bchAmount),
      },
    });
  }
  
  return c.json<ApiError>({
    code: 'MARKET_NOT_FOUND',
    message: 'Market not found for match',
  }, 404);
});

// =============================================================================
// Health Check
// =============================================================================

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    markets: orderBookManager.listMarkets().length,
    pendingMatches: pendingMatches.size,
    timestamp: new Date().toISOString(),
  });
});

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Validate order signature
 */
async function validateOrderSignature(order: Order): Promise<boolean> {
  // TODO: Implement proper signature verification using secp256k1
  // For now, just check that signature exists
  return !!order.signature && order.signature.length > 0;
}

/**
 * Broadcast order book update to WebSocket clients
 */
function broadcastOrderBookUpdate(marketId: MarketId, tokenType: OrderTokenType): void {
  const market = orderBookManager.getMarket(marketId);
  if (!market) return;
  
  const snapshot = market.getSnapshot(tokenType, 20);
  
  const message: WsOrderBookUpdate = {
    type: WsEventType.OrderBookUpdate,
    payload: {
      marketId,
      tokenType,
      bids: snapshot.bids,
      asks: snapshot.asks,
    },
  };
  
  broadcastToSubscribers(`orderbook:${marketId}`, message);
}

/**
 * Broadcast trade executed to WebSocket clients
 */
function broadcastTradeExecuted(trade: Trade): void {
  const message: WsTradeExecuted = {
    type: WsEventType.TradeExecuted,
    payload: trade,
  };
  
  broadcastToSubscribers(`trades:${trade.marketId}`, message);
}

/**
 * Broadcast pending match to WebSocket clients
 */
function broadcastMatchPending(match: PendingMatch): void {
  const message: WsMatchPending = {
    type: WsEventType.MatchPending,
    payload: match,
  };
  
  // Notify both maker and taker
  broadcastToSubscribers(`orders:${match.makerOrder.maker}`, message);
  broadcastToSubscribers(`orders:${match.takerOrder.maker}`, message);
}

/**
 * Broadcast message to subscribed clients
 */
function broadcastToSubscribers(channel: string, message: any): void {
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

// =============================================================================
// Export
// =============================================================================

export { app, orderBookManager, pendingMatches };

/**
 * Start the server
 */
export function startServer(port: number = 3000): void {
  console.log(`
╔═══════════════════════════════════════════════════════╗
║  BCH Prediction Market - Order Book Server            ║
╚═══════════════════════════════════════════════════════╝

Starting server on port ${port}...
  `);
  
  // Set up event handlers for logging
  orderBookManager.setEventHandlers({
    onOrderAdded: (order) => {
      console.log(`📝 Order added: ${order.id} - ${order.side === OrderSide.Buy ? 'BUY' : 'SELL'} ${order.amount} ${order.tokenType} @ ${order.price}`);
    },
    onOrderCancelled: (order) => {
      console.log(`❌ Order cancelled: ${order.id}`);
    },
    onMatchFound: (match) => {
      console.log(`🤝 Match found: ${match.fillAmount} tokens @ ${match.makerOrder.price} sats`);
    },
    onTradeExecuted: (trade) => {
      console.log(`✅ Trade executed: ${trade.id} - ${trade.amount} tokens for ${trade.bchAmount} sats (tx: ${trade.txid})`);
    },
    onBookUpdate: (marketId, tokenType) => {
      console.log(`📊 Order book updated: ${marketId} ${tokenType}`);
    },
  });
  
  Bun.serve({
    port,
    fetch: app.fetch,
  });
  
  console.log(`
🚀 Server running at http://localhost:${port}

Endpoints:
  GET  /health                    - Health check
  GET  /markets                   - List markets
  POST /markets                   - Register market
  GET  /markets/:id               - Market details
  GET  /markets/:id/orderbook/:t  - Order book (YES/NO)
  POST /orders                    - Submit order
  GET  /orders/:id                - Order status
  DELETE /orders/:id              - Cancel order
  GET  /trades                    - Recent trades
  `);
}

