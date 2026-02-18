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
import type { StoredMarket, StoredEvent, LinkedMarkets } from './types.js';
import {
  getMarketRegistry,
  getEventRegistry,
  getLinkedMarketsRegistry,
  registerMarketManager,
  registerLinkedGroupCoordinator,
  getMarketManager,
  getMarketManagerCount,
  getLinkedGroupCoordinatorCount,
} from './state.js';
import { reverseBytesHex, registerWithOrderBook } from './utils.js';

// MarketManager infrastructure
import { deriveWallet, isMasterSeedConfigured } from './walletDerivation.js';
import { MarketManager, createActiveMarketState } from './MarketManager.js';
import { LinkedGroupCoordinator, createLinkedGroupConfig } from './LinkedGroupCoordinator.js';

// Route modules
import { healthRoutes } from './routes/health.js';
import { marketActionRoutes } from './routes/marketActions.js';
import { eventRoutes } from './routes/events.js';
import { linkedMarketRoutes } from './routes/linkedMarkets.js';
import { marketRoutes } from './routes/markets.js';
import { orderRoutes } from './routes/orders.js';
import { faucetRoutes } from './routes/faucet.js';
import { redemptionRoutes } from './routes/redemptions.js';
import { sportsApiRoutes } from './routes/sportsApi.js';

// Simulator
import { simulatorRoutes, initSimulatorEngine } from '../simulator/routes.js';

// Database
import {
  getAllMarketsFromDb,
  getAllEvents as dbGetAllEvents,
  getMarketsWithDerivation,
  type Market as DbMarket,
} from '../db/index.js';

const app = new Hono();

// Enable CORS for frontend
app.use('*', cors());

// Get state registries for DB loading
const marketRegistry = getMarketRegistry();
const eventRegistry = getEventRegistry();
const linkedMarketsRegistry = getLinkedMarketsRegistry();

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

// Mount sports API routes (/sports-api/*)
app.route('/sports-api', sportsApiRoutes);

// Mount simulator routes (/simulator/*)
const ORDERBOOK_URL = process.env.ORDERBOOK_URL || 'http://localhost:3003';
initSimulatorEngine({
  coordinatorUrl: `http://localhost:${process.env.COORDINATOR_PORT || 3002}`,
  orderbookUrl: ORDERBOOK_URL,
});
app.route('/simulator', simulatorRoutes);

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

// =============================================================================
// MarketManager Loading Functions
// =============================================================================

/**
 * Load MarketManagers for markets with derivation info
 *
 * Creates MarketManager instances for markets that have wallet derivation
 * information stored in the database.
 */
async function loadMarketManagers(): Promise<void> {
  // Skip if master seed is not configured
  if (!isMasterSeedConfigured()) {
    console.log('[MarketManager] Master seed not configured, skipping MarketManager loading');
    return;
  }

  const marketsWithDerivation = await getMarketsWithDerivation();
  if (marketsWithDerivation.length === 0) {
    console.log('[MarketManager] No markets with derivation info found');
    return;
  }

  console.log(`[MarketManager] Loading ${marketsWithDerivation.length} market managers...`);

  for (const market of marketsWithDerivation) {
    try {
      // Skip if already registered
      if (getMarketManager(market.id)) {
        continue;
      }

      // Validate derivation info
      if (
        market.wallet_derivation_index === null ||
        market.wallet_derivation_type === null
      ) {
        console.warn(`[MarketManager] Market ${market.id} has incomplete derivation info, skipping`);
        continue;
      }

      // Derive wallet from seed
      const wallet = deriveWallet(
        market.wallet_derivation_type,
        market.wallet_derivation_index
      );

      // Verify public key hash matches if stored
      if (market.public_key_hash && market.public_key_hash !== wallet.publicKeyHashHex) {
        console.error(
          `[MarketManager] Public key hash mismatch for market ${market.id}: ` +
            `stored=${market.public_key_hash}, derived=${wallet.publicKeyHashHex}`
        );
        continue;
      }

      // Determine market status
      const status: 'pending' | 'active' | 'resolved' =
        market.outcome !== null ? 'resolved' : market.status;

      // Create initial state
      const initialState = createActiveMarketState({
        contractAddress: market.contract_address || '',
        yesCategory: market.yes_category || '',
        noCategory: market.no_category || '',
        genesisTxid: market.yes_category || '', // YES category is the genesis txid
        linkedGroupId: market.group_id || undefined,
        linkedOutcomeIndex: market.outcome_index ?? undefined,
      });

      // Update state with actual status
      initialState.status = status;
      if (market.outcome !== null) {
        initialState.outcome = market.outcome === 1 ? 'yes' : 'no';
      }

      // Create MarketManager
      const manager = new MarketManager(
        market.id,
        wallet,
        market.wallet_derivation_index,
        market.wallet_derivation_type,
        initialState
      );

      // Register
      registerMarketManager(manager);
    } catch (err) {
      console.error(`[MarketManager] Failed to load manager for market ${market.id}:`, err);
    }
  }

  console.log(`[MarketManager] Loaded ${getMarketManagerCount()} market managers`);
}

