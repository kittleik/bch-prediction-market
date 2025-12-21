/**
 * BCH Prediction Market - SDK Types
 * 
 * Core types and interfaces for the prediction market SDK.
 */

import { Contract, ElectrumNetworkProvider, Utxo } from 'cashscript';

/**
 * Market status enum
 */
export enum MarketStatus {
  Unresolved = 'unresolved',
  Resolved = 'resolved',
}

/**
 * Market outcome enum
 */
export enum MarketOutcome {
  No = 0,
  Yes = 1,
}

// =============================================================================
// Pre-Minted Market Types (Instant Market Creation)
// =============================================================================

/** Total token supply for each outcome (1 billion with 6 decimals) */
export const TOTAL_TOKEN_SUPPLY = 1_000_000_000_000_000n;

/** Token decimals (same as MUSD) */
export const TOKEN_DECIMALS = 6;

/**
 * A prediction market with pre-minted tokens
 * 
 * Markets are created instantly with full token supply (1B YES + 1B NO).
 * All tokens start with the coordinator and are distributed on order matches.
 */
export interface InstantMarket {
  /** Unique market identifier */
  id: string;
  /** Market question/description */
  question: string;
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
  /** YES token category */
  yesCategory: TokenCategory;
  /** NO token category */
  noCategory: TokenCategory;
  /** Contract instance (for resolution) */
  contract: Contract;
  /** Contract address (for receiving BCH/state NFT) */
  address: string;
  /** Contract token address */
  tokenAddress: string;
  /** Creation timestamp */
  createdAt: Date;
  /** Genesis transaction ID */
  genesisTxid: string;
  /** Total supply (same for YES and NO) */
  totalSupply: bigint;
  /** YES tokens distributed to users */
  yesCirculating: bigint;
  /** NO tokens distributed to users */
  noCirculating: bigint;
  /** Total MUSD collateral collected */
  musdCollateral: bigint;
}

/**
 * Parameters for creating a new instant market
 */
export interface CreateInstantMarketParams {
  /** Human-readable market question/description */
  question: string;
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
}

/**
 * Result of instant market creation
 */
export interface CreateInstantMarketResult {
  /** The created market */
  market: InstantMarket;
  /** Pre-genesis transaction ID for YES category */
  yesPreGenesisTxid: string;
  /** Pre-genesis transaction ID for NO category */
  noPreGenesisTxid: string;
  /** Combined genesis transaction ID */
  genesisTxid: string;
}

/**
 * Parameters for token distribution (when orders match)
 */
export interface DistributeTokensParams {
  /** Market ID */
  marketId: string;
  /** Amount of tokens to distribute (same for YES and NO) */
  amount: bigint;
  /** Recipient for YES tokens (token-aware address) */
  yesRecipient: string;
  /** Recipient for NO tokens (token-aware address) */
  noRecipient: string;
  /** YES buyer's covenant info */
  yesCovenant?: {
    txid: string;
    vout: number;
    address: string;
  };
  /** NO buyer's covenant info */
  noCovenant?: {
    txid: string;
    vout: number;
    address: string;
  };
}

/**
 * Result of token distribution
 */
export interface DistributeTokensResult {
  /** YES token distribution transaction ID */
  yesTxid: string;
  /** NO token distribution transaction ID */
  noTxid: string;
  /** Amount distributed */
  amount: bigint;
  /** Updated circulating supply (YES) */
  yesCirculating: bigint;
  /** Updated circulating supply (NO) */
  noCirculating: bigint;
}

// =============================================================================
// Legacy Types (for backwards compatibility during transition)
// =============================================================================

/**
 * @deprecated Use InstantMarket instead. Markets are now created instantly.
 */
export enum MarketActivationStatus {
  Pending = 'pending',
  Active = 'active',
}

/**
 * @deprecated No longer needed - tokens are pre-minted at genesis.
 */
export interface MintingNftUtxo {
  txid: string;
  vout: number;
  satoshis?: bigint;
}

/**
 * @deprecated Use CreateInstantMarketParams instead.
 */
export interface RegisterMarketParams {
  question: string;
  oraclePk: Uint8Array;
  minResolutionBlock: number;
}

/**
 * @deprecated Markets no longer have a pending state.
 */
export interface PendingMarket {
  id: string;
  question: string;
  oraclePk: Uint8Array;
  minResolutionBlock: number;
  status: MarketActivationStatus.Pending;
  createdAt: Date;
}

