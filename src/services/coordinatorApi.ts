/**
 * Coordinator API Client
 *
 * Frontend service to interact with the coordinator backend.
 */

import type { Market } from '../../types';

const COORDINATOR_URL = import.meta.env.VITE_COORDINATOR_API || 'http://localhost:3002';

export interface StoredMarket {
  id: string;
  question: string;
  contractAddress?: string;
  tokenAddress?: string;
  yesCategory?: string;
  yesCategoryTxid?: string;
  noCategory?: string;
  noCategoryTxid?: string;
  oraclePk: string;
  minResolutionBlock: number;
  createdAt: string;
  status: 'pending' | 'active' | 'resolved'; // Note: 'pending' is legacy, new markets are immediately 'active'
  genesisTxid?: string;
  activatedAt?: string;
  // Pre-minted supply (instant markets)
  totalSupply?: string;        // Total supply per token type (1B)
  yesCirculating?: string;     // YES tokens distributed to users
  noCirculating?: string;      // NO tokens distributed to users
  musdCollateral?: string;     // MUSD collected from distributions
  // Resolution
  outcome?: 'yes' | 'no';
  // Category/metadata fields
  category?: string;
  subcategory?: string;
  competition?: string;          // Sport league key (e.g., 'soccer_epl')
  competitionName?: string;      // Human-readable competition name
  description?: string;
  resolutionDate?: string;
  resolutionCriteria?: string;
  // Linked market group fields
  isPartOfGroup?: boolean;
  groupId?: string;
  groupName?: string;
  totalOutcomes?: number;
  linkedOutcomeIndex?: number;  // Which outcome this market represents (0-based)
  // MarketManager fields
  walletPublicKeyHash?: string;  // Market-specific coordinator PKH (for MarketManager architecture)
}

export interface ResolveMarketRequest {
  outcome: 0 | 1; // 0 = NO wins, 1 = YES wins
}

export interface ResolveMarketResponse {
  success: boolean;
  marketId: string;
  outcome: 0 | 1;
  outcomeLabel: string;
  txid: string;
  explorerUrl: string;
}

export interface CreateMarketRequest {
  question: string;
  minResolutionBlock?: number;
  category?: string;
  subcategory?: string;
  competition?: string;         // Sport league key (e.g., 'soccer_epl')
  description?: string;
  resolutionDate?: string;      // ISO date string
  resolutionCriteria?: string;
}

export interface CreateMarketResponse {
  success: boolean;
  market: StoredMarket;
  transactions: {
    yesPreGenesis: string;
    noPreGenesis: string;
    genesis: string;
  };
  orderBookRegistered: boolean;
  explorerUrl: string;
  message: string;
}

// =============================================================================
// Linked Markets (Multi-Outcome)
// =============================================================================

/**
 * Outcome input for linked markets
 * Each outcome can have its own description and resolution criteria
 */
export interface OutcomeInput {
  name: string;
  description?: string;
  resolutionCriteria?: string;
}

/**
 * Request to create a linked markets group
 */
export interface CreateLinkedMarketRequest {
  name: string;                    // Group name (e.g., "Man Utd vs Liverpool")
  description?: string;            // Group-level description
  outcomes: OutcomeInput[];        // Per-outcome name + optional description
  minResolutionBlock?: number;
  category?: string;
  subcategory?: string;
  competition?: string;            // Sport league key (e.g., 'soccer_epl')
  resolutionDate?: string;         // ISO date string
  resolutionCriteria?: string;
  autoActivate?: boolean;          // If true, instantly activate all markets (default: false)
}

/**
 * Response from creating a linked markets group
 */
export interface CreateLinkedMarketResponse {
  success: boolean;
  linkedMarkets: {
    id: string;
    name: string;
    description: string;
    outcomes: string[];
    marketIds: string[];
    status: 'pending' | 'active' | 'resolved';
    createdAt: string;
    category?: string;
    subcategory?: string;
    competition?: string;
    competitionName?: string;
    resolutionDate?: string;
    resolutionCriteria?: string;
  };
  markets: Array<{
    id: string;
    outcome: string;
    question: string;
  }>;
  message: string;
}

/**
 * Covenant info for BuyOrder contract reconstruction
 */
