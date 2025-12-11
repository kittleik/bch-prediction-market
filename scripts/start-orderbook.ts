#!/usr/bin/env bun
/**
 * BCH Prediction Market - Order Book Server Startup
 * 
 * Starts the HTTP REST API and WebSocket server.
 * 
 * Usage:
 *   bun run scripts/start-orderbook.ts [port]
 * 
 * Default port: 3000
 */

import { app, orderBookManager } from '../src/orderbook/server.js';
import {
  handleConnection,
  handleMessage,
  handleDisconnect,
  getClientCount,
} from '../src/orderbook/websocket.js';
import { OrderSide, OrderTokenType } from '../src/sdk/types.js';

// =============================================================================
// Configuration
// =============================================================================

const PORT = parseInt(process.argv[2] ?? '3000');

// =============================================================================
// Server Setup
// =============================================================================

console.log(`
╔═══════════════════════════════════════════════════════════════╗
║  BCH Prediction Market - Order Book Server                    ║
╚═══════════════════════════════════════════════════════════════╝
`);

// Set up event handlers for logging
orderBookManager.setEventHandlers({
  onOrderAdded: (order) => {
    const side = order.side === OrderSide.Buy ? 'BUY' : 'SELL';
    console.log(`📝 Order: ${order.id.slice(0, 12)}... ${side} ${order.amount} ${order.tokenType} @ ${order.price} sats`);
  },
  onOrderCancelled: (order) => {
    console.log(`❌ Cancelled: ${order.id.slice(0, 12)}...`);
  },
  onMatchFound: (match) => {
    console.log(`🤝 Match: ${match.fillAmount} ${match.makerOrder.tokenType} @ ${match.makerOrder.price} sats = ${match.bchAmount} sats`);
  },
  onTradeExecuted: (trade) => {
    console.log(`✅ Trade: ${trade.amount} ${trade.tokenType} for ${trade.bchAmount} sats (tx: ${trade.txid?.slice(0, 12)}...)`);
  },
  onBookUpdate: (marketId, tokenType) => {
    // Quiet - too noisy
  },
});

// =============================================================================
// Start Server with WebSocket Support
// =============================================================================

const server = Bun.serve({
  port: PORT,
  
  // HTTP handler (Hono app)
  fetch(req, server) {
    // Check for WebSocket upgrade
    if (req.headers.get('upgrade') === 'websocket') {
      const success = server.upgrade(req, {
        data: { clientId: null },
      });
      return success
        ? undefined
        : new Response('WebSocket upgrade failed', { status: 500 });
    }
    
    // Handle HTTP request with Hono
    return app.fetch(req);
  },
  
  // WebSocket handlers
  websocket: {
    open(ws) {
      const clientId = handleConnection(ws);
      ws.data.clientId = clientId;
    },
    
    message(ws, message) {
      const data = typeof message === 'string' ? message : message.toString();
      handleMessage(ws.data.clientId, data);
    },
    
    close(ws) {
      handleDisconnect(ws.data.clientId);
    },
  },
});

console.log(`🚀 Server running at http://localhost:${PORT}`);
console.log(`🔌 WebSocket available at ws://localhost:${PORT}`);
console.log(`
REST API Endpoints:
  GET  /health                     - Health check
  GET  /markets                    - List all markets
  POST /markets                    - Register a market
  GET  /markets/:id                - Market details & order book
  GET  /markets/:id/orderbook/YES  - YES token order book
  GET  /markets/:id/orderbook/NO   - NO token order book
  POST /orders                     - Submit signed order
  GET  /orders?maker=<address>     - Get orders by maker
  GET  /orders/:id                 - Order status
  DELETE /orders/:id               - Cancel order
  GET  /trades                     - Recent trades
  GET  /matches/:id                - Pending match details
  POST /matches/:id/settle         - Confirm settlement

WebSocket Events:
  → subscribe    { marketId, channels: ['orderbook', 'trades', 'orders'] }
  → unsubscribe  { channels: [...] }
  ← orderbook:update  Order book changes
  ← trade:executed    Trade settled on-chain
  ← match:pending     Match awaiting settlement
  ← order:update      Your order status changed
`);

// =============================================================================
// Status Reporting
// =============================================================================

// Log status every 30 seconds
setInterval(() => {
  const markets = orderBookManager.listMarkets();
  console.log(`\n📊 Status: ${markets.length} markets, ${getClientCount()} WS clients`);
  
  for (const marketId of markets) {
    const market = orderBookManager.getMarket(marketId);
    if (!market) continue;
    
    const summary = market.getSummary();
    console.log(`   ${marketId}: YES ${summary.yesSnapshot.bestBid ?? '-'}/${summary.yesSnapshot.bestAsk ?? '-'}, NO ${summary.noSnapshot.bestBid ?? '-'}/${summary.noSnapshot.bestAsk ?? '-'}`);
  }
}, 30000);

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n\n👋 Shutting down...');
  server.stop();
  process.exit(0);
});

export { server };

