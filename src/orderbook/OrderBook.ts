/**
 * BCH Prediction Market - Order Book Engine
 * 
 * In-memory order book with price-time priority matching.
 * 
 * Matching Rules:
 * - Bids (buys): Higher price = higher priority, then earlier time
 * - Asks (sells): Lower price = higher priority, then earlier time
 * - Price-time priority ensures fair matching
 */

import {
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
  canMatchOrders,
  calculateMatchFill,
} from '../sdk/types.js';
import {
  BookOrder,
  OrderId,
  MarketId,
  OrderBookLevel,
  OrderBookSnapshot,
  Trade,
  PendingMatch,
  generateOrderId,
  generateTradeId,
} from './types.js';
import { type MakerOrTaker, determineMakerOrTaker } from '../config/fees.js';

/**
 * Event emitter callback types
 */
export type OrderBookEventHandler = {
  onOrderAdded?: (order: BookOrder) => void;
  onOrderCancelled?: (order: BookOrder) => void;
  onOrderFilled?: (order: BookOrder, fillAmount: bigint) => void;
  onMatchFound?: (match: PendingMatch) => void;
  onTradeExecuted?: (trade: Trade) => void;
  onBookUpdate?: (marketId: MarketId, tokenType: OrderTokenType) => void;
};

/**
 * Single-token order book (YES or NO)
 */
class TokenOrderBook {
  readonly marketId: MarketId;
  readonly tokenType: OrderTokenType;
  
  /** Buy orders - sorted by price DESC, then nonce ASC (time priority) */
  private bids: BookOrder[] = [];
  
  /** Sell orders - sorted by price ASC, then nonce ASC (time priority) */
  private asks: BookOrder[] = [];
  
  /** Order lookup by ID */
  private orders: Map<OrderId, BookOrder> = new Map();
  
  constructor(marketId: MarketId, tokenType: OrderTokenType) {
    this.marketId = marketId;
    this.tokenType = tokenType;
  }
  
  /**
   * Add an order to the book
   * Returns any matches found
   */
  addOrder(order: BookOrder): PendingMatch[] {
    // Validate order
    if (order.tokenType !== this.tokenType) {
      throw new Error(`Invalid token type: ${order.tokenType}, expected ${this.tokenType}`);
    }
    
    // Store order
    this.orders.set(order.id, order);
    
    // Try to match first
    const matches = this.matchOrder(order);
    
    // If order still has unfilled amount, add to book
    const remaining = order.amount - (order.filledAmount ?? 0n);
    if (remaining > 0n && order.status !== OrderStatus.Filled) {
      this.insertOrder(order);
    }
    
    return matches;
  }
  
  /**
   * Cancel an order
   */
  cancelOrder(orderId: OrderId): BookOrder | null {
    const order = this.orders.get(orderId);
    if (!order) return null;
    
    // Remove from book
    this.removeOrderFromBook(order);
    
    // Update status
    order.status = OrderStatus.Cancelled;
    
    return order;
  }
  
  /**
   * Get order by ID
   */
  getOrder(orderId: OrderId): BookOrder | null {
    return this.orders.get(orderId) ?? null;
  }
  
  /**
   * Get order book snapshot
   */
  getSnapshot(depth: number = 20): OrderBookSnapshot {
    const bidLevels = this.aggregateLevels(this.bids, depth);
    const askLevels = this.aggregateLevels(this.asks, depth);
    
    return {
      marketId: this.marketId,
      tokenType: this.tokenType,
      bids: bidLevels,
      asks: askLevels,
      bestBid: bidLevels[0]?.price,
      bestAsk: askLevels[0]?.price,
      spread: bidLevels[0] && askLevels[0] 
        ? askLevels[0].price - bidLevels[0].price 
        : undefined,
      timestamp: new Date(),
    };
  }
  
  /**
   * Get all orders for a maker
   */
  getOrdersByMaker(maker: string): BookOrder[] {
    return Array.from(this.orders.values()).filter(o => o.maker === maker);
  }
  
  /**
   * Get all active buy orders (bids) - used for cross-book minting matching
   * Includes both Open and PartiallyFilled orders that still have remaining amount
   */
  getOpenBids(): BookOrder[] {
    return this.bids.filter(o =>
      (o.status === OrderStatus.Open || o.status === OrderStatus.PartiallyFilled) &&
      (o.amount - (o.filledAmount ?? 0n)) > 0n
    );
  }

