/**
 * LinkedGroupCoordinator - Group-Level Coordination for Linked Markets
 *
 * Linked markets represent multiple mutually exclusive outcomes as separate
 * binary YES/NO markets. For example, "Who wins the election?" becomes
 * N binary markets: "Does Candidate A win?", "Does Candidate B win?", etc.
 *
 * The LinkedGroupCoordinator:
 * - Does NOT own a wallet (each submarket has its own via MarketManager)
 * - Coordinates group-level operations (resolve all, status aggregation)
 * - Holds references to the MarketManagers for each outcome
 * - Enforces the constraint that exactly one outcome wins
 */

import { MarketManager, ResolveResult } from './MarketManager.js';

/**
 * Configuration for creating a LinkedGroupCoordinator
 */
export interface LinkedGroupConfig {
  submarketIds: string[];
  outcomeNames: string[];
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  winningOutcomeIndex?: number;

  // Metadata
  name: string;
  description: string;
  category?: string;
  subcategory?: string;
  competition?: string;
  competitionName?: string;
  resolutionDate?: string;
  resolutionCriteria?: string;
}

/**
 * Result of resolving a linked market group
 */
export interface GroupResolutionResult {
  marketId: string;
  outcomeName: string;
  outcomeIndex: number;
  outcome: 'yes' | 'no';
  txid: string;
  success: boolean;
  error?: string;
}

/**
 * Aggregated status across all submarkets in a group
 */
export type LinkedGroupStatus = 'pending' | 'active' | 'partially_active' | 'resolved';

/**
 * LinkedGroupCoordinator class - coordinates a group of linked binary markets
 */
export class LinkedGroupCoordinator {
  readonly groupId: string;
  readonly name: string;
  readonly description: string;
  readonly oraclePk: string;
  readonly minResolutionBlock: number;

  // Parallel arrays: outcomeNames[i] corresponds to submarketIds[i] and managers[i]
  readonly outcomeNames: string[];
  submarketIds: string[]; // Not readonly - set during creation

  // Metadata
  readonly category?: string;
  readonly subcategory?: string;
  readonly competition?: string;
  readonly competitionName?: string;
  readonly resolutionDate?: string;
  readonly resolutionCriteria?: string;

  // State
  private managers: (MarketManager | null)[];
  private status: 'pending' | 'active' | 'resolved';
  private winningOutcomeIndex?: number;
  private resolvedAt?: string;

  constructor(groupId: string, config: LinkedGroupConfig) {
    this.groupId = groupId;
    this.name = config.name;
    this.description = config.description;
    this.oraclePk = config.oraclePk;
    this.minResolutionBlock = config.minResolutionBlock;
    this.outcomeNames = [...config.outcomeNames];
    this.submarketIds = [...config.submarketIds];
    this.category = config.category;
    this.subcategory = config.subcategory;
    this.competition = config.competition;
    this.competitionName = config.competitionName;
    this.resolutionDate = config.resolutionDate;
    this.resolutionCriteria = config.resolutionCriteria;
    this.status = config.status;
    this.winningOutcomeIndex = config.winningOutcomeIndex;

    // Initialize manager slots as null (will be attached later)
    this.managers = new Array(config.outcomeNames.length).fill(null);
  }

  // ===========================================================================
  // Manager Attachment
  // ===========================================================================

  /**
   * Attach a MarketManager to a specific outcome slot
   *
   * @param outcomeIndex - Index of the outcome (0-based)
   * @param manager - The MarketManager for this outcome
   * @throws Error if index is out of range or manager ID doesn't match
   */
  attachManager(outcomeIndex: number, manager: MarketManager): void {
    if (outcomeIndex < 0 || outcomeIndex >= this.managers.length) {
      throw new Error(
        `Invalid outcome index ${outcomeIndex}. ` +
          `Valid range: 0-${this.managers.length - 1}`
      );
    }

    const expectedMarketId = this.submarketIds[outcomeIndex];
    if (expectedMarketId && manager.marketId !== expectedMarketId) {
      throw new Error(
        `Manager marketId mismatch for outcome ${outcomeIndex}. ` +
          `Expected: ${expectedMarketId}, Got: ${manager.marketId}`
      );
    }

    // Verify manager thinks it's part of this group
    const linkedContext = manager.getLinkedContext();
    if (!linkedContext) {
      console.warn(
        `[LinkedGroupCoordinator] Warning: Manager ${manager.marketId} ` +
          `doesn't have linked context set`
      );
    } else if (linkedContext.groupId !== this.groupId) {
      throw new Error(
        `Manager ${manager.marketId} belongs to different group. ` +
          `Expected: ${this.groupId}, Got: ${linkedContext.groupId}`
      );
    }

    this.managers[outcomeIndex] = manager;
  }