/**
 * @deprecated Use InstantMarket instead.
 */
export interface ActiveMarket {
  id: string;
  question: string;
  oraclePk: Uint8Array;
  minResolutionBlock: number;
  status: MarketActivationStatus.Active;
  yesCategory: TokenCategory;
  noCategory: TokenCategory;
  contract: Contract;
  address: string;
  tokenAddress: string;
  createdAt: Date;
  activatedAt: Date;
  genesisTxid: string;
  yesMintingNftUtxo: MintingNftUtxo;
  noMintingNftUtxo: MintingNftUtxo;
  yesMintedSupply: bigint;
  noMintedSupply: bigint;
  musdCollateral?: bigint;
}

/**
 * @deprecated Use InstantMarket instead.
 */
export type AnyMarket = PendingMarket | ActiveMarket | InstantMarket;

/**
 * Type guard for InstantMarket
 */
export function isInstantMarket(market: AnyMarket): market is InstantMarket {
  return 'totalSupply' in market && 'yesCirculating' in market;
}

/**
 * @deprecated Use isInstantMarket instead.
 */
export function isActiveMarket(market: AnyMarket): market is ActiveMarket {
  return 'status' in market && (market as any).status === MarketActivationStatus.Active;
}

/**
 * @deprecated Markets no longer have a pending state.
 */
export function isPendingMarket(market: AnyMarket): market is PendingMarket {
  return 'status' in market && (market as any).status === MarketActivationStatus.Pending;
}

/**
 * @deprecated Use BuyOrder covenant instead.
 */
export interface ActivationOrder {
  wallet: {
    privateKey: Uint8Array;
    publicKey: Uint8Array;
    address: string;
    tokenAddress: string;
  };
  tokenType: OrderTokenType;
  amount: bigint;
  musdAmount: bigint;
  bchAmount?: bigint;
  recipientTokenAddress?: string;
  mintingOrderCovenant?: {
    lockTxid: string;
    lockVout: number;
    covenantAddress: string;
    lockedMusdAmount: bigint;
  };
}

/**
 * @deprecated Use CreateInstantMarketResult instead.
 */
export interface ActivateMarketResult {
  market: ActiveMarket;
  yesPreGenesisTxid: string;
  noPreGenesisTxid: string;
  genesisTxid: string;
}

/**
 * Token category information
 */
export interface TokenCategory {
  /** Token category ID (32 bytes, from genesis txid) */
  categoryId: Uint8Array;
  /** Category ID as hex string */
  categoryHex: string;
  /** Genesis transaction ID (reversed byte order) */
  genesisTxid: string;
}

/**
 * Contract state stored in NFT commitment
 * Format: resolved (1 byte) + outcome (1 byte) + resolutionBlock (4 bytes)
 */
export interface ContractState {
  /** Whether the market has been resolved */
  resolved: boolean;
  /** Winning outcome (only valid if resolved) */
  outcome: MarketOutcome;
  /** Block height when resolved (0 if unresolved) */
  resolutionBlock: number;
}

/**
 * Market creation parameters
 */
export interface CreateMarketParams {
  /** Human-readable market question/description */
  question: string;
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
  /** Initial BCH funding for contract (in satoshis) */
  initialFunding?: bigint;
}

/**
 * Minting NFT info for token creation
 */
export interface MintingNftInfo {
  /** UTXO containing the minting NFT */
  utxo: {
    txid: string;
    vout: number;
    satoshis: bigint;
  };
  /** Token category (32 bytes) */
  category: string;
  /** Whether this NFT is held by coordinator (vs contract) */
  heldByCoordinator: boolean;
}

/**
 * A deployed prediction market (PRE-MINT model)
 * 
 * Token supply is created at genesis time and held by the contract.
 * Users "buy" from the supply by depositing BCH.
 */