export interface CovenantInfo {
  lockTxid: string;        // Transaction ID where covenant UTXO was created
  lockVout: number;        // Output index of the covenant UTXO
  address: string;         // Covenant contract address
  makerPkh: string;        // Maker's public key hash (hex, 40 chars)
  price: string;           // Price per token used in covenant
  orderId?: string;        // Order ID in orderbook (for partial fill updates)
}

export interface DistributeTokensRequest {
  amount: string;           // Token amount to distribute
  yesRecipient: string;     // YES buyer's token address
  noRecipient: string;      // NO buyer's token address
  yesMusdAmount?: string;   // MUSD to collect from YES buyer
  noMusdAmount?: string;    // MUSD to collect from NO buyer
  yesCovenant?: CovenantInfo; // YES buyer's covenant info (for MUSD collection)
  noCovenant?: CovenantInfo;  // NO buyer's covenant info (for MUSD collection)
}

export interface DistributeTokensResponse {
  success: boolean;
  yesTxid: string;
  noTxid: string;
  amount: string;
  yesRecipient: string;
  noRecipient: string;
  yesCirculating: string;
  noCirculating: string;
  musdCollected: string;    // Actual MUSD collected from covenants
  explorerUrl: string;
}

export interface CoordinatorInfo {
  address: string;
  tokenAddress: string;
  balance?: {
    satoshis: string;
    utxoCount: number;
  };
  balanceError?: string;
}

export interface FeeWalletInfo {
  address: string;
  pkh: string;
  balance?: {
    satoshis: string;
    utxoCount: number;
  };
  balanceError?: string;
}

export interface BuyTokensRequest {
  amount: number;
  tokenType: 'yes' | 'no';
  recipientTokenAddress: string;
}

export interface BuyTokensResponse {
  success: boolean;
  txid: string;
  tokenType: string;
  amount: string;
  recipient: string;
  explorerUrl: string;
}

export interface MarketSupply {
  marketId: string;
  yesSupply: string;
  noSupply: string;
  yesCategoryTxid: string;
  noCategoryTxid: string;
}

export interface CoordinatorConfig {
  /** Coordinator's public key hash (hex string, 40 chars) */
  coordinatorPkh: string;
  /** MUSD token category (txid format, 64 chars) */
  musdCategory: string;
}

/**
 * Check if coordinator API is running
 */
export async function checkCoordinatorHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${COORDINATOR_URL}/`);
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Get coordinator info
 */
export async function getCoordinatorInfo(): Promise<CoordinatorInfo> {
  const response = await fetch(`${COORDINATOR_URL}/coordinator`);
  if (!response.ok) {
    throw new Error(`Failed to get coordinator info: ${response.status}`);
  }
  return response.json();
}

/**
 * Get fee wallet info
 */
export async function getFeeWalletInfo(): Promise<FeeWalletInfo> {
  const response = await fetch(`${COORDINATOR_URL}/fee-wallet`);
  if (!response.ok) {
    throw new Error(`Failed to get fee wallet info: ${response.status}`);
  }
  return response.json();
}

/**
 * List all markets
 */
export async function listMarkets(): Promise<StoredMarket[]> {
  const response = await fetch(`${COORDINATOR_URL}/markets`);
  if (!response.ok) {
    throw new Error(`Failed to list markets: ${response.status}`);
  }
  return response.json();
}

/**
 * Get a single market by ID
 */
export async function getMarket(id: string): Promise<StoredMarket> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${id}`);
  if (!response.ok) {
    throw new Error(`Market not found: ${id}`);
  }
  return response.json();
}

/**
 * Update off-chain market metadata
 */
export interface UpdateMarketMetadataRequest {
  question?: string;
  category?: string;
  subcategory?: string;
  description?: string;
  resolutionDate?: string;
  resolutionCriteria?: string;
  groupName?: string;
}

export async function updateMarketMetadata(
  id: string,
  fields: UpdateMarketMetadataRequest,
): Promise<StoredMarket> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error(err.error || `Failed to update market: ${response.status}`);
  }
  return response.json();
}

/**
 * Create a new market
 */
