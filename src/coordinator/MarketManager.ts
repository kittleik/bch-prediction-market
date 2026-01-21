/**
 * MarketManager - Per-Market Wallet and State Encapsulation
 *
 * Each market (binary or linked submarket) has its own MarketManager instance
 * that holds an isolated wallet derived via HD paths. This eliminates UTXO
 * contention between markets.
 *
 * The MarketManager encapsulates:
 * - Wallet (private key, addresses)
 * - Market state (status, circulating supply)
 * - Token operations (distribute, resolve, redeem)
 * - Linked market context (if part of a group)
 */

import type { Wallet } from '../../scripts/common.js';

/**
 * Market state tracked by the MarketManager
 */
export interface MarketState {
  status: 'pending' | 'active' | 'resolved';
  yesCirculating: bigint;
  noCirculating: bigint;
  totalSupply: bigint;
  musdCollateral: bigint;

  // Contract and token info
  contractAddress?: string;
  yesCategory?: string;
  noCategory?: string;
  genesisTxid?: string;

  // Resolution
  outcome?: 'yes' | 'no';
  resolutionTxid?: string;
  resolvedAt?: string;

  // Linked market context (if part of a group)
  linkedGroupId?: string;
  linkedOutcomeIndex?: number;
}

/**
 * Result of a token distribution operation
 */
export interface DistributeResult {
  success: boolean;
  txid?: string;
  error?: string;
  yesDistributed?: bigint;
  noDistributed?: bigint;
}

/**
 * Result of a market resolution operation
 */
export interface ResolveResult {
  success: boolean;
  txid?: string;
  error?: string;
  outcome?: 'yes' | 'no';
}

/**
 * Result of a token redemption operation
 */
export interface RedeemResult {
  success: boolean;
  txid?: string;
  error?: string;
  musdRedeemed?: bigint;
}

/**
 * MarketManager class - manages a single market's wallet and state
 */
export class MarketManager {
  readonly marketId: string;
  readonly wallet: Wallet;
  readonly derivationIndex: number;
  readonly derivationType: 'binary' | 'linked';
  private state: MarketState;

  constructor(
    marketId: string,
    wallet: Wallet,
    derivationIndex: number,
    derivationType: 'binary' | 'linked',
    initialState: MarketState
  ) {
    this.marketId = marketId;
    this.wallet = wallet;
    this.derivationIndex = derivationIndex;
    this.derivationType = derivationType;
    this.state = { ...initialState };
  }

  // ===========================================================================
  // State Accessors
  // ===========================================================================

  /**
   * Get the current circulating supply of YES and NO tokens
   */
  getCirculatingSupply(): { yes: bigint; no: bigint } {
    return {
      yes: this.state.yesCirculating,
      no: this.state.noCirculating,
    };
  }

  /**
   * Get the total token supply (usually 1 billion)
   */
  getTotalSupply(): bigint {
    return this.state.totalSupply;
  }

  /**
   * Get the current market status
   */
  getStatus(): MarketState['status'] {
    return this.state.status;
  }

  /**
   * Get the market outcome (only valid if status is 'resolved')
   */
  getOutcome(): 'yes' | 'no' | undefined {
    return this.state.outcome;
  }

  /**
   * Get contract address
   */
  getContractAddress(): string | undefined {
    return this.state.contractAddress;
  }

  /**
   * Get token categories
   */
  getTokenCategories(): { yes?: string; no?: string } {
    return {
      yes: this.state.yesCategory,
      no: this.state.noCategory,
    };
  }

  /**
   * Check if this market is part of a linked group
   */
  isLinkedSubmarket(): boolean {
    return this.derivationType === 'linked' && !!this.state.linkedGroupId;
  }

  /**
   * Get linked market context (groupId and outcome index)
   * Returns null if not a linked submarket
   */
  getLinkedContext(): { groupId: string; outcomeIndex: number } | null {
    if (!this.state.linkedGroupId || this.state.linkedOutcomeIndex === undefined) {
      return null;
    }
    return {
      groupId: this.state.linkedGroupId,
      outcomeIndex: this.state.linkedOutcomeIndex,
    };
  }

  /**
   * Get the full current state (for serialization/debugging)
   */
  getState(): Readonly<MarketState> {
    return { ...this.state };
  }

  // ===========================================================================
  // State Mutators (internal use)
  // ===========================================================================

  /**
   * Update the market state
   * Used internally after successful operations
   */
  updateState(updates: Partial<MarketState>): void {
    this.state = { ...this.state, ...updates };
  }

  /**
   * Record tokens distributed to a user
   */
  recordDistribution(side: 'yes' | 'no', amount: bigint): void {
    if (side === 'yes') {
      this.state.yesCirculating += amount;
    } else {
      this.state.noCirculating += amount;
    }
  }