export interface Market {
  /** Unique market identifier (derived from contract address) */
  id: string;
  /** Market question/description */
  question: string;
  /** Oracle's public key */
  oraclePk: Uint8Array;
  /** Minimum resolution block */
  minResolutionBlock: number;
  /** YES token category */
  yesCategory: TokenCategory;
  /** NO token category */
  noCategory: TokenCategory;
  /** Contract instance */
  contract: Contract;
  /** Contract address (for receiving BCH) */
  address: string;
  /** Contract token address (for receiving tokens) */
  tokenAddress: string;
  /** Creation timestamp */
  createdAt: Date;
  /** Genesis transaction IDs used to create this market */
  genesisTxids: {
    yes: string;
    no: string;
  };
  /** State NFT category (for tracking contract state) */
  stateNftCategory?: string;
  /** Total token supply (fixed at genesis) */
  tokenSupply?: bigint;
  // Legacy fields (for backwards compatibility)
  /** @deprecated Use stateNftCategory instead */
  yesMintingNft?: MintingNftInfo;
  /** @deprecated No longer needed in pre-mint model */
  noMintingNft?: MintingNftInfo;
}

/**
 * Market state (current on-chain status)
 */
export interface MarketState {
  /** Current contract state */
  state: ContractState;
  /** BCH balance in contract (satoshis) */
  balance: bigint;
  /** Total YES tokens in circulation */
  yesSupply?: bigint;
  /** Total NO tokens in circulation */
  noSupply?: bigint;
}

/**
 * Token genesis result
 */
export interface TokenGenesisResult {
  /** Transaction ID of genesis tx */
  txid: string;
  /** Token category (txid as bytes, little-endian) */
  category: TokenCategory;
  /** UTXO containing the minting NFT */
  mintingUtxo: Utxo;
}

/**
 * Market creation result
 */
export interface CreateMarketResult {
  /** Created market */
  market: Market;
  /** YES token genesis result */
  yesGenesis: TokenGenesisResult;
  /** NO token genesis result */
  noGenesis: TokenGenesisResult;
  /** Contract deployment txid */
  deployTxid: string;
}

/**
 * Mint parameters
 */
export interface MintParams {
  /** Amount of BCH to deposit (satoshis) */
  depositAmount: bigint;
  /** Recipient address for YES/NO tokens */
  recipientAddress: string;
}

/**
 * Mint result
 */
export interface MintResult {
  /** Transaction ID */
  txid: string;
  /** YES tokens minted */
  yesAmount: bigint;
  /** NO tokens minted */
  noAmount: bigint;
}

/**
 * Redeem parameters
 */
export interface RedeemParams {
  /** Amount of winning tokens to redeem */
  redeemAmount: bigint;
  /** Token UTXOs to spend */
  tokenUtxos: Utxo[];
}

/**
 * Redeem result
 */
export interface RedeemResult {
  /** Transaction ID */
  txid: string;
  /** BCH received (satoshis) */
  bchReceived: bigint;
}

/**
 * Resolution parameters
 */
export interface ResolveParams {
  /** Block height of oracle data */
  blockHeight: number;
  /** Winning outcome */
  outcome: MarketOutcome;
  /** Oracle signature over message */
  oracleSignature: Uint8Array;
}

/**
 * Resolution result
 */
export interface ResolveResult {
  /** Transaction ID */
  txid: string;
  /** Final outcome */
  outcome: MarketOutcome;
  /** Resolution block */
  resolutionBlock: number;
}

/**
 * Wallet interface for SDK operations
 */
export interface MarketWallet {
  /** Public key (33 bytes compressed) */
  publicKey: Uint8Array;
  /** Address for receiving BCH */
  address: string;
  /** Token address for receiving CashTokens */
  tokenAddress: string;
  /** Sign a transaction input (returns SignatureTemplate or similar) */
  signatureTemplate: any;
}

/**
 * Network configuration
 */
export type NetworkType = 'mainnet' | 'chipnet';

// =============================================================================
// Multi-Outcome Event Types
// =============================================================================

/**
 * Event status for multi-outcome markets
 */
export enum EventStatus {
  /** Event registered but no tokens created yet */
  Pending = 'pending',
  /** Event activated, tokens exist on-chain */
  Active = 'active',
  /** Event resolved with a winning outcome */
  Resolved = 'resolved',
}

/**
 * Definition of a single outcome in a multi-outcome event
 */
export interface OutcomeDefinition {
  /** Index of this outcome (0, 1, 2...) */
  index: number;
  /** Human-readable name (e.g., "Home Win", "Draw", "Away Win") */
  name: string;
  /** Market ID for this outcome (set after creation) */
  marketId?: string;
  /** Token category for this outcome (set after activation) */
  tokenCategory?: TokenCategory;
  /** Current implied probability (from YES price, 0-1) */
  impliedProbability?: number;
}