  /**
   * Get all active sell orders (asks) - used for cross-book matching
   * Includes both Open and PartiallyFilled orders that still have remaining amount
   */
  getOpenAsks(): BookOrder[] {
    return this.asks.filter(o =>
      (o.status === OrderStatus.Open || o.status === OrderStatus.PartiallyFilled) &&
      (o.amount - (o.filledAmount ?? 0n)) > 0n
    );
  }
  
  /**
   * Match incoming order against resting orders
   */
  private matchOrder(incomingOrder: BookOrder): PendingMatch[] {
    const matches: PendingMatch[] = [];
    
    // Get opposite side orders
    const oppositeBook = incomingOrder.side === OrderSide.Buy ? this.asks : this.bids;
    
    let remainingAmount = incomingOrder.amount - (incomingOrder.filledAmount ?? 0n);
    let i = 0;
    
    while (remainingAmount > 0n && i < oppositeBook.length) {
      const restingOrder = oppositeBook[i];
      
      // Check if orders can match
      if (!canMatchOrders(incomingOrder, restingOrder)) {
        // No more matches possible (orders are sorted by price)
        break;
      }
      
      // Calculate fill
      const restingRemaining = restingOrder.amount - (restingOrder.filledAmount ?? 0n);
      const fillAmount = remainingAmount < restingRemaining ? remainingAmount : restingRemaining;
      
      // Use resting order's price (maker sets price)
      const price = restingOrder.price;
      const bchAmount = fillAmount * price;
      
      // Create pending match
      const match: PendingMatch = {
        id: `match-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        makerOrder: restingOrder,
        takerOrder: incomingOrder,
        fillAmount,
        bchAmount,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 5 * 60 * 1000), // 5 minute expiry
      };
      
      matches.push(match);
      
      // Update filled amounts (temporary, will be confirmed after settlement)
      incomingOrder.filledAmount = (incomingOrder.filledAmount ?? 0n) + fillAmount;
      restingOrder.filledAmount = (restingOrder.filledAmount ?? 0n) + fillAmount;
      
      // Update statuses
      if (incomingOrder.filledAmount >= incomingOrder.amount) {
        incomingOrder.status = OrderStatus.Filled;
      } else {
        incomingOrder.status = OrderStatus.PartiallyFilled;
      }
      
      if (restingOrder.filledAmount >= restingOrder.amount) {
        restingOrder.status = OrderStatus.Filled;
        // Remove filled order from book
        oppositeBook.splice(i, 1);
      } else {
        restingOrder.status = OrderStatus.PartiallyFilled;
        i++;
      }
      
      remainingAmount = incomingOrder.amount - incomingOrder.filledAmount;
    }
    
    return matches;
  }
  
  /**
   * Insert order into the appropriate book
   */
  private insertOrder(order: BookOrder): void {
    if (order.status === OrderStatus.Filled) return;
    
    const book = order.side === OrderSide.Buy ? this.bids : this.asks;
    
    // Find insertion point to maintain sorted order
    let insertIndex = 0;
    
    if (order.side === OrderSide.Buy) {
      // Bids: price DESC, then nonce ASC
      while (insertIndex < book.length) {
        const existing = book[insertIndex];
        if (order.price > existing.price) break;
        if (order.price === existing.price && order.nonce < existing.nonce) break;
        insertIndex++;
      }
    } else {
      // Asks: price ASC, then nonce ASC
      while (insertIndex < book.length) {
        const existing = book[insertIndex];
        if (order.price < existing.price) break;
        if (order.price === existing.price && order.nonce < existing.nonce) break;
        insertIndex++;
      }
    }
    
    book.splice(insertIndex, 0, order);
  }
  
  /**
   * Remove order from book
   */
  private removeOrderFromBook(order: BookOrder): void {
    const book = order.side === OrderSide.Buy ? this.bids : this.asks;
    const index = book.findIndex(o => o.id === order.id);
    if (index !== -1) {
      book.splice(index, 1);
    }
  }
  
  /**
   * Aggregate orders into price levels
   */
  private aggregateLevels(orders: BookOrder[], depth: number): OrderBookLevel[] {
    const levels: Map<bigint, OrderBookLevel> = new Map();
    
    for (const order of orders) {
      const remaining = order.amount - (order.filledAmount ?? 0n);
      if (remaining <= 0n) continue;
      
      const existing = levels.get(order.price);
      if (existing) {
        existing.quantity += remaining;
        existing.orderCount++;
      } else {
        levels.set(order.price, {
          price: order.price,
          quantity: remaining,
          orderCount: 1,
        });
      }
      
      if (levels.size >= depth) break;
    }
    
    return Array.from(levels.values());
  }
}

/**
 * Market Order Book (YES + NO)
 */
export class MarketOrderBook {
  readonly marketId: MarketId;
  readonly contractAddress: string;
  readonly yesCategory: string;
  readonly noCategory: string;
  
  private yesBook: TokenOrderBook;
  private noBook: TokenOrderBook;
  
  /** Recent trades */
  private trades: Trade[] = [];
  
  /** Event handlers */
  private eventHandlers: OrderBookEventHandler = {};
  
  constructor(
    marketId: MarketId,
    contractAddress: string,
    yesCategory: string,
    noCategory: string,
  ) {
    this.marketId = marketId;
    this.contractAddress = contractAddress;
    this.yesCategory = yesCategory;
    this.noCategory = noCategory;
    
    this.yesBook = new TokenOrderBook(marketId, OrderTokenType.YES);
    this.noBook = new TokenOrderBook(marketId, OrderTokenType.NO);
  }
  
  /**
   * Set event handlers
   */
  setEventHandlers(handlers: OrderBookEventHandler): void {
    this.eventHandlers = handlers;
  }
  
  /**
   * Submit an order to the book
   */
  submitOrder(order: Order): { orderId: OrderId; matches: PendingMatch[] } {
    // Create book order with ID
    const bookOrder: BookOrder = {
      ...order,
      id: generateOrderId(),
      marketId: this.marketId,
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };
    
    // Add to appropriate book
    const book = order.tokenType === OrderTokenType.YES ? this.yesBook : this.noBook;
    const matches = book.addOrder(bookOrder);
    
    // Emit events
    this.eventHandlers.onOrderAdded?.(bookOrder);
    this.eventHandlers.onBookUpdate?.(this.marketId, order.tokenType);
    
    for (const match of matches) {
      this.eventHandlers.onMatchFound?.(match);
    }
    
    return { orderId: bookOrder.id, matches };
  }
  
  /**
   * Cancel an order
   */
  cancelOrder(orderId: OrderId): BookOrder | null {
    // Try YES book first
    let order = this.yesBook.cancelOrder(orderId);
    let tokenType = OrderTokenType.YES;
    
    if (!order) {
      order = this.noBook.cancelOrder(orderId);
      tokenType = OrderTokenType.NO;
    }
    
    if (order) {
      this.eventHandlers.onOrderCancelled?.(order);
      this.eventHandlers.onBookUpdate?.(this.marketId, tokenType);
    }
    
    return order;
  }
  
  /**
   * Get order by ID
   */
  getOrder(orderId: OrderId): BookOrder | null {
    return this.yesBook.getOrder(orderId) ?? this.noBook.getOrder(orderId);
  }
  
  /**
   * Get order book snapshot for a token
   */
  getSnapshot(tokenType: OrderTokenType, depth: number = 20): OrderBookSnapshot {
    const book = tokenType === OrderTokenType.YES ? this.yesBook : this.noBook;
    return book.getSnapshot(depth);
  }
  
  /**
   * Get all orders for a maker
   */
  getOrdersByMaker(maker: string): BookOrder[] {
    return [
      ...this.yesBook.getOrdersByMaker(maker),
      ...this.noBook.getOrdersByMaker(maker),
    ];
  }
  
  /**
   * Record a completed trade
   */
  recordTrade(match: PendingMatch, txid: string): Trade {
    const trade: Trade = {
      id: generateTradeId(),
      marketId: this.marketId,
      tokenType: match.makerOrder.tokenType,
      price: match.makerOrder.price, // Maker's price
      amount: match.fillAmount,
      bchAmount: match.bchAmount,
      makerOrderId: match.makerOrder.id,
      takerOrderId: match.takerOrder.id,
      txid,
      timestamp: new Date(),
    };
    
    this.trades.unshift(trade);
    
    // Keep last 1000 trades
    if (this.trades.length > 1000) {
      this.trades.pop();
    }
    
    // Emit event
    this.eventHandlers.onTradeExecuted?.(trade);
    
    return trade;
  }
  
  /**
   * Get recent trades
   */
  getRecentTrades(limit: number = 50): Trade[] {
    return this.trades.slice(0, limit);
  }
  
  /**
   * Get market summary
   */
  getSummary(): {
    yesSnapshot: OrderBookSnapshot;
    noSnapshot: OrderBookSnapshot;
    impliedProbability?: number;
    volume24h: bigint;
    trades24h: number;
  } {
    const yesSnapshot = this.yesBook.getSnapshot(5);
    const noSnapshot = this.noBook.getSnapshot(5);
    
    // Calculate implied probability from YES mid price
    let impliedProbability: number | undefined;
    if (yesSnapshot.bestBid && yesSnapshot.bestAsk) {
      const midPrice = (yesSnapshot.bestBid + yesSnapshot.bestAsk) / 2n;
      impliedProbability = Number(midPrice); // Price in sats = probability %
    }
    
    // Calculate 24h volume
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentTrades = this.trades.filter(t => t.timestamp >= oneDayAgo);
    const volume24h = recentTrades.reduce((sum, t) => sum + t.bchAmount, 0n);
    
    return {
      yesSnapshot,
      noSnapshot,
      impliedProbability,
      volume24h,
      trades24h: recentTrades.length,
    };
  }
  
  /**
   * Find covenant-locked orders that can be matched for secondary trading
   * 
   * This finds buy orders with locked BCH that can match sell orders with locked tokens.
   * Orders match when buyPrice >= sellPrice (at the sell price).
   */
  findCovenantMatches(tokenType: OrderTokenType): CovenantMatch[] {
    const book = tokenType === OrderTokenType.YES ? this.yesBook : this.noBook;
    const allOrders = book.getOrdersByMaker('*'); // Get all orders
    
    // Actually we need a method to get all orders, let's filter from what we have
    const buyOrders: BookOrder[] = [];
    const sellOrders: BookOrder[] = [];
    
    // This is a simplified approach - in production, you'd track these separately
    // For now, we rely on the database for covenant matching
    return [];
  }
  
  /**
   * Get all covenant-locked buy orders for a token type
   */
  getCovenantBuyOrders(tokenType: OrderTokenType): BookOrder[] {
    const book = tokenType === OrderTokenType.YES ? this.yesBook : this.noBook;
    return book.getOrdersByMaker('*').filter(o => 
      o.side === OrderSide.Buy && 
      o.lockTxid && 
      o.covenantAddress &&
      o.status === OrderStatus.Open
    );
  }
  
  /**
   * Get all covenant-locked sell orders for a token type
   */
  getCovenantSellOrders(tokenType: OrderTokenType): BookOrder[] {
    const book = tokenType === OrderTokenType.YES ? this.yesBook : this.noBook;
    return book.getOrdersByMaker('*').filter(o => 
      o.side === OrderSide.Sell && 
      o.lockTxid && 
      o.covenantAddress &&
      o.status === OrderStatus.Open
    );
  }
  
  /**
   * Find cross-book minting matches for active markets
   * 
   * Checks for complementary YES BUY + NO BUY orders where prices sum to >= $1.00.
   * This enables minting new token pairs when there's demand on both sides.
   * 
   * Price Scale: 100,000,000 = $1.00
   * 
   * Returns matches sorted by best execution price (highest total value first).
   */
  findMintingMatches(): MintingMatch[] {
    const PRICE_SCALE = 100_000_000n;
    
    const yesBuys = this.yesBook.getOpenBids();
    const noBuys = this.noBook.getOpenBids();
    
    if (yesBuys.length === 0 || noBuys.length === 0) {
      return [];
    }
    
    const matches: MintingMatch[] = [];
    
    // Check all pairs for complementary prices
    for (const yesOrder of yesBuys) {
      const yesRemaining = yesOrder.amount - (yesOrder.filledAmount ?? 0n);
      if (yesRemaining <= 0n) continue;
      
      for (const noOrder of noBuys) {
        const noRemaining = noOrder.amount - (noOrder.filledAmount ?? 0n);
        if (noRemaining <= 0n) continue;
        
        // Check if prices sum to >= $1.00
        const priceSum = yesOrder.price + noOrder.price;
        if (priceSum < PRICE_SCALE) continue;
        
        // Calculate match amount (minimum of both remaining amounts)
        const matchAmount = yesRemaining < noRemaining ? yesRemaining : noRemaining;
        
        // Calculate execution prices with price improvement (FIFO)
        let effectiveYesPrice = yesOrder.price;
        let effectiveNoPrice = noOrder.price;
        let priceImprovement: { side: 'yes' | 'no'; amount: bigint } | undefined;

        // Get order timestamps for FIFO-based maker/taker determination
        const yesTime = yesOrder.createdAt?.getTime() || Date.now();
        const noTime = noOrder.createdAt?.getTime() || Date.now();

        if (priceSum > PRICE_SCALE) {
          // Price improvement goes to the later order (FIFO)
          const surplus = priceSum - PRICE_SCALE;

          if (yesTime <= noTime) {
            // YES was first, NO gets improvement
            effectiveNoPrice = PRICE_SCALE - yesOrder.price;
            priceImprovement = { side: 'no', amount: surplus };
          } else {
            // NO was first, YES gets improvement
            effectiveYesPrice = PRICE_SCALE - noOrder.price;
            priceImprovement = { side: 'yes', amount: surplus };
          }
        }
        
        // Calculate MUSD amounts
        // Formula: (amount × price × MUSD_SCALE) / (TOKEN_SCALE × PRICE_SCALE)
        // With TOKEN_SCALE = 100,000, PRICE_SCALE = 100,000,000, MUSD_SCALE = 1,000,000
        // = (amount × price × 1,000,000) / (100,000 × 100,000,000)
        // = (amount × price) / 10,000,000
        const yesMusdAmount = (matchAmount * effectiveYesPrice) / 10_000_000n;
        const noMusdAmount = (matchAmount * effectiveNoPrice) / 10_000_000n;

        // Determine maker/taker based on FIFO (earlier order = maker)
        // YES is maker if it came first or at same time (<=), NO is maker only if strictly earlier (<)
        const yesMakerOrTaker = determineMakerOrTaker(yesTime, noTime);
        const noMakerOrTaker: 'maker' | 'taker' = noTime < yesTime ? 'maker' : 'taker';

        matches.push({
          yesOrder,
          noOrder,
          matchAmount,
          yesPrice: yesOrder.price,
          noPrice: noOrder.price,
          effectiveYesPrice,
          effectiveNoPrice,
          yesMusdAmount,
          noMusdAmount,
          yesMakerOrTaker,
          noMakerOrTaker,
          priceImprovement,
        });
      }
    }
    
    // Sort by matchAmount descending (prioritize larger fills)
    matches.sort((a, b) => Number(b.matchAmount - a.matchAmount));
    
    return matches;
  }
}

/**
 * Matched covenant order pair for secondary trading
 */
export interface CovenantMatch {
  /** Buy order (has BCH locked) */
  buyOrder: BookOrder;
  /** Sell order (has tokens locked) */
  sellOrder: BookOrder;
  /** Amount of tokens to trade */
  matchAmount: bigint;
  /** BCH amount (at sell price) */
  bchAmount: bigint;
  /** Execution price (sell order's price) */
  price: bigint;
}

/**
 * Cross-book minting match for active markets
 * 
 * When a YES BUY + NO BUY order have prices that sum to >= $1.00,
 * new tokens can be minted and distributed to both parties.
 */
export interface MintingMatch {
  /** YES BUY order */
  yesOrder: BookOrder;
  /** NO BUY order */
  noOrder: BookOrder;
  /** Amount of token pairs to mint */
  matchAmount: bigint;
  /** YES limit price (from order) */
  yesPrice: bigint;
  /** NO limit price (from order) */
  noPrice: bigint;
  /** Effective YES execution price (after price improvement) */
  effectiveYesPrice: bigint;
  /** Effective NO execution price (after price improvement) */
  effectiveNoPrice: bigint;
  /** MUSD amount from YES buyer */
  yesMusdAmount: bigint;
  /** MUSD amount from NO buyer */
  noMusdAmount: bigint;
  /** Maker/taker classification for YES buyer (FIFO: earlier = maker) */
  yesMakerOrTaker: MakerOrTaker;
  /** Maker/taker classification for NO buyer (FIFO: earlier = maker) */
  noMakerOrTaker: MakerOrTaker;
  /** Price improvement details (FIFO - later order gets improvement) */
  priceImprovement?: {
    side: 'yes' | 'no';
    amount: bigint;
  };
}

/**
 * Order Book Manager
 * Manages multiple market order books with stale-cache pattern.
 *
 * MongoDB is the source of truth. This manager:
 * - Tracks market metadata (categories, contract addresses)
 * - Generates order IDs
 * - Marks markets as stale when orders change
 * - Does NOT maintain authoritative order state (use DB for that)
 */
export class OrderBookManager {
  private markets: Map<MarketId, MarketOrderBook> = new Map();
  private eventHandlers: OrderBookEventHandler = {};

  /** Markets that have been modified and need refresh from DB */
  private staleMarkets: Set<MarketId> = new Set();

  /**
   * Set global event handlers
   */
  setEventHandlers(handlers: OrderBookEventHandler): void {
    this.eventHandlers = handlers;

    // Update existing markets
    for (const market of this.markets.values()) {
      market.setEventHandlers(handlers);
    }
  }

  /**
   * Register a market
   */
  registerMarket(
    marketId: MarketId,
    contractAddress: string,
    yesCategory: string,
    noCategory: string,
  ): MarketOrderBook {
    if (this.markets.has(marketId)) {
      return this.markets.get(marketId)!;
    }

    const book = new MarketOrderBook(marketId, contractAddress, yesCategory, noCategory);
    book.setEventHandlers(this.eventHandlers);
    this.markets.set(marketId, book);

    return book;
  }

  /**
   * Get market order book
   */
  getMarket(marketId: MarketId): MarketOrderBook | null {
    return this.markets.get(marketId) ?? null;
  }

  /**
   * List all markets
   */
  listMarkets(): MarketId[] {
    return Array.from(this.markets.keys());
  }

  /**
   * Mark a market's orderbook cache as stale.
   * Call this after any order changes (submit, fill, cancel).
   */
  markStale(marketId: MarketId): void {
    this.staleMarkets.add(marketId);
  }

  /**
   * Check if a market's cache is stale
   */
  isStale(marketId: MarketId): boolean {
    return this.staleMarkets.has(marketId);
  }

  /**
   * Clear stale flag for a market (call after refreshing from DB)
   */
  clearStale(marketId: MarketId): void {
    this.staleMarkets.delete(marketId);
  }

  /**
   * Submit order to a market.
   *
   * NOTE: This generates an order ID but does NOT update in-memory state.
   * MongoDB is the source of truth. The market is marked stale.
   * Matching should be done via database queries, not in-memory.
   */
  submitOrder(marketId: MarketId, order: Order): { orderId: OrderId; matches: PendingMatch[] } {
    const market = this.markets.get(marketId);
    if (!market) {
      throw new Error(`Market not found: ${marketId}`);
    }

    // Generate order ID without modifying in-memory state
    const orderId = generateOrderId();

    // Mark market as stale - callers should use DB for current state
    this.markStale(marketId);

    // Emit event for logging/monitoring
    this.eventHandlers.onOrderAdded?.({
      ...order,
      id: orderId,
      marketId,
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    });
    this.eventHandlers.onBookUpdate?.(marketId, order.tokenType);

    // Return empty matches - matching is done via DB queries (cross-book matching)
    return { orderId, matches: [] };
  }

  /**
   * Cancel an order.
   *
   * NOTE: This marks the market as stale but does NOT modify in-memory state.
   * The actual cancellation should be done in MongoDB.
   */
  cancelOrder(marketId: MarketId, orderId: OrderId): BookOrder | null {
    const market = this.markets.get(marketId);
    if (!market) {
      throw new Error(`Market not found: ${marketId}`);
    }

    // Mark market as stale
    this.markStale(marketId);

    // Emit event
    this.eventHandlers.onBookUpdate?.(marketId, OrderTokenType.YES);
    this.eventHandlers.onBookUpdate?.(marketId, OrderTokenType.NO);

    // Return null - callers should use DB for order state
    return null;
  }

  /**
   * Get order book snapshot.
   *
   * WARNING: This returns potentially stale in-memory data.
   * API endpoints should read directly from MongoDB instead.
   * Check isStale() before trusting this data.
   */
  getSnapshot(marketId: MarketId, tokenType: OrderTokenType, depth?: number): OrderBookSnapshot {
    const market = this.markets.get(marketId);
    if (!market) {
      throw new Error(`Market not found: ${marketId}`);
    }

    // Log warning if stale
    if (this.isStale(marketId)) {
      console.warn(`[OrderBookManager] WARNING: getSnapshot called for stale market ${marketId}. Use DB queries instead.`);
    }

    return market.getSnapshot(tokenType, depth);
  }
}

