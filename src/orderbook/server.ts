/**
 * BCH Prediction Market - Order Book Server
 *
 * REST API and WebSocket server using Bun + Hono.
 *
 * ARCHITECTURE (Instant Pre-Minted Markets):
 * - Markets are created instantly with 1B YES + 1B NO tokens
 * - All tokens held by coordinator, distributed on order matches
 * - Cross-book matches (YES BUY + NO BUY) trigger distribution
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
import { OrderSide } from '../sdk/types.js';
import * as db from '../db/index.js';

// Import from modularized state.ts
import {
  getOrderBookManager,
  getPendingMatches,
  getPendingMarketOrders,
  getMarketStatus,
} from './state.js';

// Helper modules (for loader functions)
import {
  loadPendingOrdersFromDb,
  loadActiveMarketsFromDb,
  loadLockedOrdersIntoOrderBook,
} from './helpers/loaders.js';

// Route modules
import { healthRoutes } from './routes/health.js';
import { marketRoutes } from './routes/markets.js';
import { orderRoutes } from './routes/orders.js';
import { tradeRoutes } from './routes/trades.js';
import { covenantRoutes } from './routes/covenant.js';

// =============================================================================
// Server State (via getters from state.ts)
// =============================================================================

const orderBookManager = getOrderBookManager();
const pendingMatches = getPendingMatches();
const pendingMarketOrders = getPendingMarketOrders();
const marketStatus = getMarketStatus();

// =============================================================================
// Hono App
// =============================================================================

const app = new Hono();

// Middleware
app.use('*', cors());

// Custom logger - only log errors (4xx/5xx) and slow requests (>500ms)
app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  const status = c.res.status;

  // Only log errors or slow requests
  if (status >= 400 || ms > 500) {
    console.log(`${c.req.method} ${c.req.path} ${status} ${ms}ms`);
  }
});

// Error handler
app.onError((err, c) => {
  console.error('Server error:', err);
  return c.json({
    code: 'INTERNAL_ERROR',
    message: err.message,
  }, 500);
});

// =============================================================================
// Route Mounting
// =============================================================================

// Health routes (mounted at root)
app.route('/', healthRoutes);

// Market routes
app.route('/markets', marketRoutes);

// Order routes
app.route('/orders', orderRoutes);

// Trade routes (mounted at root for /trades and /matches)
app.route('/', tradeRoutes);

// Covenant routes (mounted at root for mixed paths)
app.route('/', covenantRoutes);

// =============================================================================
// Export
// =============================================================================

export { app, orderBookManager, pendingMatches, marketStatus, pendingMarketOrders, loadPendingOrdersFromDb, loadActiveMarketsFromDb, loadLockedOrdersIntoOrderBook };

/**
 * Start the server
 */
export async function startServer(port: number = 3000): Promise<void> {
  console.log(`
╔═══════════════════════════════════════════════════════════════════╗
║  BCH Prediction Market - Order Book Server (Instant Pre-Mint)     ║
╚═══════════════════════════════════════════════════════════════════╝

Starting server on port ${port}...
  `);

  // Load active markets from MongoDB first
  await loadActiveMarketsFromDb();

  // Load pending orders from MongoDB (for pre-activation orders)
  await loadPendingOrdersFromDb();

  // Load covenant-locked orders into the in-memory order book
  await loadLockedOrdersIntoOrderBook();

  // Start intent TTL cleanup (every 60 seconds)
  setInterval(async () => {
    try {
      const cleaned = await db.cleanExpiredIntents();
      if (cleaned > 0) {
        console.log(`[IntentCleanup] Removed ${cleaned} expired intent(s)`);
      }
    } catch (err) {
      console.error('[IntentCleanup] Error:', err);
    }
  }, 60_000);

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

  // Note: This function is for Bun runtime. For Node.js, use scripts/start-orderbook.ts
  (globalThis as { Bun?: { serve: (opts: { port: number; fetch: typeof app.fetch }) => void } }).Bun?.serve({
    port,
    fetch: app.fetch,
  });

  console.log(`
🚀 Server running at http://localhost:${port}

Architecture: Instant Pre-Minted Markets
  - Markets created instantly with 1B YES + 1B NO tokens
  - All tokens held by coordinator
  - Cross-book matches trigger token distribution
  - Immediate trading after market creation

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
