/**
 * Order Book API Client
 * 
 * Frontend service to interact with the order book server.
 */

import { OrderSide, OrderTokenType, OrderStatus } from '../sdk/types';

const ORDERBOOK_URL = import.meta.env.VITE_ORDERBOOK_API || 'http://localhost:3003';

// =============================================================================
// Types
// =============================================================================

export interface OrderBookLevel {
  price: string;
  quantity: string;
  orderCount: number;
}

export interface PendingOrder {
  id: string;
  side: 'BUY' | 'SELL';
  amount: string;
  price: string;
}

export interface OrderBookSnapshot {
  marketId: string;
  tokenType: string;
  status?: 'pending' | 'active';
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: string | null;
  bestAsk: string | null;
  spread: string | null;
  timestamp: string;
  // For pending markets
  orders?: PendingOrder[];
  message?: string;
}

export interface MarketSummary {
  id: string;
  contractAddress: string;
  yesCategory: string;
  noCategory: string;
  yesBestBid: string | null;
  yesBestAsk: string | null;
  noBestBid: string | null;
  noBestAsk: string | null;
  impliedProbability?: number;
  volume24h: string;
  trades24h: number;
}

export interface MarketDetails {
  id: string;
  contractAddress: string;
  yesCategory: string;
  noCategory: string;
  yesOrderBook: {
    bestBid: string | null;
    bestAsk: string | null;
    spread: string | null;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
  noOrderBook: {
    bestBid: string | null;
    bestAsk: string | null;
    spread: string | null;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
  impliedProbability?: number;
  volume24h: string;
  trades24h: number;
}

export interface SubmitOrderRequest {
  marketId: string;
  side: OrderSide;
  tokenType: OrderTokenType;
  amount: string;
  price: string;
  expiry: number;
  nonce: string;
  makerPk: string;
  maker: string;
  signature: string;
  // Covenant-locked order fields (required for active market orders)
  lockTxid?: string;
  lockVout?: number;
  covenantAddress?: string;
  covenantType?: 'buy' | 'sell' | 'minting';
  // For BuyOrder covenant reconstruction during MUSD collection
  makerPkh?: string;
  covenantPrice?: string;
  covenantTokenCategory?: string;  // Token category (LE hex) used in covenant
}

export interface SubmitOrderResponse {
  orderId: string;
  status: OrderStatus;
  matches?: {
    id: string;
    fillAmount: string;
    bchAmount: string;
    expiresAt: string;
  }[];
}

export interface OrderInfo {
  id: string;
  marketId: string;
  side: OrderSide;
  tokenType: OrderTokenType;
  amount: string;
  filledAmount: string;
  price: string;
  status: OrderStatus;
  maker: string;
  createdAt: string;
}

export interface Trade {
  id: string;
  marketId: string;
  tokenType: string;
  price: string;
  amount: string;
  bchAmount: string;
  makerOrderId: string;
  takerOrderId: string;
  txid?: string;
  timestamp: string;
}

// =============================================================================
// Connection Check
// =============================================================================

/**
 * Check if order book server is running
 */
export async function checkOrderBookHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${ORDERBOOK_URL}/markets`);
    return response.ok;
  } catch {
    return false;
  }
}

// =============================================================================
// Market Registration
// =============================================================================

/**
 * Register a market with the order book
 */
export async function registerMarket(
  marketId: string,
  contractAddress: string,
  yesCategory: string,
  noCategory: string,
): Promise<{ success: boolean; marketId: string }> {
  const response = await fetch(`${ORDERBOOK_URL}/markets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      marketId,
      contractAddress,
      yesCategory,
      noCategory,
    }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to register market');
  }

  return response.json();
}

/**
 * Check if a market is registered
 */
export async function isMarketRegistered(marketId: string): Promise<boolean> {
  try {
    const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}`);
    return response.ok;
  } catch {
    return false;
  }
}

// =============================================================================
// Market Prices
// =============================================================================

export interface MarketPrice {
  marketId: string;
  status: 'pending' | 'active' | 'resolved';
  yesPrice: number | null;
  noPrice: number | null;
  yesCategory?: string;
  noCategory?: string;
  contractAddress?: string;
  activatedAt?: number;
  message?: string;
}

/**
 * Get last traded prices for a market
 */
export async function getMarketPrice(marketId: string): Promise<MarketPrice> {
  const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/price`);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to get market price');
  }

  return response.json();
}

// =============================================================================
// Order Book Queries
// =============================================================================

/**
 * List all registered markets
 */