  /**
   * Record MUSD collateral received
   */
  recordCollateral(amount: bigint): void {
    this.state.musdCollateral += amount;
  }

  /**
   * Mark market as resolved
   */
  markResolved(outcome: 'yes' | 'no', txid: string): void {
    this.state.status = 'resolved';
    this.state.outcome = outcome;
    this.state.resolutionTxid = txid;
    this.state.resolvedAt = new Date().toISOString();
  }

  // ===========================================================================
  // Token Operations (delegated to route handlers for now)
  // ===========================================================================
  //
  // Note: The actual transaction building logic remains in the route handlers
  // (marketActions.ts) for Phase 1. These methods will be fully implemented
  // when we refactor the routes in Phase 5-6.
  //
  // For now, these methods are placeholders that document the intended interface.
  // The routes will use manager.wallet directly for signing operations.

  /**
   * Distribute tokens to a recipient
   *
   * @param recipient - Recipient's token address
   * @param amount - Amount of tokens to distribute
   * @param side - 'yes' or 'no' tokens
   * @returns Distribution result with txid
   *
   * Note: Implementation will be added in Phase 5 when routes are refactored
   */
  async distribute(
    _recipient: string,
    _amount: bigint,
    _side: 'yes' | 'no'
  ): Promise<DistributeResult> {
    // TODO: Implement in Phase 5
    // This will move logic from marketActions.ts distribute endpoint
    throw new Error('MarketManager.distribute() not yet implemented - use route handler');
  }

  /**
   * Resolve the market with an outcome
   *
   * @param outcome - The winning outcome ('yes' or 'no')
   * @param oracleSignature - Oracle's signature on the outcome
   * @returns Resolution result with txid
   *
   * Note: Implementation will be added in Phase 5 when routes are refactored
   */
  async resolve(
    _outcome: 'yes' | 'no',
    _oracleSignature: Uint8Array
  ): Promise<ResolveResult> {
    // TODO: Implement in Phase 5
    // This will move logic from marketActions.ts resolve endpoint
    throw new Error('MarketManager.resolve() not yet implemented - use route handler');
  }

  /**
   * Process a token redemption
   *
   * @param holder - Token holder's address
   * @param amount - Amount of tokens to redeem
   * @returns Redemption result with txid
   *
   * Note: Implementation will be added in Phase 5 when routes are refactored
   */
  async redeem(_holder: string, _amount: bigint): Promise<RedeemResult> {
    // TODO: Implement in Phase 5
    // This will move logic from marketActions.ts redeem endpoint
    throw new Error('MarketManager.redeem() not yet implemented - use route handler');
  }

  // ===========================================================================
  // Utility Methods
  // ===========================================================================

  /**
   * Get a summary of this market manager for logging
   */
  toSummary(): object {
    return {
      marketId: this.marketId,
      derivationType: this.derivationType,
      derivationIndex: this.derivationIndex,
      walletAddress: this.wallet.address,
      status: this.state.status,
      yesCirculating: this.state.yesCirculating.toString(),
      noCirculating: this.state.noCirculating.toString(),
      isLinked: this.isLinkedSubmarket(),
      linkedGroupId: this.state.linkedGroupId,
    };
  }
}

/**
 * Create initial state for a new market
 */
export function createInitialMarketState(options: {
  totalSupply?: bigint;
  contractAddress?: string;
  yesCategory?: string;
  noCategory?: string;
  genesisTxid?: string;
  linkedGroupId?: string;
  linkedOutcomeIndex?: number;
}): MarketState {
  return {
    status: 'pending',
    yesCirculating: 0n,
    noCirculating: 0n,
    totalSupply: options.totalSupply ?? 1_000_000_000n,
    musdCollateral: 0n,
    contractAddress: options.contractAddress,
    yesCategory: options.yesCategory,
    noCategory: options.noCategory,
    genesisTxid: options.genesisTxid,
    linkedGroupId: options.linkedGroupId,
    linkedOutcomeIndex: options.linkedOutcomeIndex,
  };
}

/**
 * Create an active state for a market that's ready for trading
 */
export function createActiveMarketState(options: {
  totalSupply?: bigint;
  contractAddress: string;
  yesCategory: string;
  noCategory: string;
  genesisTxid: string;
  linkedGroupId?: string;
  linkedOutcomeIndex?: number;
}): MarketState {
  return {
    status: 'active',
    yesCirculating: 0n,
    noCirculating: 0n,
    totalSupply: options.totalSupply ?? 1_000_000_000n,
    musdCollateral: 0n,
    contractAddress: options.contractAddress,
    yesCategory: options.yesCategory,
    noCategory: options.noCategory,
    genesisTxid: options.genesisTxid,
    linkedGroupId: options.linkedGroupId,
    linkedOutcomeIndex: options.linkedOutcomeIndex,
  };
}
