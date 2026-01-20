/**
 * Integration Test Setup Utilities
 *
 * Re-exports all test setup utilities for convenient imports:
 *
 * import {
 *   setupTestDb, teardownTestDb, clearTestDb,
 *   startTestServers, stopTestServers,
 *   createTestApiClient,
 *   alice, bob, signOrder,
 * } from './setup/index.js';
 */

// Database
export {
  setupTestDb,
  teardownTestDb,
  clearTestDb,
  getTestDb,
  getTestDbUri,
  getCollection,
  type TestDbContext,
} from './testDb.js';

// Servers
export {
  startTestServers,
  stopTestServers,
  startOrderbookServer,
  stopOrderbookServer,
  startCoordinatorServer,
  stopCoordinatorServer,
  areServersRunning,
  TEST_COORDINATOR_PORT,
  TEST_ORDERBOOK_PORT,
  TEST_COORDINATOR_URL,
  TEST_ORDERBOOK_URL,
  type TestServersContext,
} from './testServers.js';

// API Client
export {
  TestApiClient,
  createTestApiClient,
  type MarketResponse,
  type OrderResponse,
  type TradeResponse,
  type OrderBookResponse,
  type ApiError,
} from './apiClient.js';

// Wallets & Signing
export {
  // Pre-defined test wallets
  coordinator,
  alice,
  bob,
  oracle,
  // Wallet utilities
  walletFromHex,
  generateWallet,
  // Order signing
  signOrder,
  generateNonce,
  // Balance checking
  getWalletBalance,
  checkWalletFunding,
  getElectrumProvider,
  // Formatting
  formatBch,
  formatTokens,
  // Constants
  PRICE_SCALE,
  TOKEN_SCALE,
  MUSD_SCALE,
  // Conversion helpers
  priceFromDecimal,
  tokensToRaw,
  // Types
  type Wallet,
  type OrderData,
} from './testWallets.js';