export async function listOrderBookMarkets(): Promise<MarketSummary[]> {
  const response = await fetch(`${ORDERBOOK_URL}/markets`);
  
  if (!response.ok) {
    throw new Error('Failed to list markets');
  }

  const data = await response.json();
  return data.markets || [];
}

/**
 * Get market details with order book
 */
export async function getMarketDetails(marketId: string): Promise<MarketDetails> {
  const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}`);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Market not found');
  }

  return response.json();
}

/**
 * Get order book for a specific token (YES or NO)
 * 
 * For pending markets, converts the `orders` array to `bids`/`asks` format.
 */
export async function getOrderBook(
  marketId: string,
  tokenType: 'YES' | 'NO',
  depth: number = 20,
): Promise<OrderBookSnapshot> {
  const response = await fetch(
    `${ORDERBOOK_URL}/markets/${marketId}/orderbook/${tokenType}?depth=${depth}`
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to get order book');
  }

  const data = await response.json();
  
  // Handle pending market response format
  // Pending markets return { orders: [...] } instead of { bids, asks }
  if (data.status === 'pending' && data.orders) {
    // Convert pending orders to bids/asks format
    const bids: OrderBookLevel[] = [];
    const asks: OrderBookLevel[] = [];
    
    for (const order of data.orders as PendingOrder[]) {
      const level: OrderBookLevel = {
        price: order.price,
        quantity: order.amount,
        orderCount: 1,
      };
      
      if (order.side === 'BUY') {
        // Check if there's already a level at this price
        const existing = bids.find(b => b.price === order.price);
        if (existing) {
          existing.quantity = (BigInt(existing.quantity) + BigInt(order.amount)).toString();
          existing.orderCount++;
        } else {
          bids.push(level);
        }
      } else {
        const existing = asks.find(a => a.price === order.price);
        if (existing) {
          existing.quantity = (BigInt(existing.quantity) + BigInt(order.amount)).toString();
          existing.orderCount++;
        } else {
          asks.push(level);
        }
      }
    }
    
    // Sort bids high to low, asks low to high
    bids.sort((a, b) => Number(BigInt(b.price) - BigInt(a.price)));
    asks.sort((a, b) => Number(BigInt(a.price) - BigInt(b.price)));
    
    return {
      marketId: data.marketId,
      tokenType: data.tokenType,
      status: 'pending',
      bids,
      asks,
      bestBid: bids.length > 0 ? bids[0].price : null,
      bestAsk: asks.length > 0 ? asks[0].price : null,
      spread: null,
      timestamp: new Date().toISOString(),
      message: data.message,
    };
  }
  
  return data;
}

// =============================================================================
// Order Management
// =============================================================================

/**
 * Pre-flight check to determine if a new order will be maker or taker.
 * Call this BEFORE locking a covenant to know which fee to lock.
 *
 * @param params.marketId - Market ID
 * @param params.tokenType - Token type ('YES' or 'NO')
 * @param params.price - Price in PRICE_SCALE (100_000_000 = $1.00)
 * @returns feeType: 'maker' (0.5% fee) or 'taker' (1.5% fee)
 */
export async function checkFeeType(params: {
  marketId: string;
  tokenType: 'YES' | 'NO';
  price: string;
}): Promise<{ feeType: 'maker' | 'taker' }> {
  try {
    const query = new URLSearchParams({
      marketId: params.marketId,
      tokenType: params.tokenType,
      price: params.price,
    });

    const response = await fetch(`${ORDERBOOK_URL}/orders/check-fee-type?${query}`);

    if (!response.ok) {
      console.warn('[OrderBookApi] check-fee-type failed, defaulting to taker');
      return { feeType: 'taker' };
    }

    return response.json();
  } catch (error) {
    console.error('[OrderBookApi] check-fee-type error:', error);
    // Default to taker on error (safer - locks more MUSD)
    return { feeType: 'taker' };
  }
}

// =============================================================================
// Intent-Based Atomic Lock+Submit
// =============================================================================

export interface CreateIntentRequest {
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  maker: string;
  makerPk: string;
  orderType?: 'limit' | 'market';
  musdBudget?: string;
}

export interface CreateIntentResponse {
  intentId: string;
  feeType: 'maker' | 'taker';
  requiredMusd: string;
  expiresAt: string;
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  // Market order depth pre-computation (only present for market orders)
  fillableAmount?: string;
  fillableTokens?: string;
  worstFillPrice?: string;
  depthLevels?: { price: string; amount: string }[];
}

export interface ConfirmIntentRequest {
  lockTxid: string;
  lockVout: number;
  covenantAddress: string;
  covenantType?: 'buy' | 'sell';
  makerPkh?: string;
  covenantTokenCategory?: string;
  signature: string;
  nonce: string;
  expiry: number;
}

export interface ConfirmIntentResponse {
  orderId: string;
  status: string;
  mintingMatches?: {
    yesOrderId: string;
    noOrderId: string;
    matchAmount: string;
    yesMusdAmount: string;
    noMusdAmount: string;
  }[];
  secondaryMatches?: {
    buyOrderId: string;
    sellOrderId: string;
    matchAmount: string;
    musdAmount: string;
    executionPrice: string;
  }[];
}

/**
 * Create an order intent for atomic lock+submit.
 *
 * Atomically determines fee type and reserves a slot on the book.
 * Returns the exact MUSD amount to lock in the covenant.
 *
 * @param params - Order parameters (marketId, side, tokenType, amount, price, maker, makerPk)
 * @returns Intent details including feeType and requiredMusd
 */
export async function createOrderIntent(
  params: CreateIntentRequest,
): Promise<CreateIntentResponse> {
  try {
    const response = await fetch(`${ORDERBOOK_URL}/orders/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to create order intent');
    }

    return response.json();
  } catch (error: any) {
    console.error('[OrderBookApi] createOrderIntent error:', error);
    throw error;
  }
}