/**
 * A pending multi-outcome event (before activation)
 * 
 * No on-chain transactions have occurred yet.
 * Token categories are unknown until activation.
 */
export interface PendingEvent {
  /** Unique event identifier */
  id: string;
  /** Event name (e.g., "Team A vs Team B") */
  name: string;
  /** Event description */
  description: string;
  /** List of possible outcomes */
  outcomes: OutcomeDefinition[];
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
  /** Event status - always 'pending' for this type */
  status: EventStatus.Pending;
  /** Creation timestamp */
  createdAt: Date;
}

/**
 * An active multi-outcome event (after activation, tokens exist)
 * 
 * First trades have occurred across outcomes:
 * - Token category created for each outcome
 * - Shared contract deployed with BCH collateral
 * - Minting NFTs held by coordinator for future mints
 */
export interface ActiveEvent {
  /** Unique event identifier */
  id: string;
  /** Event name */
  name: string;
  /** Event description */
  description: string;
  /** List of outcomes with token categories */
  outcomes: OutcomeDefinition[];
  /** Oracle's public key */
  oraclePk: Uint8Array;
  /** Minimum resolution block */
  minResolutionBlock: number;
  /** Event status - always 'active' for this type */
  status: EventStatus.Active;
  /** Shared contract for all outcomes */
  contract: Contract;
  /** Contract address (for receiving BCH) */
  address: string;
  /** Contract token address */
  tokenAddress: string;
  /** Creation timestamp */
  createdAt: Date;
  /** Activation timestamp */
  activatedAt: Date;
  /** Genesis transaction ID */
  genesisTxid: string;
  /** Individual markets for each outcome */
  markets: ActiveMarket[];
  /** Total BCH collateral in contract */
  totalCollateral: bigint;
}

/**
 * A resolved multi-outcome event
 */
export interface ResolvedEvent {
  /** Unique event identifier */
  id: string;
  /** Event name */
  name: string;
  /** Event description */
  description: string;
  /** List of outcomes */
  outcomes: OutcomeDefinition[];
  /** Oracle's public key */
  oraclePk: Uint8Array;
  /** Minimum resolution block */
  minResolutionBlock: number;
  /** Event status - always 'resolved' for this type */
  status: EventStatus.Resolved;
  /** Contract instance */
  contract: Contract;
  /** Contract address */
  address: string;
  /** Contract token address */
  tokenAddress: string;
  /** Creation timestamp */
  createdAt: Date;
  /** Activation timestamp */
  activatedAt: Date;
  /** Resolution timestamp */
  resolvedAt: Date;
  /** Genesis transaction ID */
  genesisTxid: string;
  /** Resolution transaction ID */
  resolutionTxid: string;
  /** Index of winning outcome */
  winningOutcome: number;
  /** Individual markets for each outcome */
  markets: ActiveMarket[];
}

/**
 * Union type for any event state
 */
export type AnyEvent = PendingEvent | ActiveEvent | ResolvedEvent;

/**
 * Type guard to check if an event is pending
 */
export function isPendingEvent(event: AnyEvent): event is PendingEvent {
  return event.status === EventStatus.Pending;
}

/**
 * Type guard to check if an event is active
 */
export function isActiveEvent(event: AnyEvent): event is ActiveEvent {
  return event.status === EventStatus.Active;
}

/**
 * Type guard to check if an event is resolved
 */
export function isResolvedEvent(event: AnyEvent): event is ResolvedEvent {
  return event.status === EventStatus.Resolved;
}

/**
 * Parameters for creating a new multi-outcome event
 */
export interface CreateEventParams {
  /** Event name (e.g., "Team A vs Team B") */
  name: string;
  /** Event description */
  description: string;
  /** List of outcome names (e.g., ["Home Win", "Draw", "Away Win"]) */
  outcomes: string[];
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
}

/**
 * Order for a specific outcome during event activation
 */
export interface OutcomeOrder {
  /** Index of the outcome (0, 1, 2...) */
  outcomeIndex: number;
  /** Wallet providing MUSD funding */
  wallet: {
    privateKey: Uint8Array;
    publicKey: Uint8Array;
    address: string;
    tokenAddress: string;
  };
  /** Amount of tokens to receive */
  amount: bigint;
  /** MUSD to pay as collateral */
  musdAmount: bigint;
  /** @deprecated Use musdAmount instead */
  bchAmount?: bigint;
  /** Override address to receive tokens (optional) */
  recipientTokenAddress?: string;
}

