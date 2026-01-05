/**
 * BCH Prediction Market - Order Book Types
 * 
 * Types for the order book service API and WebSocket events.
 */

import { Order, OrderSide, OrderTokenType, OrderStatus, MatchResult, TradeResult } from '../sdk/types.js';

// =============================================================================
// Order Book Types
// =============================================================================

/**
 * Unique order ID (market-specific)
 */
export type OrderId = string;

/**
 * Market ID (from contract address)
 */
export type MarketId = string;

/**
 * Order with additional book metadata
 */
export interface BookOrder extends Order {
  /** Unique order ID */
  id: OrderId;
  /** Market this order belongs to */
  marketId: MarketId;
  // Covenant-locked order fields
  /** Transaction ID of the covenant lock */
  lockTxid?: string;
  /** Output index of the covenant UTXO */
  lockVout?: number;
  /** Covenant contract address */
  covenantAddress?: string;
  /** Type of covenant (buy or sell) */
  covenantType?: 'buy' | 'sell';
  /** Maker's public key hash (for BuyOrder covenant reconstruction) */
  makerPkh?: string;
  /** Price per token used in covenant (for reconstruction) */
  covenantPrice?: string;
  /** Token category (LE hex) used when creating the covenant (for reconstruction) */
  covenantTokenCategory?: string;
}

/**
 * Order book level (price + aggregate quantity)
 */
export interface OrderBookLevel {
  /** Price in satoshis */
  price: bigint;
  /** Total quantity at this price */
  quantity: bigint;
  /** Number of orders at this level */
  orderCount: number;
}

/**
 * Order book snapshot
 */
export interface OrderBookSnapshot {
  /** Market ID */
  marketId: MarketId;
  /** Token type */
  tokenType: OrderTokenType;
  /** Bid levels (highest to lowest price) */
  bids: OrderBookLevel[];
  /** Ask levels (lowest to highest price) */
  asks: OrderBookLevel[];
  /** Best bid price */
  bestBid?: bigint;
  /** Best ask price */
  bestAsk?: bigint;
  /** Spread (ask - bid) */
  spread?: bigint;
  /** Timestamp */
  timestamp: Date;
}

/**
 * Market summary
 */
export interface MarketSummary {
  /** Market ID */
  id: MarketId;
  /** Contract address */
  contractAddress: string;
  /** YES token category */
  yesCategory: string;
  /** NO token category */
  noCategory: string;
  /** YES best bid/ask */
  yesBestBid?: bigint;
  yesBestAsk?: bigint;
  /** NO best bid/ask */
  noBestBid?: bigint;
  noBestAsk?: bigint;
  /** Implied probability (from YES price) */
  impliedProbability?: number;
  /** 24hr volume in BCH */
  volume24h: bigint;
  /** Number of trades in 24hr */
  trades24h: number;
}

/**
 * Trade record
 */
export interface Trade {
  /** Trade ID */
  id: string;
  /** Market ID */
  marketId: MarketId;
  /** Token type traded */
  tokenType: OrderTokenType;
  /** Trade price */
  price: bigint;
  /** Token amount traded */
  amount: bigint;
  /** BCH exchanged */
  bchAmount: bigint;
  /** Maker order ID */
  makerOrderId: OrderId;
  /** Taker order ID */
  takerOrderId: OrderId;
  /** Settlement transaction ID */
  txid?: string;
  /** Timestamp */
  timestamp: Date;
}

/**
 * Pending match awaiting settlement
 */
export interface PendingMatch {
  /** Match ID */
  id: string;
  /** Maker order */
  makerOrder: BookOrder;
  /** Taker order */
  takerOrder: BookOrder;
  /** Fill amount */
  fillAmount: bigint;
  /** BCH amount */
  bchAmount: bigint;
  /** Created at */
  createdAt: Date;
  /** Settlement deadline */
  expiresAt: Date;
}

// =============================================================================
// API Request/Response Types
// =============================================================================

/**
 * Submit order request
 */