/**
 * Confirm an order intent with covenant proof.
 *
 * Validates the covenant UTXO on-chain, transitions the intent to 'open',
 * and triggers cross-book matching.
 *
 * @param intentId - The intent ID returned by createOrderIntent
 * @param params - Covenant proof and signing data
 * @returns Order confirmation with any matches
 */
export async function confirmOrderIntent(
  intentId: string,
  params: ConfirmIntentRequest,
): Promise<ConfirmIntentResponse> {
  try {
    const response = await fetch(`${ORDERBOOK_URL}/orders/intent/${intentId}/confirm`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to confirm order intent');
    }

    return response.json();
  } catch (error: any) {
    console.error('[OrderBookApi] confirmOrderIntent error:', error);
    throw error;
  }
}

/**
 * Submit a signed order to the order book
 */
export async function submitOrder(request: SubmitOrderRequest): Promise<SubmitOrderResponse> {
  const response = await fetch(`${ORDERBOOK_URL}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to submit order');
  }

  return response.json();
}

/**
 * Get order status by ID
 */
export async function getOrder(orderId: string): Promise<OrderInfo> {
  const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}`);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Order not found');
  }

  return response.json();
}

/**
 * Cancel an order
 */
export async function cancelOrder(
  orderId: string,
  signature: string,
): Promise<{ success: boolean; orderId: string }> {
  const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signature }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to cancel order');
  }

  return response.json();
}

/**
 * Get orders for a user in a specific market
 */
export async function getMyOrders(
  marketId: string,
  userAddress: string,
): Promise<OrderInfo[]> {
  const response = await fetch(
    `${ORDERBOOK_URL}/markets/${marketId}/orders?maker=${encodeURIComponent(userAddress)}`
  );

  if (!response.ok) {
    return []; // Return empty if endpoint doesn't exist or no orders
  }

  const data = await response.json();
  return data.orders || [];
}

// =============================================================================
// Order History
// =============================================================================

export interface HistoricalOrder {
  id: string;
  marketId: string;
  maker: string;
  side: string;
  tokenType: string;
  amount: string;
  price: string;
  filledAmount: string;
  remainingAmount: string;
  status: 'filled' | 'partial' | 'cancelled';
  createdAt: string;
  // Event timestamps
  lastFilledAt?: string | null;   // When the last fill occurred
  cancelledAt?: string | null;    // When the order was cancelled
  lockTxid?: string;
  lockVout?: number;
  covenantAddress?: string;
  covenantType?: 'buy' | 'sell';
}

export interface HistoricalOrdersResponse {
  orders: HistoricalOrder[];
}

/**
 * Get historical (filled/cancelled) orders for a user
 *
 * @param maker - The maker address
 * @param marketId - Optional: filter by market
 * @param status - Optional: 'filled', 'partial', 'cancelled', or 'all' (default)
 * @param limit - Optional: max results (default 50)
 */
export async function getOrderHistory(
  maker: string,
  options?: {
    marketId?: string;
    status?: 'filled' | 'partial' | 'cancelled' | 'all';
    limit?: number;
  },
): Promise<HistoricalOrder[]> {
  const params = new URLSearchParams();
  params.set('maker', maker);

  if (options?.marketId) {
    params.set('marketId', options.marketId);
  }
  if (options?.status) {
    params.set('status', options.status);
  }
  if (options?.limit) {
    params.set('limit', options.limit.toString());
  }

  const response = await fetch(`${ORDERBOOK_URL}/orders/history?${params}`);

  if (!response.ok) {
    console.error('[orderBookApi] Failed to fetch order history');
    return [];
  }

  const data: HistoricalOrdersResponse = await response.json();
  return data.orders || [];
}

