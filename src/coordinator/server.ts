/**
 * BCH Prediction Market - Coordinator API Server
 *
 * Backend service that runs with coordinator credentials.
 * Handles instant market creation with pre-minted tokens.
 *
 * ARCHITECTURE (Instant Pre-Mint):
 * - POST /markets creates market instantly with 1B YES + 1B NO tokens
 * - All tokens held by coordinator, distributed on order matches
 * - Cross-book matches (YES BUY + NO BUY) trigger token distribution
 *
 * Run: npm run coordinator
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { coordinator, oracle } from '../../scripts/common.js';

// Import from modularized files
import type { StoredMarket, StoredEvent } from './types.js';
import {
  getMarketRegistry,
  getEventRegistry,
} from './state.js';
import { reverseBytesHex, registerWithOrderBook } from './utils.js';

// Route modules
import { healthRoutes } from './routes/health.js';
import { marketActionRoutes } from './routes/marketActions.js';
import { eventRoutes } from './routes/events.js';
import { linkedMarketRoutes } from './routes/linkedMarkets.js';
import { marketRoutes } from './routes/markets.js';
import { orderRoutes } from './routes/orders.js';
import { faucetRoutes } from './routes/faucet.js';
import { redemptionRoutes } from './routes/redemptions.js';

// Database
import { getAllMarketsFromDb, getAllEvents as dbGetAllEvents } from '../db/index.js';

const app = new Hono();

// Enable CORS for frontend
app.use('*', cors());

// Get state registries for DB loading
const marketRegistry = getMarketRegistry();
const eventRegistry = getEventRegistry();

// Mount health routes (/, /config, /coordinator)
app.route('/', healthRoutes);

// Mount market action routes (/markets/:id/activate, /mint, /distribute, etc.)
app.route('/markets', marketActionRoutes);

// Mount event routes (/events/*)
app.route('/events', eventRoutes);

// Mount linked markets routes (/linked-markets/*)
app.route('/linked-markets', linkedMarketRoutes);

// Mount market CRUD routes (GET/POST /markets, GET /markets/:id)
// Note: This must be mounted on root because marketActionRoutes uses /markets/:id/* prefix
app.route('/markets', marketRoutes);

// Mount order routes (/orders/*)
app.route('/orders', orderRoutes);

// Mount faucet routes (/faucet/*)
app.route('/faucet', faucetRoutes);

// Mount redemption routes (/redemptions/*)
app.route('/redemptions', redemptionRoutes);

// Start server
const PORT = 3002;

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║ BCH Prediction Market - Coordinator API (Instant Pre-Mint) ║');
console.log('╚════════════════════════════════════════════════════════════╝');
console.log(`\nNetwork: Chipnet`);
console.log(`Coordinator: ${coordinator.address}`);
console.log(`Oracle: ${oracle.address}`);
console.log(`Architecture: Instant Pre-Mint (1B YES + 1B NO tokens upfront)`);
console.log(`\nStarting server on port ${PORT}...`);

serve({
  fetch: app.fetch,
  port: PORT,
});

console.log(`\n✅ Coordinator API running at http://localhost:${PORT}`);

// Load markets and events from database on startup
(async () => {
  try {
    // Load markets
    const dbMarkets = await getAllMarketsFromDb();
    for (const market of dbMarkets) {
      // Convert DB market to StoredMarket format
      // Note: DB stores txid format (big-endian), but yesCategory needs little-endian
      // The database yes_category field may contain txid OR category format depending on source
      const yesTxid = market.yes_category || undefined;
      const noTxid = market.no_category || undefined;

      // Convert txid (big-endian) to category (little-endian) for contract reconstruction
      const yesCategory = yesTxid ? reverseBytesHex(yesTxid) : undefined;
      const noCategory = noTxid ? reverseBytesHex(noTxid) : undefined;

      // Determine outcome and status
      const outcome = market.outcome === 1 ? 'yes' : market.outcome === 0 ? 'no' : undefined;
      // If outcome is set, status is 'resolved'; otherwise use DB status
      const status = outcome ? 'resolved' : (market.status as 'pending' | 'active' | 'resolved');

      const storedMarket: StoredMarket = {
        id: market.id,
        question: market.question,
        oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
        minResolutionBlock: 0,
        createdAt: new Date(market.created_at).toISOString(),
        status,
        yesCategory,
        noCategory,
        contractAddress: market.contract_address || undefined,
        yesCategoryTxid: yesTxid,
        noCategoryTxid: noTxid,
        activatedAt: market.activated_at ? new Date(market.activated_at).toISOString() : undefined,
        genesisTxid: yesTxid, // txid format (big-endian)
        outcome,
        // Linked market group fields
        isPartOfGroup: market.is_part_of_group || false,
        groupId: market.group_id || undefined,
        groupName: market.group_name || undefined,
        totalOutcomes: market.total_outcomes || undefined,
        linkedOutcomeIndex: market.outcome_index ?? undefined,
        // Category/metadata fields
        category: market.category || undefined,
        subcategory: market.subcategory || undefined,
        description: market.description || undefined,
        resolutionDate: market.resolution_date ? new Date(market.resolution_date).toISOString() : undefined,
        resolutionCriteria: market.resolution_criteria || undefined,
      };
      marketRegistry.set(market.id, storedMarket);
    }
    console.log(`[DB] Loaded ${dbMarkets.length} markets from database`);
    
    // Load events
    const dbEvents = await dbGetAllEvents();
    for (const event of dbEvents) {
      const storedEvent: StoredEvent = {
        id: event.id,
        name: event.name,
        description: event.description,
        outcomes: event.outcomes,
        oraclePk: event.oracle_pk,
        minResolutionBlock: event.min_resolution_block,
        status: event.status as 'pending' | 'active' | 'resolved',
        createdAt: new Date(event.created_at).toISOString(),
        contractAddress: event.contract_address || undefined,
        marketIds: event.market_ids,
        activatedAt: event.activated_at ? new Date(event.activated_at).toISOString() : undefined,
        winningOutcome: event.winning_outcome ?? undefined,
        resolvedAt: event.resolved_at ? new Date(event.resolved_at).toISOString() : undefined,
        resolutionTxid: event.resolution_txid || undefined,
      };
      eventRegistry.set(event.id, storedEvent);
    }
    console.log(`[DB] Loaded ${dbEvents.length} events from database`);
  } catch (err) {
    console.warn('[DB] Failed to load from database:', err);
  }
})();

// Register existing markets with order book on startup (with delay to let orderbook start)
setTimeout(async () => {
  if (marketRegistry.size > 0) {
    console.log(`\n[Coordinator] Registering ${marketRegistry.size} existing markets with order book...`);
    for (const market of marketRegistry.values()) {
      await registerWithOrderBook(market);
    }
  }
}, 3000);
console.log('\nEndpoints:');
console.log('  GET  /                    - Health check');
console.log('\n  Binary Markets:');
console.log('  GET  /markets             - List all markets');
console.log('  POST /markets             - Register new market (off-chain)');
console.log('  GET  /markets/:id         - Get market details');
console.log('  POST /markets/:id/activate - Activate market (first trade)');
console.log('  POST /markets/:id/resolve  - Resolve market (oracle)');
console.log('  POST /markets/:id/redeem   - Redeem winning tokens');
console.log('  POST /markets/:id/mint     - Mint additional tokens');
console.log('  POST /markets/:id/transfer - Transfer existing tokens');
console.log('  GET  /markets/:id/supply   - Get coordinator token supply');
console.log('\n  Multi-Outcome Events:');
console.log('  GET  /events              - List all events');
console.log('  POST /events              - Create new multi-outcome event');
console.log('  GET  /events/:id          - Get event details');
console.log('  POST /events/:id/activate - Activate event (first trades)');
console.log('  POST /events/:id/resolve  - Resolve event with winning outcome');
console.log('  POST /events/:id/redeem   - Redeem winning tokens for MUSD');
console.log('  GET  /events/:id/probabilities - Get implied probabilities');
console.log('\n  Admin:');
console.log('  GET  /coordinator          - Coordinator info');
console.log('\n  Faucet (Testing):');
console.log('  POST /faucet/claim         - Claim 1000 tMUSD');
console.log('  GET  /faucet/balance       - Check faucet balance');
console.log('\n  Redemptions:');
console.log('  POST /redemptions                              - Record a redemption');
console.log('  GET  /redemptions/market/:id                   - Get redemptions by market');
console.log('  GET  /redemptions/user/:addr                   - Get redemptions by user');
console.log('  GET  /redemptions/market/:id/user/:addr        - Get user redemptions for market');
