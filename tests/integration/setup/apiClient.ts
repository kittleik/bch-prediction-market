/**
 * Test API Client
 *
 * HTTP client wrapper for calling coordinator and orderbook REST APIs.
 * Used by integration tests to interact with servers without frontend.
 */

import { TEST_COORDINATOR_URL, TEST_ORDERBOOK_URL } from './testServers.js';

// Response types matching the server APIs

export interface MarketResponse {
  id: string;
  question: string;
  status: 'pending' | 'active' | 'resolved';
  yesCategory?: string;
  noCategory?: string;
  contractAddress?: string;
  createdAt: string;
  outcome?: 'yes' | 'no';
}

export interface OrderResponse {
  id: string;
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  maker: string;
  makerPk: string;
  status: 'open' | 'filled' | 'partial' | 'cancelled' | 'locking';
  filledAmount: string;
  createdAt: number;
  lockTxid?: string;
  lockVout?: number;
}

export interface TradeResponse {
  id: string;
  marketId: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
  maker: string;
  txHash?: string;
  createdAt: number;
}

export interface OrderBookResponse {
  marketId: string;
  tokenType: 'yes' | 'no';
  bids: Array<{ price: string; amount: string; count: number }>;
  asks: Array<{ price: string; amount: string; count: number }>;
  bestBid?: string;
  bestAsk?: string;
}

export interface ApiError {
  code: string;
  message: string;
}

/**
 * API Client for integration tests
 */
export class TestApiClient {
  private coordinatorUrl: string;
  private orderbookUrl: string;

  constructor(
    coordinatorUrl: string = TEST_COORDINATOR_URL,
    orderbookUrl: string = TEST_ORDERBOOK_URL
  ) {
    this.coordinatorUrl = coordinatorUrl;
    this.orderbookUrl = orderbookUrl;
  }

  // ==========================================================================
  // Coordinator API - Market Management
  // ==========================================================================

  /**
   * Create a new market (instant pre-mint)
   *
   * The coordinator returns { success, market: {...}, transactions: {...} }
   */
  async createMarket(params: {
    question: string;
    category?: string;
    subcategory?: string;
    description?: string;
    resolutionDate?: number;
    resolutionCriteria?: string;
  }): Promise<MarketResponse> {
    const response = await fetch(`${this.coordinatorUrl}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to create market: ${error.message || error.error}`);
    }

    const data = await response.json();
    // Coordinator returns { success, market: {...} }
    return data.market || data;
  }

  /**
   * Get market details
   */
  async getMarket(marketId: string): Promise<MarketResponse> {
    const response = await fetch(`${this.coordinatorUrl}/markets/${marketId}`);

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to get market: ${error.message}`);
    }

    return response.json();
  }

  /**
   * List all markets
   */
  async listMarkets(): Promise<MarketResponse[]> {
    const response = await fetch(`${this.coordinatorUrl}/markets`);

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to list markets: ${error.message}`);
    }

    const data = await response.json();
    return data.markets || data;
  }

  /**
   * Get coordinator config
   */
  async getCoordinatorConfig(): Promise<{
    coordinatorPkh: string;
    coordinatorAddress: string;
    oraclePk: string;
  }> {
    const response = await fetch(`${this.coordinatorUrl}/coordinator`);

    if (!response.ok) {
      throw new Error('Failed to get coordinator config');
    }

    return response.json();
  }

  // ==========================================================================
  // Orderbook API - Order Management
  // ==========================================================================

  /**
   * Submit a signed order
   */
  async submitOrder(params: {
    marketId: string;
    side: 'buy' | 'sell';
    tokenType: 'yes' | 'no';
    amount: string;
    price: string;
    maker: string;
    makerPk: string;
    signature: string;
    nonce: string;
    expiry: number;
    // Optional covenant fields
    lockTxid?: string;
    lockVout?: number;
    covenantAddress?: string;
    covenantType?: 'buy' | 'sell';
  }): Promise<{ order: OrderResponse; matches?: unknown[] }> {
    const response = await fetch(`${this.orderbookUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to submit order: ${error.message}`);
    }

    return response.json();
  }

  /**
   * Get order status
   */
  async getOrder(orderId: string): Promise<OrderResponse> {
    const response = await fetch(`${this.orderbookUrl}/orders/${orderId}`);

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to get order: ${error.message}`);
    }

    return response.json();
  }

  /**
   * Cancel an order
   */
  async cancelOrder(orderId: string): Promise<{ success: boolean }> {
    const response = await fetch(`${this.orderbookUrl}/orders/${orderId}`, {
      method: 'DELETE',
    });

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to cancel order: ${error.message}`);
    }

    return response.json();
  }

  /**
   * Get order book for a market
   */
  async getOrderBook(
    marketId: string,
    tokenType: 'yes' | 'no'
  ): Promise<OrderBookResponse> {
    const response = await fetch(
      `${this.orderbookUrl}/markets/${marketId}/orderbook/${tokenType}`
    );

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to get order book: ${error.message}`);
    }

    return response.json();
  }

  /**
   * Get recent trades for a market
   */
  async getTrades(marketId: string, limit: number = 50): Promise<TradeResponse[]> {
    const response = await fetch(
      `${this.orderbookUrl}/trades/${marketId}?limit=${limit}`
    );

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to get trades: ${error.message}`);
    }

    const data = await response.json();
    return data.trades || data;
  }

  /**
   * Get pending matches (cross-book minting opportunities)
   */
  async getPendingMatches(marketId: string): Promise<unknown[]> {
    const response = await fetch(
      `${this.orderbookUrl}/matches?marketId=${marketId}`
    );

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to get pending matches: ${error.message}`);
    }

    const data = await response.json();
    return data.matches || data;
  }

  // ==========================================================================
  // Orderbook API - Market Registration
  // ==========================================================================

  /**
   * Register a market with the orderbook
   */
  async registerMarketWithOrderbook(params: {
    id: string;
    address: string;
    yesCategory: string;
    noCategory: string;
  }): Promise<{ success: boolean }> {
    const response = await fetch(`${this.orderbookUrl}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const error = (await response.json()) as ApiError;
      throw new Error(`Failed to register market: ${error.message}`);
    }

    return response.json();
  }

  // ==========================================================================
  // Health Checks
  // ==========================================================================

  /**
   * Check coordinator health
   */
  async checkCoordinatorHealth(): Promise<boolean> {
    try {
      const response = await fetch(`${this.coordinatorUrl}/`);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Check orderbook health
   */
  async checkOrderbookHealth(): Promise<boolean> {
    try {
      const response = await fetch(`${this.orderbookUrl}/health`);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Wait for servers to be healthy
   */
  async waitForServers(timeoutMs: number = 5000): Promise<void> {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      const coordinatorOk = await this.checkCoordinatorHealth();
      const orderbookOk = await this.checkOrderbookHealth();

      if (coordinatorOk && orderbookOk) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error('Servers did not become healthy within timeout');
  }
}

/**
 * Create a default test API client
 */
export function createTestApiClient(): TestApiClient {
  return new TestApiClient();
}