// =============================================================================
// Expired Intents (orphan recovery)
// =============================================================================

export interface ExpiredIntent {
  id: string;
  marketId: string;
  maker: string;
  side: string;
  tokenType: string;
  amount: string;
  price: string;
  status: 'expired';
  createdAt: string;
  intentFeeType?: 'maker' | 'taker' | null;
  intentRequiredMusd?: string | null;
}

/**
 * Get expired intents for a user (for orphan covenant recovery).
 *
 * Expired intents are orders where the user created an intent but never
 * confirmed (crashed between lock TX and confirm). The intent's params
 * can be used to reconstruct the covenant address and check for locked UTXOs.
 */
export async function getExpiredIntents(maker: string): Promise<ExpiredIntent[]> {
  const response = await fetch(`${ORDERBOOK_URL}/orders/history?maker=${encodeURIComponent(maker)}&status=expired`);

  if (!response.ok) {
    console.error('[orderBookApi] Failed to fetch expired intents');
    return [];
  }

  const data = await response.json();
  return (data.orders || []) as ExpiredIntent[];
}

// =============================================================================
// Trade History
// =============================================================================

/**
 * Get recent trades for a market from MongoDB
 */
export async function getMarketTrades(
  marketId: string,
  limit: number = 50,
): Promise<MarketTrade[]> {
  const response = await fetch(
    `${ORDERBOOK_URL}/markets/${marketId}/trades?limit=${limit}`
  );

  if (!response.ok) {
    return []; // Return empty if no trades
  }

  const data = await response.json();
  return data.trades || [];
}

/**
 * Market trade from MongoDB (different from in-memory Trade)
 */
export interface MarketTrade {
  id: string | number;
  side: 'yes' | 'no';  // Token type (YES or NO)
  price: number;
  amount: number;
  maker: string;
  taker: string | null;
  txHash: string | null;
  createdAt: number;
}

/**
 * Market volume aggregation (total volume since market creation)
 */
export interface MarketVolume {
  totalVolume: number;    // Total MUSD traded (price * amount summed)
  tradeCount: number;     // Total number of trades
  yesVolume: number;      // Volume for YES side
  noVolume: number;       // Volume for NO side
}

/**
 * Get total volume for a market since creation
 */
export async function getMarketVolume(marketId: string): Promise<MarketVolume> {
  const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/volume`);

  if (!response.ok) {
    // Return zeros if endpoint fails
    return {
      totalVolume: 0,
      tradeCount: 0,
      yesVolume: 0,
      noVolume: 0,
    };
  }

  return response.json();
}

/**
 * Single holder entry for a market
 */
export interface MarketHolder {
  address: string;
  shares: number;
  side: 'yes' | 'no';
}

/**
 * Top holders for YES and NO tokens in a market
 */
export interface MarketHolders {
  yesHolders: MarketHolder[];
  noHolders: MarketHolder[];
}

/**
 * Get top token holders for a market
 */
export async function getMarketHolders(marketId: string, limit: number = 10): Promise<MarketHolders> {
  const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/holders?limit=${limit}`);

  if (!response.ok) {
    // Return empty arrays if endpoint fails
    return {
      yesHolders: [],
      noHolders: [],
    };
  }

  return response.json();
}

/**
 * Price history point for charting
 */
export interface PriceHistoryPoint {
  timestamp: string;   // ISO date string
  yesPrice: number;    // 0-1 normalized
  noPrice: number;     // 0-1 normalized
}

/**
 * Get price history for a market
 *
 * @param marketId - Market ID
 * @param bucketMinutes - Time bucket size in minutes (default: 60)
 * @param limit - Max number of data points (default: 168 = 7 days hourly)
 */
export async function getMarketPriceHistory(
  marketId: string,
  bucketMinutes: number = 60,
  limit: number = 168,
): Promise<PriceHistoryPoint[]> {
  const response = await fetch(
    `${ORDERBOOK_URL}/markets/${marketId}/price-history?bucket=${bucketMinutes}&limit=${limit}`
  );

  if (!response.ok) {
    return [];
  }

  return response.json();
}

/**
 * Get all recent trades
 */
export async function getRecentTrades(limit: number = 50): Promise<Trade[]> {
  const response = await fetch(`${ORDERBOOK_URL}/trades?limit=${limit}`);

  if (!response.ok) {
    return [];
  }

  const data = await response.json();
  return data.trades || [];
}

