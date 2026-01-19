/**
 * Orderbook State
 *
 * Shared state for the orderbook server.
 * Exports getter functions to allow routes to access state.
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { OrderBookManager } from './OrderBook.js';
import type { BookOrder, PendingMatch } from './types.js';

// =============================================================================
// Configuration Constants
// =============================================================================

/** Coordinator API URL */
export const COORDINATOR_URL = process.env.COORDINATOR_URL || 'http://localhost:3002';

/** Covenant locking requirements */
export const REQUIRE_COVENANT_LOCK_ACTIVE = false; // For secondary trading (existing tokens)
export const REQUIRE_MINTING_ORDER_COVENANT = true; // Require MintingOrder covenants for pending markets

// =============================================================================
// State Instances (private)
// =============================================================================

/** Order book manager */
const orderBookManager = new OrderBookManager();

/** Electrum provider for on-chain validation */
const provider = new ElectrumNetworkProvider('chipnet');

/** Pending matches awaiting settlement */
const pendingMatches: Map<string, PendingMatch> = new Map();

/** Connected WebSocket clients */
const wsClients: Map<string, { ws: any; subscriptions: Set<string> }> = new Map();

/**
 * Pending market orders (before activation)
 * Maps marketId -> { yesOrders: [], noOrders: [] }
 */
const pendingMarketOrders: Map<string, {
  yesOrders: BookOrder[];
  noOrders: BookOrder[];
}> = new Map();

/** Market status tracking */
const marketStatus: Map<string, 'pending' | 'active'> = new Map();

// =============================================================================
// Getter Functions
// =============================================================================

export function getOrderBookManager(): OrderBookManager {
  return orderBookManager;
}

export function getProvider(): ElectrumNetworkProvider {
  return provider;
}

export function getPendingMatches(): Map<string, PendingMatch> {
  return pendingMatches;
}

export function getWsClients(): Map<string, { ws: any; subscriptions: Set<string> }> {
  return wsClients;
}

export function getPendingMarketOrders(): Map<string, {
  yesOrders: BookOrder[];
  noOrders: BookOrder[];
}> {
  return pendingMarketOrders;
}

export function getMarketStatus(): Map<string, 'pending' | 'active'> {
  return marketStatus;
}
