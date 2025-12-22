#!/usr/bin/env npx tsx
/**
 * BCH Prediction Market - Order Book Server Startup
 * 
 * Starts the HTTP REST API server.
 * 
 * Usage:
 *   npx tsx scripts/start-orderbook.ts [port]
 * 
 * Default port: 3003
 */

import { serve } from '@hono/node-server';
import { app, orderBookManager, loadPendingOrdersFromDb, loadActiveMarketsFromDb, loadLockedOrdersIntoOrderBook } from '../src/orderbook/server.js';
import { OrderSide, OrderTokenType } from '../src/sdk/types.js';

// =============================================================================
// Configuration
// =============================================================================

const PORT = parseInt(process.argv[2] ?? '3003');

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
// Start Server (HTTP only, no WebSocket for now)
// =============================================================================

const server = serve({
  fetch: app.fetch,
  port: PORT,
});

// Load data from MongoDB on startup
async function loadStartupData() {
  try {
    // 1. Load active markets first (registers them with orderBookManager)
    await loadActiveMarketsFromDb();

    // 2. Load pending orders (pre-activation orders)
    await loadPendingOrdersFromDb();

    // 3. Load covenant-locked orders into the in-memory orderbook
    await loadLockedOrdersIntoOrderBook();

    console.log(`🚀 Server running at http://localhost:${PORT}`);
  } catch (err) {
    console.error('Failed to load startup data:', err);
    console.log(`🚀 Server running at http://localhost:${PORT}`);
  }
}

loadStartupData();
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
`);

// =============================================================================
// Status Reporting
// =============================================================================

// Log status every 30 seconds
setInterval(() => {
  const markets = orderBookManager.listMarkets();
  console.log(`\n📊 Status: ${markets.length} markets registered`);
  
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
  server.close();
  process.exit(0);
});

export { server };