// =============================================================================
// Secondary Trading - Covenant Orders
// =============================================================================

export interface FillableOrder {
  orderId: string;
  marketId: string;
  tokenType: 'YES' | 'NO';
  side: 'buy' | 'sell';
  amount: string;
  filledAmount: string;
  remainingAmount: string;
  price: string;
  maker: string;
  covenantAddress: string;
  covenantType: 'buy' | 'sell';
  lockTxid: string;
  lockVout: number;
  createdAt: number;
}

export interface FillableOrdersResponse {
  marketId: string;
  fillableOrders: FillableOrder[];
  count: number;
  message?: string;
}

export interface FillOrderRequest {
  fillAmount: string;
  bchAmount: string;
  taker: string;
  txid: string;
}

export interface FillOrderResponse {
  success: boolean;
  orderId: string;
  fillAmount: string;
  bchAmount: string;
  txid: string;
  newStatus: 'partial' | 'filled';
  remainingAmount: string;
  fullyFilled: boolean;
}

/**
 * Get fillable covenant-locked orders for a market
 * 
 * Returns orders that have funds locked in smart contracts
 * and can be filled by anyone providing the counterparty.
 */
export async function getFillableOrders(
  marketId: string,
  tokenType?: 'YES' | 'NO',
): Promise<FillableOrdersResponse> {
  const url = tokenType 
    ? `${ORDERBOOK_URL}/markets/${marketId}/fillable?tokenType=${tokenType}`
    : `${ORDERBOOK_URL}/markets/${marketId}/fillable`;
    
  const response = await fetch(url);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to get fillable orders');
  }

  return response.json();
}

/**
 * Record a covenant fill execution
 * 
 * Called after executing a fill transaction on-chain.
 * Updates the order status and records the trade.
 */
export async function recordFill(
  orderId: string,
  request: FillOrderRequest,
): Promise<FillOrderResponse> {
  const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}/fill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to record fill');
  }

  return response.json();
}

/**
 * Record a covenant cancellation
 * 
 * Called after executing a cancel transaction on-chain.
 */
export async function recordCovenantCancel(
  orderId: string,
  txid: string,
): Promise<{ success: boolean; orderId: string; txid: string }> {
  const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}/cancel-covenant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ txid }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to record cancellation');
  }

  return response.json();
}

// =============================================================================
// WebSocket Connection
// =============================================================================

export type OrderBookUpdateCallback = (data: {
  marketId: string;
  tokenType: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}) => void;

export type TradeCallback = (trade: Trade) => void;

/**
 * Create a WebSocket connection for real-time updates
 */
export function createOrderBookWebSocket(
  marketId: string,
  callbacks: {
    onOrderBookUpdate?: OrderBookUpdateCallback;
    onTrade?: TradeCallback;
    onError?: (error: Error) => void;
    onConnect?: () => void;
    onDisconnect?: () => void;
  },
): {
  subscribe: (tokenType: 'YES' | 'NO') => void;
  unsubscribe: (tokenType: 'YES' | 'NO') => void;
  close: () => void;
} {
  const wsUrl = ORDERBOOK_URL.replace('http://', 'ws://').replace('https://', 'wss://');
  const ws = new WebSocket(`${wsUrl}/ws`);

  ws.onopen = () => {
    console.log('[OrderBookWS] Connected');
    callbacks.onConnect?.();
    
    // Subscribe to market
    ws.send(JSON.stringify({
      type: 'subscribe',
      payload: {
        marketId,
        channels: ['orderbook', 'trades'],
      },
    }));
  };

  ws.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data);
      
      switch (message.type) {
        case 'orderbook:update':
          callbacks.onOrderBookUpdate?.(message.payload);
          break;
        case 'trade:executed':
          callbacks.onTrade?.(message.payload);
          break;
        case 'error':
          callbacks.onError?.(new Error(message.payload?.message || 'WebSocket error'));
          break;
      }
    } catch (err) {
      console.error('[OrderBookWS] Parse error:', err);
    }
  };

  ws.onerror = (event) => {
    console.error('[OrderBookWS] Error:', event);
    callbacks.onError?.(new Error('WebSocket connection error'));
  };

  ws.onclose = () => {
    console.log('[OrderBookWS] Disconnected');
    callbacks.onDisconnect?.();
  };

  return {
    subscribe: (tokenType: 'YES' | 'NO') => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'subscribe',
          payload: { marketId, tokenType },
        }));
      }
    },
    unsubscribe: (tokenType: 'YES' | 'NO') => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'unsubscribe',
          payload: { marketId, tokenType },
        }));
      }
    },
    close: () => {
      ws.close();
    },
  };
}
