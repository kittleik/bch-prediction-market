/**
 * Coordinator State
 *
 * Shared state for the coordinator server.
 * Exports getter functions to allow routes to access state.
 *
 * Architecture Note (MarketManager Refactor):
 * - Legacy markets use the global `coordinator` wallet (marketRegistry)
 * - New markets use per-market wallets via MarketManager (managerRegistry)
 * - Linked market groups use LinkedGroupCoordinator (linkedGroupRegistry)
 * - The `getMarketWallet()` helper provides a unified interface during transition
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory, MarketFactory } from '../sdk/MarketFactory.js';
import { coordinator, type Wallet } from '../../scripts/common.js';
import type { PendingMarket } from '../sdk/types.js';
import type { StoredMarket, StoredEvent, LinkedMarkets } from './types.js';
import { MarketManager } from './MarketManager.js';
import { LinkedGroupCoordinator } from './LinkedGroupCoordinator.js';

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

// =============================================================================
// MarketManager Registries (New Architecture)
// =============================================================================

/**
 * Registry of MarketManagers for markets using per-market wallets
 * Both binary markets and linked submarkets are stored here
 */
const managerRegistry = new Map<string, MarketManager>();

/**
 * Registry of LinkedGroupCoordinators for linked market groups
 * Each coordinator references its submarkets' MarketManagers
 */
const linkedGroupRegistry = new Map<string, LinkedGroupCoordinator>();

// =============================================================================
// Infrastructure
// =============================================================================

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
// MarketManager Functions (New Architecture)
// =============================================================================

/**
 * Get a MarketManager by market ID
 */
export function getMarketManager(marketId: string): MarketManager | undefined {
  return managerRegistry.get(marketId);
}

/**
 * Register a MarketManager
 */
export function registerMarketManager(manager: MarketManager): void {
  managerRegistry.set(manager.marketId, manager);
  console.log(`[State] Registered MarketManager: ${manager.marketId}`);
}

/**
 * Unregister a MarketManager (for cleanup)
 */
export function unregisterMarketManager(marketId: string): boolean {
  const deleted = managerRegistry.delete(marketId);
  if (deleted) {
    console.log(`[State] Unregistered MarketManager: ${marketId}`);
  }
  return deleted;
}

/**
 * Get all registered MarketManagers
 */
export function getAllMarketManagers(): MarketManager[] {
  return Array.from(managerRegistry.values());
}

/**
 * Get the number of registered MarketManagers
 */
export function getMarketManagerCount(): number {
  return managerRegistry.size;
}

// =============================================================================
// LinkedGroupCoordinator Functions (New Architecture)
// =============================================================================

/**
 * Get a LinkedGroupCoordinator by group ID
 */
export function getLinkedGroupCoordinator(groupId: string): LinkedGroupCoordinator | undefined {
  return linkedGroupRegistry.get(groupId);
}

/**
 * Register a LinkedGroupCoordinator
 */
export function registerLinkedGroupCoordinator(coordinator: LinkedGroupCoordinator): void {
  linkedGroupRegistry.set(coordinator.groupId, coordinator);
  console.log(`[State] Registered LinkedGroupCoordinator: ${coordinator.groupId}`);
}

/**
 * Unregister a LinkedGroupCoordinator (for cleanup)
 */
export function unregisterLinkedGroupCoordinator(groupId: string): boolean {
  const deleted = linkedGroupRegistry.delete(groupId);
  if (deleted) {
    console.log(`[State] Unregistered LinkedGroupCoordinator: ${groupId}`);
  }
  return deleted;
}

/**
 * Get all registered LinkedGroupCoordinators
 */
export function getAllLinkedGroupCoordinators(): LinkedGroupCoordinator[] {
  return Array.from(linkedGroupRegistry.values());
}

/**
 * Get the number of registered LinkedGroupCoordinators
 */
export function getLinkedGroupCoordinatorCount(): number {
  return linkedGroupRegistry.size;
}

/**
 * Get all MarketManagers for a linked group
 */
export function getSubmarketManagers(groupId: string): MarketManager[] {
  const group = linkedGroupRegistry.get(groupId);
  if (!group) return [];
  return group.getAllManagers();
}

// =============================================================================
// Unified Wallet Access (Transition Helper)
// =============================================================================

/**
 * Get the wallet for a market (unified interface during transition)
 *
 * This function provides backward compatibility:
 * - If market has a MarketManager, returns its wallet
 * - Otherwise, returns the global coordinator wallet
 *
 * @param marketId - Market ID
 * @returns The wallet to use for this market
 */
export function getMarketWallet(marketId: string): Wallet {
  const manager = managerRegistry.get(marketId);
  if (manager) {
    return manager.wallet;
  }
  // Fallback to global coordinator for legacy markets
  return coordinator;
}

/**
 * Check if a market uses the new MarketManager architecture
 */
export function hasMarketManager(marketId: string): boolean {
  return managerRegistry.has(marketId);
}

/**
 * Get state summary for debugging/monitoring
 */
export function getStateSummary(): {
  legacyMarkets: number;
  managedMarkets: number;
  linkedGroups: number;
  pendingMarkets: number;
  events: number;
} {
  return {
    legacyMarkets: marketRegistry.size,
    managedMarkets: managerRegistry.size,
    linkedGroups: linkedGroupRegistry.size,
    pendingMarkets: pendingMarkets.size,
    events: eventRegistry.size,
  };
}

// =============================================================================
// Constants
// =============================================================================

/** Order book server URL */
export const ORDERBOOK_URL = process.env.ORDERBOOK_URL || 'http://localhost:3003';