/**
 * Result of event activation
 */
export interface ActivateEventResult {
  /** The now-active event */
  event: ActiveEvent;
  /** Pre-genesis transaction IDs for each outcome */
  preGenesisTxids: string[];
  /** Combined genesis + distribution transaction ID */
  genesisTxid: string;
}

/**
 * Multi-outcome contract state stored in NFT commitment
 * Format: resolved (1) + winningOutcome (1) + resolutionBlock (4) + winningCategory (32) = 38 bytes
 */
export interface MultiOutcomeContractState {
  /** Whether the event has been resolved */
  resolved: boolean;
  /** Index of winning outcome (only valid if resolved) */
  winningOutcome: number;
  /** Block height when resolved (0 if unresolved) */
  resolutionBlock: number;
  /** Token category of winning outcome (only valid if resolved) */
  winningCategory?: string;
}

/**
 * Parameters for resolving a multi-outcome event
 */
export interface ResolveEventParams {
  /** Block height of oracle data */
  blockHeight: number;
  /** Index of winning outcome (0 to numOutcomes-1) */
  winningOutcome: number;
  /** Oracle signature over message (eventId + blockHeight + winningOutcome) */
  oracleSignature: Uint8Array;
}

/**
 * Result of event resolution
 */
export interface ResolveEventResult {
  /** Resolution transaction ID */
  txid: string;
  /** Index of winning outcome */
  winningOutcome: number;
  /** Name of winning outcome */
  winningOutcomeName: string;
  /** Resolution block */
  resolutionBlock: number;
}

/**
 * Event probability summary
 */
export interface EventProbabilities {
  /** Probability for each outcome */
  outcomes: Array<{
    index: number;
    name: string;
    probability: number;
    marketId: string;
  }>;
  /** Sum of all probabilities (should be ~1.0) */
  total: number;
  /** Whether arbitrage opportunity exists (total != ~1.0) */
  arbitrageOpportunity: boolean;
  /** Type of arbitrage if exists */
  arbitrageType?: 'underpriced' | 'overpriced';
}

/**
 * Helper to create initial multi-outcome contract state (unresolved event)
 * Format: resolved (0x00) + winningOutcome (0x00) + resolutionBlock (0x00000000) + padding (32 bytes)
 */
export function createInitialMultiOutcomeState(): Uint8Array {
  // resolved (1) + winningOutcome (1) + resolutionBlock (4) + empty winningCategory (32)
  return new Uint8Array(38);
}

/**
 * Parse multi-outcome contract state from NFT commitment
 */