  /**
   * Get a MarketManager for a specific outcome
   *
   * @param outcomeIndex - Index of the outcome (0-based)
   * @returns The MarketManager or null if not attached
   */
  getManager(outcomeIndex: number): MarketManager | null {
    if (outcomeIndex < 0 || outcomeIndex >= this.managers.length) {
      return null;
    }
    return this.managers[outcomeIndex];
  }

  /**
   * Get all attached MarketManagers
   */
  getAllManagers(): MarketManager[] {
    return this.managers.filter((m): m is MarketManager => m !== null);
  }

  /**
   * Check if all MarketManagers are attached
   */
  isFullyAttached(): boolean {
    return this.managers.every((m) => m !== null);
  }

  /**
   * Get the number of outcomes in this group
   */
  getOutcomeCount(): number {
    return this.outcomeNames.length;
  }

  // ===========================================================================
  // Group-Level Operations
  // ===========================================================================

  /**
   * Resolve all submarkets in this group
   *
   * Resolution logic:
   * - Winner's market (at winningOutcomeIndex): YES wins, NO loses
   * - All other markets: NO wins, YES loses
   *
   * @param winningOutcomeIndex - Index of the winning outcome (0-based)
   * @param oracleSignature - Oracle's signature (used for all submarkets)
   * @returns Array of resolution results, one per submarket
   */
  async resolveAll(
    winningOutcomeIndex: number,
    oracleSignature: Uint8Array
  ): Promise<GroupResolutionResult[]> {
    // Validate state
    if (!this.isFullyAttached()) {
      const attached = this.managers.filter((m) => m !== null).length;
      throw new Error(
        `Cannot resolve: Only ${attached}/${this.managers.length} ` +
          `MarketManagers are attached`
      );
    }

    if (this.status === 'resolved') {
      throw new Error(
        `Group ${this.groupId} is already resolved. ` +
          `Winning outcome was: ${this.outcomeNames[this.winningOutcomeIndex!]}`
      );
    }

    if (winningOutcomeIndex < 0 || winningOutcomeIndex >= this.managers.length) {
      throw new Error(
        `Invalid winning outcome index ${winningOutcomeIndex}. ` +
          `Valid range: 0-${this.managers.length - 1}`
      );
    }

    const results: GroupResolutionResult[] = [];

    // Resolve each submarket
    for (let i = 0; i < this.managers.length; i++) {
      const manager = this.managers[i]!;
      const isWinner = i === winningOutcomeIndex;
      const outcome: 'yes' | 'no' = isWinner ? 'yes' : 'no';

      try {
        // Note: Full implementation will call manager.resolve()
        // For now, we just record the intended outcome
        // The actual resolution happens in the route handler

        results.push({
          marketId: this.submarketIds[i],
          outcomeName: this.outcomeNames[i],
          outcomeIndex: i,
          outcome,
          txid: '', // Will be set by route handler
          success: true,
        });
      } catch (error) {
        results.push({
          marketId: this.submarketIds[i],
          outcomeName: this.outcomeNames[i],
          outcomeIndex: i,
          outcome,
          txid: '',
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
        // Continue with other markets - partial resolution is better than none
      }
    }

    // Update group state (even if some resolutions failed)
    this.status = 'resolved';
    this.winningOutcomeIndex = winningOutcomeIndex;
    this.resolvedAt = new Date().toISOString();

    return results;
  }

  // ===========================================================================
  // Status and State Accessors
  // ===========================================================================

  /**
   * Get the aggregated status across all submarkets
   */
  getGroupStatus(): LinkedGroupStatus {
    // If explicitly marked as resolved, return that
    if (this.status === 'resolved') return 'resolved';

    const attachedManagers = this.getAllManagers();
    if (attachedManagers.length === 0) return 'pending';

    const statuses = attachedManagers.map((m) => m.getStatus());

    if (statuses.every((s) => s === 'resolved')) return 'resolved';
    if (statuses.every((s) => s === 'active')) return 'active';
    if (statuses.some((s) => s === 'active')) return 'partially_active';
    return 'pending';
  }

  /**
   * Get circulating supplies for each outcome
   *
   * @returns Map of outcome name to circulating supply
   */
  getCirculatingSupplies(): Map<string, { yes: bigint; no: bigint }> {
    const supplies = new Map<string, { yes: bigint; no: bigint }>();

    for (let i = 0; i < this.managers.length; i++) {
      const manager = this.managers[i];
      if (manager) {
        supplies.set(this.outcomeNames[i], manager.getCirculatingSupply());
      }
    }

    return supplies;
  }

  /**
   * Get the winning outcome index (only valid if resolved)
   */
  getWinningOutcomeIndex(): number | undefined {
    return this.winningOutcomeIndex;
  }

  /**
   * Get the winning outcome name (only valid if resolved)
   */
  getWinningOutcomeName(): string | undefined {
    if (this.winningOutcomeIndex === undefined) return undefined;
    return this.outcomeNames[this.winningOutcomeIndex];
  }

  /**
   * Get the resolution timestamp (only valid if resolved)
   */
  getResolvedAt(): string | undefined {
    return this.resolvedAt;
  }

  // ===========================================================================
  // Utility Methods
  // ===========================================================================

  /**
   * Get a summary of this group for logging/API responses
   */
  toSummary(): object {
    return {
      groupId: this.groupId,
      name: this.name,
      outcomes: this.outcomeNames,
      submarketIds: this.submarketIds,
      status: this.getGroupStatus(),
      winningOutcomeIndex: this.winningOutcomeIndex,
      winningOutcomeName: this.getWinningOutcomeName(),
      attachedManagers: this.getAllManagers().length,
      totalOutcomes: this.outcomeNames.length,
      fullyAttached: this.isFullyAttached(),
    };
  }

  /**
   * Get detailed info for each outcome
   */
  getOutcomeDetails(): Array<{
    index: number;
    name: string;
    marketId: string;
    isAttached: boolean;
    status?: string;
    yesCirculating?: string;
    noCirculating?: string;
  }> {
    return this.outcomeNames.map((name, i) => {
      const manager = this.managers[i];
      if (manager) {
        const supply = manager.getCirculatingSupply();
        return {
          index: i,
          name,
          marketId: this.submarketIds[i],
          isAttached: true,
          status: manager.getStatus(),
          yesCirculating: supply.yes.toString(),
          noCirculating: supply.no.toString(),
        };
      }
      return {
        index: i,
        name,
        marketId: this.submarketIds[i],
        isAttached: false,
      };
    });
  }
}

/**
 * Create a LinkedGroupCoordinator configuration from LinkedMarkets data
 */
export function createLinkedGroupConfig(
  linkedMarkets: {
    name: string;
    description: string;
    outcomes: string[];
    marketIds: string[];
    oraclePk: string;
    minResolutionBlock: number;
    status: 'pending' | 'active' | 'resolved';
    winningOutcomeIndex?: number;
    category?: string;
    subcategory?: string;
    competition?: string;
    competitionName?: string;
    resolutionDate?: string;
    resolutionCriteria?: string;
  }
): LinkedGroupConfig {
  return {
    name: linkedMarkets.name,
    description: linkedMarkets.description,
    outcomeNames: linkedMarkets.outcomes,
    submarketIds: linkedMarkets.marketIds,
    oraclePk: linkedMarkets.oraclePk,
    minResolutionBlock: linkedMarkets.minResolutionBlock,
    status: linkedMarkets.status,
    winningOutcomeIndex: linkedMarkets.winningOutcomeIndex,
    category: linkedMarkets.category,
    subcategory: linkedMarkets.subcategory,
    competition: linkedMarkets.competition,
    competitionName: linkedMarkets.competitionName,
    resolutionDate: linkedMarkets.resolutionDate,
    resolutionCriteria: linkedMarkets.resolutionCriteria,
  };
}
