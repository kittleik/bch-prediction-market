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
import { COORDINATOR_URL } from '../src/orderbook/state.js';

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

// Check coordinator connectivity (non-blocking, with retries)
async function checkCoordinatorConnectivity(): Promise<void> {
  console.log(`📡 Coordinator URL: ${COORDINATOR_URL}`);

  const maxRetries = 5;
  const retryDelay = 3000; // 3 seconds between retries

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(`${COORDINATOR_URL}/`, {
        signal: AbortSignal.timeout(5000), // 5 second timeout
      });
      if (response.ok) {
        console.log(`✅ Coordinator connected (attempt ${attempt}/${maxRetries})`);
        return;
      }
      console.warn(`⚠️  Coordinator returned ${response.status} (attempt ${attempt}/${maxRetries})`);
    } catch (err: any) {
      const reason = err.cause?.code || err.message || 'unknown error';
      console.warn(`⚠️  Coordinator unreachable: ${reason} (attempt ${attempt}/${maxRetries})`);
    }

    if (attempt < maxRetries) {
      await new Promise(resolve => setTimeout(resolve, retryDelay));
    }
  }

  console.error(`❌ WARNING: Could not connect to coordinator at ${COORDINATOR_URL}`);
  console.error(`   Order matching/distribution will fail until coordinator is available.`);
}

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

    // 4. Check coordinator connectivity (non-blocking)
    checkCoordinatorConnectivity();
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

// Track coordinator status for periodic checks
let coordinatorHealthy = false;

// Log status every 30 seconds
setInterval(async () => {
  const markets = orderBookManager.listMarkets();

  // Quick coordinator health check
  try {
    const response = await fetch(`${COORDINATOR_URL}/`, {
      signal: AbortSignal.timeout(3000),
    });
    const nowHealthy = response.ok;
    if (nowHealthy && !coordinatorHealthy) {
      console.log(`✅ Coordinator connection restored`);
    } else if (!nowHealthy && coordinatorHealthy) {
      console.warn(`⚠️  Coordinator returned ${response.status}`);
    }
    coordinatorHealthy = nowHealthy;
  } catch {
    if (coordinatorHealthy) {
      console.error(`❌ Lost connection to coordinator at ${COORDINATOR_URL}`);
    }
    coordinatorHealthy = false;
  }

  const coordStatus = coordinatorHealthy ? '✓' : '✗';
  console.log(`\n📊 Status: ${markets.length} markets | coordinator: ${coordStatus}`);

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