export function parseMultiOutcomeState(commitment: string | Uint8Array): MultiOutcomeContractState {
  let bytes: Uint8Array;
  
  if (typeof commitment === 'string') {
    const hex = commitment.replace(/^0x/, '');
    bytes = new Uint8Array(hex.match(/.{1,2}/g)?.map(b => parseInt(b, 16)) || []);
  } else {
    bytes = commitment;
  }
  
  if (bytes.length < 6) {
    return {
      resolved: false,
      winningOutcome: 0,
      resolutionBlock: 0,
    };
  }
  
  const resolved = bytes[0] === 0x01;
  const winningOutcome = bytes[1];
  
  const view = new DataView(bytes.buffer, bytes.byteOffset + 2, 4);
  const resolutionBlock = view.getUint32(0, true);
  
  let winningCategory: string | undefined;
  if (resolved && bytes.length >= 38) {
    winningCategory = Array.from(bytes.slice(6, 38))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  
  return {
    resolved,
    winningOutcome,
    resolutionBlock,
    winningCategory,
  };
}

/**
 * Encode multi-outcome contract state to NFT commitment
 */
export function encodeMultiOutcomeState(
  state: MultiOutcomeContractState,
  winningCategoryHex?: string
): Uint8Array {
  const buffer = new ArrayBuffer(38);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  
  view.setUint8(0, state.resolved ? 0x01 : 0x00);
  view.setUint8(1, state.winningOutcome);
  view.setUint32(2, state.resolutionBlock, true);
  
  if (winningCategoryHex) {
    const categoryBytes = new Uint8Array(
      winningCategoryHex.match(/.{1,2}/g)?.map(b => parseInt(b, 16)) || []
    );
    bytes.set(categoryBytes.slice(0, 32), 6);
  }
  
  return bytes;
}

// =============================================================================
// CLOB Secondary Trading Types
// =============================================================================

/**
 * Order side - BUY or SELL tokens
 */
export enum OrderSide {
  /** Sell tokens for BCH */
  Sell = 0,
  /** Buy tokens with BCH */
  Buy = 1,
}

/**
 * Token type in an order
 */
export enum OrderTokenType {
  YES = 'YES',
  NO = 'NO',
}

/**
 * Order status in the order book
 */
export enum OrderStatus {
  /** Order is active and can be matched */
  Open = 'open',
  /** Order is partially filled */
  PartiallyFilled = 'partially_filled',
  /** Order is completely filled */
  Filled = 'filled',
  /** Order was cancelled by maker */
  Cancelled = 'cancelled',
  /** Order expired */
  Expired = 'expired',
}

/**
 * Order type - Limit or Market
 */
export enum OrderType {
  /** Limit order with specific price */
  Limit = 'limit',
  /** Market order (fill at best available price) */
  Market = 'market',
}

/**
 * Limit order for secondary trading
 * 
 * Signed off-chain, settled on-chain atomically.
 * Price is in satoshis per token (1-99 = probability %).
 */
export interface Order {
  /** Order creator's token address */
  maker: string;
  /** Order creator's public key (33 bytes compressed) - optional for wallet orders */
  makerPk?: Uint8Array;
  /** Buy or sell tokens */
  side: OrderSide;
  /** Token category hex (YES or NO token) */
  tokenCategory: string;
  /** Token type (YES or NO) - for convenience */
  tokenType: OrderTokenType;
  /** Order type (Limit or Market) */
  orderType?: OrderType;
  /** Token amount to trade */
  amount: bigint;
  /** Price per token in satoshis (e.g., 60 = 60% implied probability) */
  price: bigint;
  /** Unique order ID for replay protection */
  nonce: bigint;
  /** Unix timestamp when order expires (checked off-chain) */
  expiry: bigint;
  /** Maker's signature over order data (set after signing) - string format from wallet */
  signature?: string | Uint8Array;
  /** Amount already filled */
  filledAmount?: bigint;
  /** Order status */
  status?: OrderStatus;
  /** Creation timestamp */
  createdAt?: Date;
}

/**
 * Serialized order data format (57 bytes)
 * Used for signing and contract verification
 * 
 * Format:
 *   - bytes1 side: 0x00 = SELL, 0x01 = BUY
 *   - bytes32 tokenCategory: Token category (little-endian)
 *   - bytes8 amount: Token amount (little-endian int64)
 *   - bytes8 price: Price per token in sats (little-endian int64)
 *   - bytes8 nonce: Unique order ID (little-endian int64)
 */
export const ORDER_DATA_SIZE = 57;

/**
 * Parameters for creating a new order
 */
export interface CreateOrderParams {
  /** Buy or sell tokens */
  side: OrderSide;
  /** Which token to trade (YES or NO) */
  tokenType: OrderTokenType;
  /** Token amount to trade */
  amount: bigint;
  /** Price per token in satoshis */
  price: bigint;
  /** Block height when order expires (optional, default: current + 1000) */
  expiry?: number;
}

/**
 * Result of matching two orders
 */
export interface MatchResult {
  /** The maker (passive) order */
  makerOrder: Order;
  /** The taker (active) order */
  takerOrder: Order;
  /** Amount that can be filled */
  fillAmount: bigint;
  /** Total BCH to exchange */
  bchAmount: bigint;
  /** Whether this is a full or partial fill */
  isPartialFill: boolean;
}

/**
 * Result of executing a matched trade
 */
export interface TradeResult {
  /** Transaction ID */
  txid: string;
  /** Amount of tokens traded */
  tokenAmount: bigint;
  /** Amount of BCH exchanged */
  bchAmount: bigint;
  /** Maker order after trade */
  makerOrder: Order;
  /** Taker order after trade */
  takerOrder: Order;
}

/**
 * Order book for a single token type (YES or NO)
 */
export interface OrderBook {
  /** Token type */
  tokenType: OrderTokenType;
  /** Buy orders sorted by price descending (best bid first) */
  bids: Order[];
  /** Sell orders sorted by price ascending (best ask first) */
  asks: Order[];
}

/**
 * Market order book (both YES and NO)
 */
export interface MarketOrderBook {
  /** YES token order book */
  yes: OrderBook;
  /** NO token order book */
  no: OrderBook;
  /** Best bid/ask for YES */
  yesBestBid?: bigint;
  yesBestAsk?: bigint;
  /** Best bid/ask for NO */
  noBestBid?: bigint;
  noBestAsk?: bigint;
  /** Implied probability from YES prices */
  impliedProbability?: number;
}

/**
 * Helper to create initial contract state (unresolved market)
 */
export function createInitialState(): Uint8Array {
  // resolved (0x00) + outcome (0x00) + resolutionBlock (0x00000000)
  return new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

/**
 * Parse contract state from NFT commitment
 * Handles both hex string and Uint8Array formats
 */
export function parseContractState(commitment: string | Uint8Array): ContractState {
  let bytes: Uint8Array;
  
  if (typeof commitment === 'string') {
    // Convert hex string to bytes
    const hex = commitment.replace(/^0x/, '');
    bytes = new Uint8Array(hex.match(/.{1,2}/g)?.map(b => parseInt(b, 16)) || []);
  } else {
    bytes = commitment;
  }
  
  if (bytes.length < 6) {
    // Return default unresolved state
    return {
      resolved: false,
      outcome: MarketOutcome.No,
      resolutionBlock: 0,
    };
  }
  
  const resolved = bytes[0] === 0x01;
  const outcome = bytes[1] as MarketOutcome;
  
  // Parse block height (little-endian 4 bytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset + 2, 4);
  const resolutionBlock = view.getUint32(0, true);
  
  return {
    resolved,
    outcome,
    resolutionBlock,
  };
}

/**
 * Encode contract state to NFT commitment
 */
export function encodeContractState(state: ContractState): Uint8Array {
  const buffer = new ArrayBuffer(6);
  const view = new DataView(buffer);
  
  view.setUint8(0, state.resolved ? 0x01 : 0x00);
  view.setUint8(1, state.outcome);
  view.setUint32(2, state.resolutionBlock, true);
  
  return new Uint8Array(buffer);
}

// =============================================================================
// Order Serialization Helpers
// =============================================================================

/**
 * Encode order data to a message string for wallet signing
 * This is the human-readable format used with WalletConnect
 */
export function encodeOrderMessage(order: Pick<Order, 'side' | 'tokenCategory' | 'tokenType' | 'amount' | 'price' | 'nonce' | 'expiry'>): string {
  const parts = [
    `BCH Prediction Market Order`,
    `Side: ${order.side === OrderSide.Buy ? 'BUY' : 'SELL'}`,
    `Token: ${order.tokenType}`,
    `Category: ${order.tokenCategory}`,
    `Amount: ${order.amount.toString()}`,
    `Price: ${order.price.toString()}`,
    `Nonce: ${order.nonce.toString()}`,
    `Expiry: ${order.expiry.toString()}`,
  ];
  return parts.join('\n');
}

/**
 * Decode order message back to data (for verification)
 */
export function decodeOrderMessage(message: string): Partial<Order> {
  const lines = message.split('\n');
  const result: Partial<Order> = {};
  
  for (const line of lines) {
    const [key, value] = line.split(': ');
    switch (key) {
      case 'Side':
        result.side = value === 'BUY' ? OrderSide.Buy : OrderSide.Sell;
        break;
      case 'Token':
        result.tokenType = value as OrderTokenType;
        break;
      case 'Category':
        result.tokenCategory = value;
        break;
      case 'Amount':
        result.amount = BigInt(value);
        break;
      case 'Price':
        result.price = BigInt(value);
        break;
      case 'Nonce':
        result.nonce = BigInt(value);
        break;
      case 'Expiry':
        result.expiry = BigInt(value);
        break;
    }
  }
  
  return result;
}

/**
 * Serialize order data for signing (57 bytes)
 * 
 * Format:
 *   - bytes1 side: 0x00 = SELL, 0x01 = BUY
 *   - bytes32 tokenCategory: Token category (as hex, converted to bytes)
 *   - bytes8 amount: Token amount (little-endian int64)
 *   - bytes8 price: Price per token (little-endian int64)
 *   - bytes8 nonce: Unique order ID (little-endian int64)
 */
export function serializeOrderData(order: Order): Uint8Array {
  const buffer = new ArrayBuffer(ORDER_DATA_SIZE);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  
  // byte 0: side
  view.setUint8(0, order.side);
  
  // bytes 1-32: tokenCategory (32 bytes)
  const categoryBytes = hexToBytes(order.tokenCategory);
  bytes.set(categoryBytes, 1);
  
  // bytes 33-40: amount (int64 little-endian)
  writeBigInt64LE(view, 33, order.amount);
  
  // bytes 41-48: price (int64 little-endian)
  writeBigInt64LE(view, 41, order.price);
  
  // bytes 49-56: nonce (int64 little-endian)
  writeBigInt64LE(view, 49, order.nonce);
  
  return bytes;
}

/**
 * Deserialize order data from bytes
 */
export function deserializeOrderData(data: Uint8Array): {
  side: OrderSide;
  tokenCategory: string;
  amount: bigint;
  price: bigint;
  nonce: bigint;
} {
  if (data.length < ORDER_DATA_SIZE) {
    throw new Error(`Invalid order data size: ${data.length}, expected ${ORDER_DATA_SIZE}`);
  }
  
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  
  const side = view.getUint8(0) as OrderSide;
  const tokenCategory = bytesToHex(data.slice(1, 33));
  const amount = readBigInt64LE(view, 33);
  const price = readBigInt64LE(view, 41);
  const nonce = readBigInt64LE(view, 49);
  
  return { side, tokenCategory, amount, price, nonce };
}

/**
 * Generate a unique nonce for an order
 */
export function generateOrderNonce(): bigint {
  // Use timestamp + random for uniqueness
  const timestamp = BigInt(Date.now());
  const random = BigInt(Math.floor(Math.random() * 1000000));
  return timestamp * 1000000n + random;
}

/**
 * Check if two orders can be matched
 * 
 * Orders match when:
 * - Same token category
 * - Opposite sides (one buy, one sell)
 * - Buy price >= Sell price
 */
export function canMatchOrders(order1: Order, order2: Order): boolean {
  // Must be same token
  if (order1.tokenCategory !== order2.tokenCategory) {
    return false;
  }
  
  // Must be opposite sides
  if (order1.side === order2.side) {
    return false;
  }
  
  // Both must be open or partially filled
  const validStatuses = [OrderStatus.Open, OrderStatus.PartiallyFilled, undefined];
  if (!validStatuses.includes(order1.status) || !validStatuses.includes(order2.status)) {
    return false;
  }
  
  // Determine buy and sell orders
  const buyOrder = order1.side === OrderSide.Buy ? order1 : order2;
  const sellOrder = order1.side === OrderSide.Sell ? order1 : order2;
  
  // Buy price must be >= sell price
  return buyOrder.price >= sellOrder.price;
}

/**
 * Calculate the fill amount and BCH for a match
 */
export function calculateMatchFill(
  makerOrder: Order,
  takerOrder: Order,
): { fillAmount: bigint; bchAmount: bigint; price: bigint } {
  // Available amounts
  const makerAvailable = makerOrder.amount - (makerOrder.filledAmount ?? 0n);
  const takerAvailable = takerOrder.amount - (takerOrder.filledAmount ?? 0n);
  
  // Fill amount is minimum of both
  const fillAmount = makerAvailable < takerAvailable ? makerAvailable : takerAvailable;
  
  // Price is maker's price (maker sets the price, taker accepts it)
  const price = makerOrder.price;
  
  // BCH amount
  const bchAmount = fillAmount * price;
  
  return { fillAmount, bchAmount, price };
}

// =============================================================================
// Internal Helpers
// =============================================================================

function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.replace(/^0x/, '');
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(cleanHex.substr(i * 2, 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function writeBigInt64LE(view: DataView, offset: number, value: bigint): void {
  // Write as two 32-bit values (little-endian)
  const low = Number(value & 0xffffffffn);
  const high = Number((value >> 32n) & 0xffffffffn);
  view.setUint32(offset, low, true);
  view.setUint32(offset + 4, high, true);
}

function readBigInt64LE(view: DataView, offset: number): bigint {
  const low = BigInt(view.getUint32(offset, true));
  const high = BigInt(view.getUint32(offset + 4, true));
  return (high << 32n) | low;
}

