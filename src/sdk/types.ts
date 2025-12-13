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
// On-the-Fly Minting Types (NEW)
// =============================================================================

/**
 * Market activation status
 * 
 * Markets start as 'pending' (off-chain only) and become 'active'
 * when the first complementary orders match and tokens are created.
 */
export enum MarketActivationStatus {
  /** Market registered but no tokens created yet */
  Pending = 'pending',
  /** First trade completed, tokens exist on-chain */
  Active = 'active',
}

/**
 * UTXO reference for minting NFTs
 * Used to track the coordinator's ability to mint more tokens
 */
export interface MintingNftUtxo {
  txid: string;
  vout: number;
  satoshis?: bigint;
}

/**
 * A pending market (before first trade activates it)
 * 
 * No on-chain transactions have occurred yet.
 * Token categories are unknown until activation.
 */
export interface PendingMarket {
  /** Unique market identifier */
  id: string;
  /** Market question/description */
  question: string;
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
  /** Market activation status - always 'pending' for this type */
  status: MarketActivationStatus.Pending;
  /** Creation timestamp */
  createdAt: Date;
}

/**
 * An active market (after first trade, tokens exist)
 * 
 * First complementary trade has occurred:
 * - YES/NO token categories created
 * - Contract deployed with BCH collateral
 * - Minting NFTs held by coordinator for future mints
 */
export interface ActiveMarket {
  /** Unique market identifier */
  id: string;
  /** Market question/description */
  question: string;
  /** Oracle's public key */
  oraclePk: Uint8Array;
  /** Minimum resolution block */
  minResolutionBlock: number;
  /** Market activation status - always 'active' for this type */
  status: MarketActivationStatus.Active;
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
  /** Creation timestamp (when registered) */
  createdAt: Date;
  /** Activation timestamp (when first trade happened) */
  activatedAt: Date;
  /** Genesis transaction ID (combined genesis + distribution) */
  genesisTxid: string;
  /** YES minting NFT UTXO (for future on-demand minting) */
  yesMintingNftUtxo: MintingNftUtxo;
  /** NO minting NFT UTXO (for future on-demand minting) */
  noMintingNftUtxo: MintingNftUtxo;
  /** Total YES tokens minted so far */
  yesMintedSupply: bigint;
  /** Total NO tokens minted so far */
  noMintedSupply: bigint;
}

/**
 * Union type for any market (pending or active)
 */
export type AnyMarket = PendingMarket | ActiveMarket;

/**
 * Type guard to check if a market is active
 */
export function isActiveMarket(market: AnyMarket): market is ActiveMarket {
  return market.status === MarketActivationStatus.Active;
}

/**
 * Type guard to check if a market is pending
 */
export function isPendingMarket(market: AnyMarket): market is PendingMarket {
  return market.status === MarketActivationStatus.Pending;
}

/**
 * Parameters for registering a new market (off-chain only)
 */
export interface RegisterMarketParams {
  /** Human-readable market question/description */
  question: string;
  /** Oracle's public key (33 bytes compressed) */
  oraclePk: Uint8Array;
  /** Minimum block height for resolution */
  minResolutionBlock: number;
}

/**
 * First trade order for market activation
 * Represents one side of the complementary match
 */
export interface ActivationOrder {
  /** Wallet providing BCH funding and signing (coordinator-controlled for demo) */
  wallet: {
    privateKey: Uint8Array;
    publicKey: Uint8Array;
    address: string;
    tokenAddress: string;
  };
  /** Token type this user wants (YES or NO) */
  tokenType: OrderTokenType;
  /** Amount of tokens to receive */
  amount: bigint;
  /** BCH to pay (amount * price per token) */
  bchAmount: bigint;
  /** 
   * Override address to receive tokens (optional)
   * If provided, tokens go here instead of wallet.tokenAddress
   * Used when funding wallet differs from the actual user's wallet
   */
  recipientTokenAddress?: string;
}

/**
 * Result of market activation (first trade)
 */
export interface ActivateMarketResult {
  /** The now-active market */
  market: ActiveMarket;
  /** Pre-genesis transaction ID for YES category */
  yesPreGenesisTxid: string;
  /** Pre-genesis transaction ID for NO category */
  noPreGenesisTxid: string;
  /** Combined genesis + distribution transaction ID */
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