export async function createMarket(params: CreateMarketRequest): Promise<CreateMarketResponse> {
  const response = await fetch(`${COORDINATOR_URL}/markets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  
  const data = await response.json();
  
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to create market');
  }
  
  return data;
}

/**
 * Create a linked markets group (multi-outcome)
 * Creates multiple binary markets that are linked together
 */
export async function createLinkedMarket(
  params: CreateLinkedMarketRequest,
): Promise<CreateLinkedMarketResponse> {
  const response = await fetch(`${COORDINATOR_URL}/linked-markets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to create linked market');
  }

  return data;
}

/**
 * Buy tokens from the coordinator
 */
export async function buyTokens(
  marketId: string,
  params: BuyTokensRequest,
): Promise<BuyTokensResponse> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/buy`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  
  const data = await response.json();
  
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to buy tokens');
  }
  
  return data;
}

/**
 * Get coordinator's token supply for a market
 */
export async function getMarketSupply(marketId: string): Promise<MarketSupply> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/supply`);
  
  if (!response.ok) {
    throw new Error(`Failed to get market supply: ${response.status}`);
  }
  
  return response.json();
}

/**
 * Resolve a market with a specified outcome
 * Uses the oracle key on the server to sign the resolution
 */
export async function resolveMarket(
  marketId: string,
  params: ResolveMarketRequest,
): Promise<ResolveMarketResponse> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  
  const data = await response.json();
  
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to resolve market');
  }
  
  return data;
}

/**
 * Get coordinator configuration
 * Returns the coordinator's public key hash (for MintingOrder covenants)
 * and the MUSD token category
 */
export async function getCoordinatorConfig(): Promise<CoordinatorConfig> {
  const response = await fetch(`${COORDINATOR_URL}/config`);
  
  if (!response.ok) {
    throw new Error(`Failed to get coordinator config: ${response.status}`);
  }
  
  return response.json();
}

/**
 * Distribute pre-minted tokens to buyers
 * Called when cross-book matches occur (YES BUY + NO BUY)
 */
export async function distributeTokens(
  marketId: string,
  params: DistributeTokensRequest,
): Promise<DistributeTokensResponse> {
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/distribute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to distribute tokens');
  }

  return data;
}

// =============================================================================
// Covenant Order Cancellation
// =============================================================================

export interface CancelCovenantOrderRequest {
  covenantType: 'buy' | 'sell';
  lockTxid: string;
  lockVout: number;
  marketId?: string;
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh?: string;
    makerMusdPkh?: string;
    musdCategory: string;
    coordinatorPkh: string;
  };
}

export interface CancelCovenantOrderResponse {
  success: boolean;
  txid: string;
  message: string;
}

/**
 * Cancel a covenant order via the coordinator
 *
 * The coordinator signs and broadcasts the cancel transaction.
 * Funds are always returned to the maker (enforced by contract).
 */
export async function cancelCovenantOrder(
  params: CancelCovenantOrderRequest,
): Promise<CancelCovenantOrderResponse> {
  const response = await fetch(`${COORDINATOR_URL}/orders/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'Failed to cancel order');
  }

  return data;
}

// =============================================================================
// Faucet (Testing)
// =============================================================================

export interface ClaimMusdResponse {
  success: boolean;
  txid?: string;
  amount?: string;
  recipient?: string;
  message?: string;
  code?: string;
}

/**
 * Claim tMUSD from the faucet
 *
 * Requests 1000 tMUSD from the coordinator's faucet.
 * The coordinator will transfer tokens to the provided address.
 */
export async function claimMusd(recipientAddress: string): Promise<ClaimMusdResponse> {
  const response = await fetch(`${COORDINATOR_URL}/faucet/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ recipientAddress }),
  });

  const data = await response.json();

  if (!response.ok) {
    return {
      success: false,
      code: data.code || 'UNKNOWN_ERROR',
      message: data.message || 'Failed to claim MUSD',
    };
  }

  return data;
}

// =============================================================================
// Redemption History
// =============================================================================

export interface RedemptionRecord {
  id: string;
  market_id: string;
  user_address: string;
  token_type: 'yes' | 'no';
  amount: string;
  musd_received: string;
  txid: string;
  created_at: number;
}

