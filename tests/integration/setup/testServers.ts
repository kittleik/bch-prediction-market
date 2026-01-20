/**
 * Test Server Manager
 *
 * Manages coordinator and orderbook servers for integration tests.
 * Uses in-process server instances for fast startup/teardown.
 */

import { serve, type ServerType } from '@hono/node-server';

// Test server ports (different from production to avoid conflicts)
export const TEST_COORDINATOR_PORT = 13002;
export const TEST_ORDERBOOK_PORT = 13003;

export const TEST_COORDINATOR_URL = `http://localhost:${TEST_COORDINATOR_PORT}`;
export const TEST_ORDERBOOK_URL = `http://localhost:${TEST_ORDERBOOK_PORT}`;

let coordinatorServer: ServerType | null = null;
let orderbookServer: ServerType | null = null;

export interface TestServersContext {
  coordinatorUrl: string;
  orderbookUrl: string;
}

/**
 * Start the orderbook server for testing
 *
 * IMPORTANT: Call setupTestDb() BEFORE this function to set MONGO_URI.
 */
export async function startOrderbookServer(): Promise<string> {
  if (orderbookServer) {
    console.log('[TestServers] Orderbook server already running');
    return TEST_ORDERBOOK_URL;
  }

  // Set orderbook URL for coordinator communication (CRITICAL: must be set BEFORE imports)
  process.env.ORDERBOOK_URL = TEST_ORDERBOOK_URL;
  process.env.ORDERBOOK_API_URL = TEST_ORDERBOOK_URL;

  // Dynamic import to ensure MONGO_URI is set first
  const { app, loadActiveMarketsFromDb, loadPendingOrdersFromDb, loadLockedOrdersIntoOrderBook } = await import(
    '../../../src/orderbook/server.js'
  );

  // Load data from test database
  await loadActiveMarketsFromDb();
  await loadPendingOrdersFromDb();
  await loadLockedOrdersIntoOrderBook();

  orderbookServer = serve({
    fetch: app.fetch,
    port: TEST_ORDERBOOK_PORT,
  });

  console.log(`[TestServers] Orderbook server started at ${TEST_ORDERBOOK_URL}`);
  return TEST_ORDERBOOK_URL;
}

/**
 * Start the coordinator server for testing
 *
 * IMPORTANT: Call setupTestDb() and startOrderbookServer() BEFORE this function.
 */
export async function startCoordinatorServer(): Promise<string> {
  if (coordinatorServer) {
    console.log('[TestServers] Coordinator server already running');
    return TEST_COORDINATOR_URL;
  }

  // Dynamic import to ensure MONGO_URI is set first
  // Note: The coordinator server auto-starts in its module, so we need a different approach
  // We'll import the Hono app directly and serve it ourselves
  const { Hono } = await import('hono');
  const { cors } = await import('hono/cors');

  // Import route modules
  const { healthRoutes } = await import('../../../src/coordinator/routes/health.js');
  const { marketActionRoutes } = await import('../../../src/coordinator/routes/marketActions.js');
  const { eventRoutes } = await import('../../../src/coordinator/routes/events.js');
  const { linkedMarketRoutes } = await import('../../../src/coordinator/routes/linkedMarkets.js');
  const { marketRoutes } = await import('../../../src/coordinator/routes/markets.js');
  const { orderRoutes } = await import('../../../src/coordinator/routes/orders.js');
  const { faucetRoutes } = await import('../../../src/coordinator/routes/faucet.js');
  const { redemptionRoutes } = await import('../../../src/coordinator/routes/redemptions.js');

  // Create app with routes
  const app = new Hono();
  app.use('*', cors());
  app.route('/', healthRoutes);
  app.route('/markets', marketActionRoutes);
  app.route('/events', eventRoutes);
  app.route('/linked-markets', linkedMarketRoutes);
  app.route('/markets', marketRoutes);
  app.route('/orders', orderRoutes);
  app.route('/faucet', faucetRoutes);
  app.route('/redemptions', redemptionRoutes);

  coordinatorServer = serve({
    fetch: app.fetch,
    port: TEST_COORDINATOR_PORT,
  });

  console.log(`[TestServers] Coordinator server started at ${TEST_COORDINATOR_URL}`);
  return TEST_COORDINATOR_URL;
}

/**
 * Start both servers for integration tests
 */
export async function startTestServers(): Promise<TestServersContext> {
  // Start orderbook first (coordinator may need to communicate with it)
  const orderbookUrl = await startOrderbookServer();
  const coordinatorUrl = await startCoordinatorServer();

  // Wait a moment for servers to be fully ready
  await new Promise((resolve) => setTimeout(resolve, 100));

  return { coordinatorUrl, orderbookUrl };
}

/**
 * Stop the orderbook server
 */
export async function stopOrderbookServer(): Promise<void> {
  if (orderbookServer) {
    orderbookServer.close();
    orderbookServer = null;
    console.log('[TestServers] Orderbook server stopped');
  }
}

/**
 * Stop the coordinator server
 */
export async function stopCoordinatorServer(): Promise<void> {
  if (coordinatorServer) {
    coordinatorServer.close();
    coordinatorServer = null;
    console.log('[TestServers] Coordinator server stopped');
  }
}

/**
 * Stop all test servers
 */
export async function stopTestServers(): Promise<void> {
  await stopCoordinatorServer();
  await stopOrderbookServer();
}

/**
 * Check if servers are running
 */
export function areServersRunning(): { coordinator: boolean; orderbook: boolean } {
  return {
    coordinator: coordinatorServer !== null,
    orderbook: orderbookServer !== null,
  };
}
