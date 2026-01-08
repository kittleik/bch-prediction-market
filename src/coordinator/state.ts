/**
 * Coordinator State
 *
 * Shared state for the coordinator server.
 * Exports getter functions to allow routes to access state.
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory, MarketFactory } from '../sdk/MarketFactory.js';
import { coordinator } from '../../scripts/common.js';
import type { PendingMarket } from '../sdk/types.js';
import type { StoredMarket, StoredEvent, LinkedMarkets } from './types.js';

// =============================================================================
// State Instances (private)
// =============================================================================

/** In-memory market registry */
const marketRegistry = new Map<string, StoredMarket>();

/** Pending market objects (for activation) */
const pendingMarkets = new Map<string, PendingMarket>();

/** In-memory event registry */
const eventRegistry = new Map<string, StoredEvent>();

/** In-memory linked markets registry */
const linkedMarketsRegistry = new Map<string, LinkedMarkets>();

/** Electrum provider */
const provider = new ElectrumNetworkProvider('chipnet');

/** Market factory */
const factory = createMarketFactory('chipnet', coordinator);

// =============================================================================
// Getter Functions
// =============================================================================

export function getMarketRegistry(): Map<string, StoredMarket> {
  return marketRegistry;
}

export function getPendingMarkets(): Map<string, PendingMarket> {
  return pendingMarkets;
}

export function getEventRegistry(): Map<string, StoredEvent> {
  return eventRegistry;
}

export function getLinkedMarketsRegistry(): Map<string, LinkedMarkets> {
  return linkedMarketsRegistry;
}

export function getProvider(): ElectrumNetworkProvider {
  return provider;
}

export function getFactory(): MarketFactory {
  return factory;
}

// =============================================================================
// Constants
// =============================================================================

/** Order book server URL */
export const ORDERBOOK_URL = process.env.ORDERBOOK_URL || 'http://localhost:3003';
