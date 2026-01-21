/**
 * Coordinator Types
 *
 * Type definitions for the coordinator server's in-memory registries.
 */

import type { MintingNftUtxo } from '../sdk/types.js';

/**
 * Stored market (in-memory registry)
 * Uses instant market creation with pre-minted tokens
 */
export interface StoredMarket {
  id: string;
  question: string;
  oraclePk: string;
  minResolutionBlock: number;
  createdAt: string;

  // Status: 'active' immediately after creation (instant markets)
  // Legacy 'pending' status no longer used for new markets
  // 'resolved' when market has been resolved with an outcome
  status: 'pending' | 'active' | 'resolved';

  // Linked markets fields (when part of a multi-outcome group)
  linkedGroupId?: string;        // ID of the LinkedMarkets group
  linkedOutcomeIndex?: number;   // Which outcome this market represents (0-based)

  // Category/metadata fields
  category?: string;             // Top-level category (Sports, Politics, Crypto, etc.)
  subcategory?: string;          // Sub-category (Tennis, US Elections, Bitcoin, etc.)
  competition?: string;          // Competition/league key (e.g., 'soccer_epl' for The Odds API)
  competitionName?: string;      // Human-readable competition name
  description?: string;          // Extended market description
  resolutionDate?: string;       // Expected resolution date (ISO string)
  resolutionCriteria?: string;   // Clear rules for how market resolves

  // Linked market group fields (for multi-outcome markets)
  isPartOfGroup?: boolean;       // Is this market part of a linked group?
  groupId?: string;              // ID of the linked market group
  groupName?: string;            // Human-readable group name
  totalOutcomes?: number;        // How many markets in the group

  // Market fields (set on creation for instant markets)
  contractAddress?: string;
  tokenAddress?: string;
  yesCategory?: string;           // Token category (hex, little-endian)
  yesCategoryTxid?: string;       // Genesis txid for YES tokens
  noCategory?: string;            // Token category (hex, little-endian)
  noCategoryTxid?: string;        // Genesis txid for NO tokens
  genesisTxid?: string;           // Genesis TX (creates all tokens)
  activatedAt?: string;

  // Pre-minted supply (instant markets)
  totalSupply?: string;           // Total supply per token type (1B)
  yesCirculating?: string;        // YES tokens distributed to users
  noCirculating?: string;         // NO tokens distributed to users
  musdCollateral?: string;        // MUSD collected from distributions

  // Legacy fields (for backwards compatibility)
  yesMintingNftUtxo?: MintingNftUtxo;
  noMintingNftUtxo?: MintingNftUtxo;
  yesMintedSupply?: string;
  noMintedSupply?: string;

  // Resolution
  outcome?: 'yes' | 'no';
  resolutionTxid?: string;
  resolvedAt?: string;

  // Wallet derivation (for MarketManager architecture)
  walletDerivationIndex?: number;      // HD derivation index
  walletDerivationType?: 'binary' | 'linked';  // Market type for derivation path
  walletPublicKeyHash?: string;        // Wallet's public key hash (for verification)
}

/**
 * Stored event (in-memory registry)
 * Supports both pending and active events
 */
export interface StoredEvent {
  id: string;
  name: string;
  description: string;
  outcomes: string[];
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  createdAt: string;

  // Active event fields (set after activation)
  contractAddress?: string;
  tokenAddress?: string;
  marketIds?: string[];
  outcomeCategories?: Array<{
    index: number;
    name: string;
    categoryTxid: string;
    categoryHex: string;
  }>;
  activatedAt?: string;
  genesisTxid?: string;
  totalCollateral?: string;

  // Resolution fields
  winningOutcome?: number;
  resolvedAt?: string;
  resolutionTxid?: string;
}

/**
 * Linked Binary Markets
 *
 * Instead of a complex multi-outcome contract, we use multiple linked binary markets.
 * Each outcome becomes its own "Does X win?" YES/NO market.
 *
 * Benefits:
 * - Reuses proven ConditionalTokensMVP contract
 * - Each market has independent 1:1 collateral (guaranteed redemption)
 * - Arbitrage opportunities keep prices balanced (sum → 1.0)
 * - Simpler implementation, less validation needed
 *
 * Resolution:
 * - Oracle declares ONE winner
 * - Winner's market: YES wins (NO holders lose)
 * - All other markets: NO wins (YES holders lose)
 */
export interface LinkedMarkets {
  id: string;
  name: string;
  description: string;
  outcomes: string[];           // ["Candidate A", "Candidate B", "Candidate C", ...]
  marketIds: string[];          // IDs of the linked binary markets (same order as outcomes)
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  createdAt: string;

  // Category/metadata fields (shared by all linked markets)
  category?: string;            // Top-level category
  subcategory?: string;         // Sub-category
  competition?: string;         // Competition/league key for The Odds API
  competitionName?: string;     // Human-readable competition name
  resolutionDate?: string;      // Expected resolution date (ISO string)
  resolutionCriteria?: string;  // Clear rules for how market resolves

  // Resolution fields
  winningOutcomeIndex?: number; // Index of the winning outcome (0-based)
  resolvedAt?: string;
}