/**
 * Load LinkedGroupCoordinators for linked market groups
 *
 * Reconstructs LinkedGroupCoordinator instances by grouping markets
 * that belong to the same linked group.
 */
async function loadLinkedGroupCoordinators(): Promise<void> {
  // Skip if master seed is not configured
  if (!isMasterSeedConfigured()) {
    return;
  }

  // Group markets by group_id
  const marketsWithDerivation = await getMarketsWithDerivation();
  const groupedMarkets = new Map<string, DbMarket[]>();

  for (const market of marketsWithDerivation) {
    if (market.is_part_of_group && market.group_id) {
      const group = groupedMarkets.get(market.group_id) || [];
      group.push(market);
      groupedMarkets.set(market.group_id, group);
    }
  }

  if (groupedMarkets.size === 0) {
    console.log('[LinkedGroupCoordinator] No linked market groups found');
    return;
  }

  console.log(`[LinkedGroupCoordinator] Loading ${groupedMarkets.size} group coordinators...`);

  for (const [groupId, markets] of groupedMarkets) {
    try {
      // Sort markets by outcome_index
      markets.sort((a, b) => (a.outcome_index ?? 0) - (b.outcome_index ?? 0));

      // Get group metadata from first market
      const firstMarket = markets[0];
      const outcomeNames = markets.map((m) => m.outcome_name || `Outcome ${m.outcome_index}`);
      const submarketIds = markets.map((m) => m.id);

      // Determine group status
      const allResolved = markets.every((m) => m.outcome !== null);
      const anyResolved = markets.some((m) => m.outcome !== null);
      const status: 'pending' | 'active' | 'resolved' = allResolved
        ? 'resolved'
        : anyResolved
          ? 'active' // Partially resolved - treat as active
          : firstMarket.status;

      // Find winning outcome if resolved
      let winningOutcomeIndex: number | undefined;
      if (allResolved) {
        const winnerIndex = markets.findIndex((m) => m.outcome === 1);
        if (winnerIndex >= 0) {
          winningOutcomeIndex = winnerIndex;
        }
      }

      // Create config
      const config = createLinkedGroupConfig({
        name: firstMarket.group_name || groupId,
        description: firstMarket.description || '',
        outcomes: outcomeNames,
        marketIds: submarketIds,
        oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
        minResolutionBlock: 0,
        status,
        winningOutcomeIndex,
        category: firstMarket.category || undefined,
        subcategory: firstMarket.subcategory || undefined,
        resolutionDate: firstMarket.resolution_date
          ? new Date(firstMarket.resolution_date).toISOString()
          : undefined,
        resolutionCriteria: firstMarket.resolution_criteria || undefined,
      });

      // Create coordinator
      const coordinator = new LinkedGroupCoordinator(groupId, config);

      // Attach MarketManagers
      for (let i = 0; i < submarketIds.length; i++) {
        const manager = getMarketManager(submarketIds[i]);
        if (manager) {
          coordinator.attachManager(i, manager);
        } else {
          console.warn(
            `[LinkedGroupCoordinator] Missing MarketManager for submarket ${submarketIds[i]} ` +
              `in group ${groupId}`
          );
        }
      }

      // Register coordinator
      registerLinkedGroupCoordinator(coordinator);

      // Also store in linkedMarketsRegistry for backward compatibility
      const linkedMarkets: LinkedMarkets = {
        id: groupId,
        name: firstMarket.group_name || groupId,
        description: firstMarket.description || '',
        outcomes: outcomeNames,
        marketIds: submarketIds,
        oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
        minResolutionBlock: 0,
        status,
        createdAt: new Date(firstMarket.created_at).toISOString(),
        category: firstMarket.category || undefined,
        subcategory: firstMarket.subcategory || undefined,
        resolutionDate: firstMarket.resolution_date
          ? new Date(firstMarket.resolution_date).toISOString()
          : undefined,
        resolutionCriteria: firstMarket.resolution_criteria || undefined,
        winningOutcomeIndex,
      };
      linkedMarketsRegistry.set(groupId, linkedMarkets);
    } catch (err) {
      console.error(`[LinkedGroupCoordinator] Failed to load coordinator for group ${groupId}:`, err);
    }
  }

  console.log(`[LinkedGroupCoordinator] Loaded ${getLinkedGroupCoordinatorCount()} group coordinators`);
}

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
        // Wallet derivation fields (for MarketManager architecture)
        walletDerivationIndex: market.wallet_derivation_index ?? undefined,
        walletDerivationType: market.wallet_derivation_type ?? undefined,
        walletPublicKeyHash: market.public_key_hash ?? undefined,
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

    // Load MarketManagers for markets with derivation info (new architecture)
    await loadMarketManagers();

    // Load LinkedGroupCoordinators for linked market groups
    await loadLinkedGroupCoordinators();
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