export interface SubmitOrderRequest {
  /** Market ID */
  marketId: MarketId;
  /** Order side */
  side: OrderSide;
  /** Token type */
  tokenType: OrderTokenType;
  /** Amount to trade */
  amount: string; // BigInt as string for JSON
  /** Price per token */
  price: string; // BigInt as string for JSON
  /** Order expiry block */
  expiry: number;
  /** Nonce for replay protection */
  nonce: string; // BigInt as string for JSON
  /** Maker's public key (hex) */
  makerPk: string;
  /** Maker's token address */
  maker: string;
  /** Signature (hex) */
  signature: string;
  // Covenant-locked order fields (required for active orders)
  /** Transaction ID of the covenant lock */
  lockTxid?: string;
  /** Output index of the covenant UTXO */
  lockVout?: number;
  /** Covenant contract address */
  covenantAddress?: string;
  /** Maker's public key hash (for BuyOrder covenant reconstruction) */
  makerPkh?: string;
  /** Price per token used in covenant (for reconstruction) */
  covenantPrice?: string;
  /** Token category (LE hex) used in covenant (for reconstruction) */
  covenantTokenCategory?: string;
}

/**
 * Submit order response
 */
export interface SubmitOrderResponse {
  /** Order ID */
  orderId: OrderId;
  /** Order status */
  status: OrderStatus;
  /** Matches found (if any) - same-book BUY/SELL matches */
  matches?: PendingMatch[];
  /** Cross-book minting matches found (if any) - YES BUY + NO BUY with prices summing to >= $1.00 */
  mintingMatches?: {
    yesOrderId: OrderId;
    noOrderId: OrderId;
    matchAmount: string;
    yesMusdAmount: string;
    noMusdAmount: string;
  }[];
}

/**
 * Cancel order request
 */
export interface CancelOrderRequest {
  /** Order ID */
  orderId: OrderId;
  /** Cancellation signature (hex) */
  signature: string;
}

/**
 * Get order book request
 */
export interface GetOrderBookRequest {
  /** Market ID */
  marketId: MarketId;
  /** Token type (optional, returns both if not specified) */
  tokenType?: OrderTokenType;
  /** Number of levels to return */
  depth?: number;
}

/**
 * API error response
 */
export interface ApiError {
  /** Error code */
  code: string;
  /** Error message */
  message: string;
  /** Additional details */
  details?: Record<string, unknown>;
}

// =============================================================================
// WebSocket Event Types
// =============================================================================

/**
 * WebSocket event types
 */
export enum WsEventType {
  // Client -> Server
  Subscribe = 'subscribe',
  Unsubscribe = 'unsubscribe',
  
  // Server -> Client
  OrderBookUpdate = 'orderbook:update',
  OrderUpdate = 'order:update',
  TradeExecuted = 'trade:executed',
  MatchPending = 'match:pending',
  Error = 'error',
}

/**
 * WebSocket message base
 */
export interface WsMessage {
  type: WsEventType;
  payload: unknown;
}

/**
 * Subscribe to market events
 */
export interface WsSubscribe extends WsMessage {
  type: WsEventType.Subscribe;
  payload: {
    marketId: MarketId;
    channels: ('orderbook' | 'trades' | 'orders')[];
    /** User's address (for order updates) */
    userAddress?: string;
  };
}

/**
 * Order book update event
 */
export interface WsOrderBookUpdate extends WsMessage {
  type: WsEventType.OrderBookUpdate;
  payload: {
    marketId: MarketId;
    tokenType: OrderTokenType;
    /** Changed bid levels */
    bids: OrderBookLevel[];
    /** Changed ask levels */
    asks: OrderBookLevel[];
  };
}

/**
 * Order status update event
 */
export interface WsOrderUpdate extends WsMessage {
  type: WsEventType.OrderUpdate;
  payload: {
    orderId: OrderId;
    status: OrderStatus;
    filledAmount: string;
    remainingAmount: string;
  };
}

/**
 * Trade executed event
 */
export interface WsTradeExecuted extends WsMessage {
  type: WsEventType.TradeExecuted;
  payload: Trade;
}

/**
 * Match pending settlement
 */
export interface WsMatchPending extends WsMessage {
  type: WsEventType.MatchPending;
  payload: PendingMatch;
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Convert BigInt to JSON-safe string
 */
export function bigIntToString(value: bigint): string {
  return value.toString();
}

/**
 * Convert string to BigInt
 */
export function stringToBigInt(value: string): bigint {
  return BigInt(value);
}

/**
 * Generate unique order ID
 */
export function generateOrderId(): OrderId {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Generate unique trade ID
 */
export function generateTradeId(): string {
  return `trade-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