export interface RecordRedemptionRequest {
  marketId: string;
  userAddress: string;
  tokenType: 'yes' | 'no';
  amount: string;
  musdReceived: string;
  txid: string;
}

/**
 * Record a redemption to server-side storage
 */
export async function recordRedemption(
  params: RecordRedemptionRequest,
): Promise<{ success: boolean; redemption: RedemptionRecord }> {
  const response = await fetch(`${COORDINATOR_URL}/redemptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to record redemption');
  }
  return data;
}

/**
 * Get redemptions for a user and market
 */
export async function getRedemptions(
  marketId: string,
  userAddress: string,
): Promise<RedemptionRecord[]> {
  const response = await fetch(
    `${COORDINATOR_URL}/redemptions/market/${encodeURIComponent(marketId)}/user/${encodeURIComponent(userAddress)}`
  );

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to get redemptions');
  }
  return data.redemptions;
}

/**
 * Get all redemptions for a user
 */
export async function getUserRedemptions(
  userAddress: string,
  limit?: number,
): Promise<RedemptionRecord[]> {
  const url = new URL(`${COORDINATOR_URL}/redemptions/user/${encodeURIComponent(userAddress)}`);
  if (limit) url.searchParams.set('limit', limit.toString());

  const response = await fetch(url.toString());
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Failed to get redemptions');
  }
  return data.redemptions;
}

// =============================================================================
// Sports API (Oracle Sports Database)
// =============================================================================

export interface SportsMatch {
  eventId: string;
  sportKey: string;
  sportTitle: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  status: string;
  completed: boolean;
  homeScore: number | null;
  awayScore: number | null;
  result: string | null;
}

/**
 * Fetch upcoming matches from the oracle sports database
 */
export async function getSportsMatches(sportKey?: string): Promise<SportsMatch[]> {
  const url = sportKey
    ? `${COORDINATOR_URL}/sports-api/matches?sportKey=${sportKey}`
    : `${COORDINATOR_URL}/sports-api/matches`;
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to fetch matches');
  return data.matches;
}

// =============================================================================
// Market Transformation Utilities
// =============================================================================

/**
 * Transform a StoredMarket (from backend) to a Market (frontend type)
 *
 * @param stored - The StoredMarket from the coordinator API
 * @param options - Optional overrides for price data
 */
export function transformStoredMarketToMarket(
  stored: StoredMarket,
  options?: {
    probYes?: number | null;
    probNo?: number | null;
    volume?: number;
    liquidity?: number;
  },
): Market {
  // Extract outcome label from question pattern "Does 'X' win?" for linked markets
  const outcomeMatch = stored.question.match(/Does ["'](.+?)["'] win/i);
  const outcomeLabel = outcomeMatch ? outcomeMatch[1] : undefined;

  return {
    id: stored.id,
    question: stored.question,
    category: stored.category || 'Other',
    subCategory: stored.subcategory,
    volume: options?.volume ?? 0,
    endDate: stored.resolutionDate || stored.createdAt,
    probYes: options?.probYes ?? null,
    probNo: options?.probNo ?? null,
    liquidity: options?.liquidity ?? 0,
    description: stored.description || stored.question,
    // Resolution metadata
    resolutionDate: stored.resolutionDate,
    resolutionCriteria: stored.resolutionCriteria,
    // Linked market group fields
    isPartOfGroup: stored.isPartOfGroup,
    groupId: stored.groupId,
    groupName: stored.groupName,
    totalOutcomes: stored.totalOutcomes,
    // Outcome label for grouped display
    outcomeLabel,
    sortOrder: stored.linkedOutcomeIndex,
    // On-chain fields
    tokenCategory: stored.yesCategory,
    contractAddress: stored.contractAddress,
    // Status
    status: stored.status,
    outcome: stored.outcome,
  };
}

/**
 * Transform an array of StoredMarkets to Markets
 */
export function transformStoredMarketsToMarkets(
  storedMarkets: StoredMarket[],
  priceData?: Map<string, { probYes: number | null; probNo: number | null; volume?: number; liquidity?: number }>,
): Market[] {
  return storedMarkets.map((stored) => {
    const prices = priceData?.get(stored.id);
    return transformStoredMarketToMarket(stored, prices);
  });
}
