/**
 * BCH Prediction Market - Order Book Server
 * 
 * REST API and WebSocket server using Bun + Hono.
 * 
 * ARCHITECTURE (Instant Pre-Minted Markets):
 * - Markets are created instantly with 1B YES + 1B NO tokens
 * - All tokens held by coordinator, distributed on order matches
 * - Cross-book matches (YES BUY + NO BUY) trigger distribution
 * 
 * Endpoints:
 * - GET  /markets              - List all markets
 * - GET  /markets/:id          - Get market details
 * - GET  /markets/:id/orderbook/:token - Get order book for YES/NO
 * - POST /orders               - Submit signed order
 * - GET  /orders/:id           - Get order status
 * - DELETE /orders/:id         - Cancel order
 * - GET  /trades               - Get recent trades
 * - GET  /trades/:marketId     - Get trades for market
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { OrderBookManager, MarketOrderBook, MintingMatch } from './OrderBook.js';
import {
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
  serializeOrderData,
  MarketActivationStatus,
} from '../sdk/types.js';
import {
  type BookOrder,
  MarketId,
  OrderId,
  Trade,
  PendingMatch,
  SubmitOrderRequest,
  SubmitOrderResponse,
  MarketSummary,
  WsEventType,
  WsOrderBookUpdate,
  WsTradeExecuted,
  WsMatchPending,
  bigIntToString,
  stringToBigInt,
} from './types.js';
import { createMarketFactory } from '../sdk/MarketFactory.js';
import { binToHex, hexToBin } from '@bitauth/libauth';
import * as db from '../db/index.js';
import { formatMusd } from '../config/musd.js';

// Covenant locking requirements
// For ACTIVE markets (P2P trading): BuyOrder/SellOrder covenants optional but recommended
// For PENDING markets (pre-activation): MintingOrder covenants can prevent ghost orders
//
// REQUIRE_MINTING_ORDER_COVENANT: When true, pending market orders must include
// covenant proof (lockTxid, lockVout, covenantAddress) and the UTXO is validated on-chain.
const REQUIRE_COVENANT_LOCK_ACTIVE = false; // For secondary trading (existing tokens)
const REQUIRE_MINTING_ORDER_COVENANT = true; // Require MintingOrder covenants for pending markets

// Coordinator API URL
const COORDINATOR_URL = 'http://localhost:3002';

// Electrum provider for on-chain validation
import { ElectrumNetworkProvider } from 'cashscript';
const provider = new ElectrumNetworkProvider('chipnet');

// MUSD configuration for order validation
import { MUSD_CATEGORY_TXID } from '../config/musd.js';

// =============================================================================
// Server State
// =============================================================================

const orderBookManager = new OrderBookManager();

/** Pending matches awaiting settlement */
const pendingMatches: Map<string, PendingMatch> = new Map();

/** Connected WebSocket clients */
const wsClients: Map<string, { ws: any; subscriptions: Set<string> }> = new Map();

/** 
 * Pending market orders (before activation)
 * Maps marketId -> { yesOrders: [], noOrders: [] }
 */
const pendingMarketOrders: Map<string, {
  yesOrders: BookOrder[];
  noOrders: BookOrder[];
}> = new Map();

/** Market status tracking */
const marketStatus: Map<string, 'pending' | 'active'> = new Map();

// =============================================================================
// Cross-Book Distribution (Pre-Minted Tokens)
// =============================================================================

/**
 * Execute a distribution match via the coordinator
 * 
 * This distributes pre-minted YES + NO tokens from coordinator to buyers.
 * The coordinator holds 1B of each token type and transfers on match.
 */
async function executeDistribution(
  marketId: string,
  match: MintingMatch,
): Promise<{ yesTxid: string; noTxid: string; yesRecipient: string; noRecipient: string }> {
  console.log(`[Distribution] Executing cross-book distribution for market ${marketId}`);
  console.log(`[Distribution]   Match amount: ${match.matchAmount} tokens`);
  console.log(`[Distribution]   YES buyer: ${match.yesOrder.maker}`);
  console.log(`[Distribution]   NO buyer: ${match.noOrder.maker}`);
  
  // Build covenant info if orders have covenants locked
  const yesCovenant = match.yesOrder.covenantAddress ? {
    lockTxid: match.yesOrder.lockTxid,
    lockVout: match.yesOrder.lockVout,
    address: match.yesOrder.covenantAddress,
    makerPkh: match.yesOrder.makerPkh,
    price: match.yesOrder.covenantPrice,
  } : undefined;
  
  const noCovenant = match.noOrder.covenantAddress ? {
    lockTxid: match.noOrder.lockTxid,
    lockVout: match.noOrder.lockVout,
    address: match.noOrder.covenantAddress,
    makerPkh: match.noOrder.makerPkh,
    price: match.noOrder.covenantPrice,
  } : undefined;
  
  if (yesCovenant) {
    console.log(`[Distribution]   YES covenant: ${yesCovenant.lockTxid}:${yesCovenant.lockVout}`);
  }
  if (noCovenant) {
    console.log(`[Distribution]   NO covenant: ${noCovenant.lockTxid}:${noCovenant.lockVout}`);
  }
  
  // Call coordinator's distribute endpoint
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/distribute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: match.matchAmount.toString(),
      yesRecipient: match.yesOrder.maker,
      noRecipient: match.noOrder.maker,
      yesMusdAmount: match.yesMusdAmount.toString(),
      noMusdAmount: match.noMusdAmount.toString(),
      // Include covenant details for MUSD collection
      yesCovenant,
      noCovenant,
    }),
  });
  
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Unknown error' }));
    throw new Error(`Coordinator distribution failed: ${error.message || error.error || response.statusText}`);
  }
  
  const result = await response.json();
  
  console.log(`[Distribution] ✅ Distributed ${match.matchAmount} token pairs`);
  console.log(`[Distribution]   YES TX: ${result.yesTxid}`);
  console.log(`[Distribution]   NO TX: ${result.noTxid}`);
  if (result.musdCollected) {
    console.log(`[Distribution]   MUSD collected: ${result.musdCollected}`);
  }
  
  return {
    yesTxid: result.yesTxid,
    noTxid: result.noTxid,
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
  };
}

// =============================================================================
// Hono App
// =============================================================================

const app = new Hono();

// Middleware
app.use('*', cors());
app.use('*', logger());

// Error handler
app.onError((err, c) => {
  console.error('Server error:', err);
  return c.json({
    code: 'INTERNAL_ERROR',
    message: err.message,
  }, 500);
});

// =============================================================================
// Market Routes
// =============================================================================

/**
 * GET /markets - List all markets
 */
app.get('/markets', (c) => {
  const marketIds = orderBookManager.listMarkets();
  const summaries: (MarketSummary & { status: string })[] = [];
  
  for (const id of marketIds) {
    const status = marketStatus.get(id) || 'active';
    
    if (status === 'pending') {
      // Pending market - no real order book yet
      const pending = pendingMarketOrders.get(id);
      summaries.push({
        id,
        contractAddress: '',
        yesCategory: '',
        noCategory: '',
        status: 'pending',
        yesBestBid: undefined,
        yesBestAsk: undefined,
        noBestBid: undefined,
        noBestAsk: undefined,
        impliedProbability: undefined,
        volume24h: 0n,
        trades24h: 0,
        pendingOrders: {
          yes: pending?.yesOrders.length || 0,
          no: pending?.noOrders.length || 0,
        },
      } as any);
      continue;
    }
    
    const market = orderBookManager.getMarket(id);
    if (!market) continue;
    
    const summary = market.getSummary();
    summaries.push({
      id,
      contractAddress: market.contractAddress,
      yesCategory: market.yesCategory,
      noCategory: market.noCategory,
      status: 'active',
      yesBestBid: summary.yesSnapshot.bestBid,
      yesBestAsk: summary.yesSnapshot.bestAsk,
      noBestBid: summary.noSnapshot.bestBid,
      noBestAsk: summary.noSnapshot.bestAsk,
      impliedProbability: summary.impliedProbability,
      volume24h: summary.volume24h,
      trades24h: summary.trades24h,
    } as any);
  }
  
  // Also include pending-only markets
  for (const [id, status] of marketStatus) {
    if (status === 'pending' && !summaries.find(s => s.id === id)) {
      const pending = pendingMarketOrders.get(id);
      summaries.push({
        id,
        contractAddress: '',
        yesCategory: '',
        noCategory: '',
        status: 'pending',
        yesBestBid: undefined,
        yesBestAsk: undefined,
        noBestBid: undefined,
        noBestAsk: undefined,
        impliedProbability: undefined,
        volume24h: 0n,
        trades24h: 0,
        pendingOrders: {
          yes: pending?.yesOrders.length || 0,
          no: pending?.noOrders.length || 0,
        },
      } as any);
    }
  }
  
  return c.json({
    markets: summaries.map(s => ({
      ...s,
      yesBestBid: s.yesBestBid ? bigIntToString(s.yesBestBid) : null,
      yesBestAsk: s.yesBestAsk ? bigIntToString(s.yesBestAsk) : null,
      noBestBid: s.noBestBid ? bigIntToString(s.noBestBid) : null,
      noBestAsk: s.noBestAsk ? bigIntToString(s.noBestAsk) : null,
      volume24h: bigIntToString(s.volume24h),
    })),
  });
});

/**
 * POST /markets - Register a market (supports both pending and active)
 */
app.post('/markets', async (c) => {
  try {
    const body = await c.req.json<{
      marketId: string;
      question?: string;
      contractAddress?: string;
      yesCategory?: string;
      noCategory?: string;
      yesCategoryTxid?: string;
      noCategoryTxid?: string;
      status?: 'pending' | 'active';
    }>();
    
    const status = body.status || (body.yesCategory ? 'active' : 'pending');
    
    if (status === 'pending') {
      // Register pending market (no order book yet)
      console.log(`[OrderBook] Registering pending market: ${body.marketId}`);
      marketStatus.set(body.marketId, 'pending');
      pendingMarketOrders.set(body.marketId, {
        yesOrders: [],
        noOrders: [],
      });
      
      // Create market in database if it doesn't exist
      const existingMarket = await db.getMarket(body.marketId);
      if (!existingMarket) {
        await db.createMarket(body.marketId, body.question || 'Unknown question');
      }
      
      return c.json({
        success: true,
        marketId: body.marketId,
        status: 'pending',
        message: 'Market registered as pending. Will activate on first complementary match.',
      });
    }
    
    // Register active market with order book
    if (!body.yesCategory || !body.noCategory) {
      return c.json({
        code: 'INVALID_REQUEST',
        message: 'Active markets require yesCategory and noCategory',
      }, 400);
    }
    
    const market = orderBookManager.registerMarket(
      body.marketId,
      body.contractAddress || '',
      body.yesCategory,
      body.noCategory,
    );
    
    marketStatus.set(body.marketId, 'active');
    
    // Clear any pending orders (they should be re-submitted)
    pendingMarketOrders.delete(body.marketId);
    
    // Create or update market in database for price tracking
    const existingMarket = await db.getMarket(body.marketId);
    if (!existingMarket) {
      // Create new market in DB
      await db.createMarket(body.marketId, body.question || 'Unknown question');
      // Activate it with the token categories (but no initial prices)
      await db.activateMarket(
        body.marketId,
        body.yesCategoryTxid || body.yesCategory,
        body.noCategoryTxid || body.noCategory,
        body.contractAddress || '',
        0, // Initial YES price (will be set on first trade)
        0, // Initial NO price (will be set on first trade)
      );
      console.log(`[OrderBook] Created database entry for active market: ${body.marketId}`);
    }
    
    return c.json({
      success: true,
      marketId: market.marketId,
      status: 'active',
    });
  } catch (err: any) {
    return c.json({
      code: 'INVALID_REQUEST',
      message: err.message,
    }, 400);
  }
});

/**
 * GET /markets/:id - Get market details
 */
app.get('/markets/:id', (c) => {
  const marketId = c.req.param('id');
  const status = marketStatus.get(marketId);
  
  if (status === 'pending') {
    const pending = pendingMarketOrders.get(marketId);
    return c.json({
      id: marketId,
      status: 'pending',
      message: 'Market awaiting first complementary trade for activation',
      pendingOrders: {
        yes: pending?.yesOrders.length || 0,
        no: pending?.noOrders.length || 0,
      },
      yesBuyOrders: pending?.yesOrders.filter(o => o.side === OrderSide.Buy).length || 0,
      noBuyOrders: pending?.noOrders.filter(o => o.side === OrderSide.Buy).length || 0,
    });
  }
  
  const market = orderBookManager.getMarket(marketId);
  
  if (!market) {
    return c.json({
      code: 'MARKET_NOT_FOUND',
      message: `Market not found: ${marketId}`,
    }, 404);
  }
  
  const summary = market.getSummary();
  
  return c.json({
    id: marketId,
    status: 'active',
    contractAddress: market.contractAddress,
    yesCategory: market.yesCategory,
    noCategory: market.noCategory,
    yesOrderBook: {
      bestBid: summary.yesSnapshot.bestBid ? bigIntToString(summary.yesSnapshot.bestBid) : null,
      bestAsk: summary.yesSnapshot.bestAsk ? bigIntToString(summary.yesSnapshot.bestAsk) : null,
      spread: summary.yesSnapshot.spread ? bigIntToString(summary.yesSnapshot.spread) : null,
      bids: summary.yesSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: summary.yesSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    noOrderBook: {
      bestBid: summary.noSnapshot.bestBid ? bigIntToString(summary.noSnapshot.bestBid) : null,
      bestAsk: summary.noSnapshot.bestAsk ? bigIntToString(summary.noSnapshot.bestAsk) : null,
      spread: summary.noSnapshot.spread ? bigIntToString(summary.noSnapshot.spread) : null,
      bids: summary.noSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: summary.noSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    impliedProbability: summary.impliedProbability,
    volume24h: bigIntToString(summary.volume24h),
    trades24h: summary.trades24h,
  });
});

/**
 * GET /markets/:id/price - Get last traded prices for a market
 */
app.get('/markets/:id/price', async (c) => {
  const marketId = c.req.param('id');
  
  // Get market from database
  const market = await db.getMarket(marketId);
  
  if (!market) {
    // Check if market is pending in memory
    const status = marketStatus.get(marketId);
    if (status === 'pending') {
      return c.json({
        marketId,
        status: 'pending',
        yesPrice: null,
        noPrice: null,
        message: 'Market pending - no trades yet',
      });
    }
    
    return c.json({
      code: 'MARKET_NOT_FOUND',
      message: `Market not found: ${marketId}`,
    }, 404);
  }
  
  // Return null for prices that are 0 (not yet set) so frontend shows "—" instead of "$0.00"
  const yesPrice = market.last_yes_price && market.last_yes_price > 0 ? market.last_yes_price : null;
  const noPrice = market.last_no_price && market.last_no_price > 0 ? market.last_no_price : null;
  
  return c.json({
    marketId,
    status: market.status,
    yesPrice,
    noPrice,
    yesCategory: market.yes_category,
    noCategory: market.no_category,
    contractAddress: market.contract_address,
    activatedAt: market.activated_at,
  });
});

/**
 * GET /markets/:id/volume - Get total volume for a market since creation
 */
app.get('/markets/:id/volume', async (c) => {
  const marketId = c.req.param('id');

  try {
    const volume = await db.getMarketVolume(marketId);
    return c.json(volume);
  } catch (err) {
    console.error(`[Volume] Error fetching volume for ${marketId}:`, err);
    return c.json({
      totalVolume: 0,
      tradeCount: 0,
      yesVolume: 0,
      noVolume: 0,
    });
  }
});

/**
 * GET /markets/:id/holders - Get top token holders for a market
 */
app.get('/markets/:id/holders', async (c) => {
  const marketId = c.req.param('id');
  const limit = parseInt(c.req.query('limit') ?? '10');

  try {
    const holders = await db.getMarketHolders(marketId, limit);
    return c.json(holders);
  } catch (err) {
    console.error(`[Holders] Error fetching holders for ${marketId}:`, err);
    return c.json({
      yesHolders: [],
      noHolders: [],
    });
  }
});

/**
 * GET /markets/:id/price-history - Get price history for chart
 *
 * Query params:
 *   bucket: Time bucket size in minutes (default: 60)
 *   limit: Max number of data points to return (default: 168 = 7 days hourly)
 */
app.get('/markets/:id/price-history', async (c) => {
  const marketId = c.req.param('id');
  const bucket = parseInt(c.req.query('bucket') ?? '60');
  const limit = parseInt(c.req.query('limit') ?? '168');

  try {
    const history = await db.getMarketPriceHistory(marketId, bucket, limit);
    return c.json(history);
  } catch (err) {
    console.error(`[PriceHistory] Error fetching history for ${marketId}:`, err);
    return c.json([]);
  }
});

/**
 * GET /markets/:id/trades - Get recent trades for a market
 */
app.get('/markets/:id/trades', async (c) => {
  const marketId = c.req.param('id');
  const limit = parseInt(c.req.query('limit') ?? '50');
  
  const trades = await db.getRecentTrades(marketId, limit);
  
  return c.json({
    marketId,
    trades: trades.map(t => ({
      id: t.id,
      side: t.side,
      price: t.price,
      amount: t.amount,
      maker: t.maker,
      taker: t.taker,
      txHash: t.tx_hash,
      createdAt: t.created_at,
    })),
  });
});

/**
 * GET /markets/:id/orderbook/:token - Get order book for specific token
 */
app.get('/markets/:id/orderbook/:token', (c) => {
  const marketId = c.req.param('id');
  const tokenParam = c.req.param('token').toUpperCase();
  const depth = parseInt(c.req.query('depth') ?? '20');
  
  if (tokenParam !== 'YES' && tokenParam !== 'NO') {
    return c.json({
      code: 'INVALID_TOKEN',
      message: `Invalid token type: ${tokenParam}. Must be YES or NO`,
    }, 400);
  }
  
  const status = marketStatus.get(marketId);
  if (status === 'pending') {
    const pending = pendingMarketOrders.get(marketId);
    const orders = tokenParam === 'YES' ? pending?.yesOrders : pending?.noOrders;
    
    return c.json({
      marketId,
      tokenType: tokenParam,
      status: 'pending',
      message: 'Market not yet active - these are pre-activation orders',
      orders: (orders || []).map(o => ({
        id: o.id,
        side: o.side === OrderSide.Buy ? 'BUY' : 'SELL',
        amount: bigIntToString(o.amount),
        price: bigIntToString(o.price),
      })),
    });
  }
  
  const tokenType = tokenParam === 'YES' ? OrderTokenType.YES : OrderTokenType.NO;
  
  try {
    const snapshot = orderBookManager.getSnapshot(marketId, tokenType, depth);
    
    return c.json({
      marketId: snapshot.marketId,
      tokenType: snapshot.tokenType,
      status: 'active',
      bestBid: snapshot.bestBid ? bigIntToString(snapshot.bestBid) : null,
      bestAsk: snapshot.bestAsk ? bigIntToString(snapshot.bestAsk) : null,
      spread: snapshot.spread ? bigIntToString(snapshot.spread) : null,
      bids: snapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: snapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      timestamp: snapshot.timestamp.toISOString(),
    });
  } catch (err: any) {
    return c.json({
      code: 'MARKET_NOT_FOUND',
      message: err.message,
    }, 404);
  }
});

// =============================================================================
// Order Routes
// =============================================================================

/**
 * POST /orders - Submit a signed order
 * 
 * For pending markets: stores order and checks for complementary match
 * For active markets: normal order book submission
 */
app.post('/orders', async (c) => {
  try {
    const body = await c.req.json<SubmitOrderRequest>();
    
    // Validate required fields
    if (!body.marketId || !body.signature) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Missing required fields: marketId, signature',
      }, 400);
    }
    
    const status = marketStatus.get(body.marketId);
    
    // Handle pending market orders
    if (status === 'pending') {
      return await handlePendingMarketOrder(c, body);
    }
    
    // Check if active market exists
    const market = orderBookManager.getMarket(body.marketId);
    if (!market) {
      return c.json({
        code: 'MARKET_NOT_FOUND',
        message: `Market not found: ${body.marketId}`,
      }, 404);
    }
    
    // Handle active market order (normal flow)
    const hasPubKey = body.makerPk && body.makerPk.length === 66 && body.makerPk !== body.maker;
    const hasCovenant = !!(body.lockTxid && body.lockVout !== undefined && body.covenantAddress);
    
    // Check if covenant lock is required for active markets (P2P trading)
    if (REQUIRE_COVENANT_LOCK_ACTIVE && !hasCovenant) {
      return c.json({
        code: 'COVENANT_REQUIRED',
        message: 'Limit orders require covenant-locked funds. Please lock MUSD (for buy) or outcome tokens (for sell) first.',
      }, 400);
    }
    
    // Validate covenant UTXO exists on-chain if provided
    if (hasCovenant) {
      console.log(`[Orders] 🔒 Validating covenant UTXO: ${body.lockTxid}:${body.lockVout}`);
      
      const covenantUtxo = await validateCovenantUtxo(
        body.covenantAddress!,
        body.lockTxid!,
        body.lockVout!,
      );
      
      if (!covenantUtxo) {
        return c.json({
          code: 'COVENANT_UTXO_NOT_FOUND',
          message: `Covenant UTXO not found at ${body.covenantAddress}. Ensure lock TX is confirmed.`,
        }, 400);
      }
      
      // For sell orders, verify tokens are present
      if (body.side === OrderSide.Sell) {
        if (!covenantUtxo.token) {
          return c.json({
            code: 'NO_TOKENS_IN_COVENANT',
            message: 'Sell order covenant must contain tokens',
          }, 400);
        }
        
        const orderAmount = stringToBigInt(body.amount);
        if (covenantUtxo.token.amount < orderAmount) {
          return c.json({
            code: 'INSUFFICIENT_TOKENS',
            message: `Covenant has ${covenantUtxo.token.amount} tokens, order needs ${orderAmount}`,
          }, 400);
        }
        
        console.log(`[Orders] ✅ Sell order validated: ${covenantUtxo.token.amount} tokens locked`);
      } else {
        // For buy orders, verify MUSD tokens are present
        const orderAmount = stringToBigInt(body.amount);
        const orderPrice = stringToBigInt(body.price);
        // Calculate required MUSD:
        // - orderAmount is in TOKEN_SCALE units (100,000 = 1 token)
        // - orderPrice is in PRICE_SCALE units (100,000,000 = $1.00)
        // - Result is in raw MUSD units (1,000,000 = 1 MUSD)
        // Formula: (amount × price × MUSD_SCALE) / (TOKEN_SCALE × PRICE_SCALE)
        //        = (amount × price × 1,000,000) / (100,000 × 100,000,000)
        //        = (amount × price) / 10,000,000
        const requiredMusd = (orderAmount * orderPrice) / 10_000_000n;
        
        if (!covenantUtxo.token) {
          return c.json({
            code: 'NO_MUSD_IN_COVENANT',
            message: 'Buy order covenant must contain MUSD tokens',
          }, 400);
        }
        
        if (covenantUtxo.token.category !== MUSD_CATEGORY_TXID) {
          return c.json({
            code: 'WRONG_TOKEN_CATEGORY',
            message: `Buy order covenant must contain MUSD (expected ${MUSD_CATEGORY_TXID}, got ${covenantUtxo.token.category})`,
          }, 400);
        }
        
        if (covenantUtxo.token.amount < requiredMusd) {
          return c.json({
            code: 'INSUFFICIENT_MUSD',
            message: `Covenant has ${covenantUtxo.token.amount} MUSD, order needs ${requiredMusd}`,
          }, 400);
        }
        
        console.log(`[Orders] ✅ Buy order validated: ${covenantUtxo.token.amount} MUSD locked`);
      }
    } else {
      console.log('[Orders] ⚠️ Order without covenant lock (legacy mode)');
    }
    
    const order: Order = {
      maker: body.maker,
      makerPk: hasPubKey ? hexToBin(body.makerPk) : new Uint8Array(33),
      side: body.side,
      tokenCategory: body.tokenType === OrderTokenType.YES
        ? market.yesCategory
        : market.noCategory,
      tokenType: body.tokenType,
      amount: stringToBigInt(body.amount),
      price: stringToBigInt(body.price),
      nonce: stringToBigInt(body.nonce),
      expiry: BigInt(body.expiry),
      signature: hexToBin(body.signature),
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };

    // Validate signature (skip if no valid pubkey)
    if (hasPubKey) {
      const isValid = await validateOrderSignature(order);
      if (!isValid) {
        return c.json({
          code: 'INVALID_SIGNATURE',
          message: 'Order signature verification failed',
        }, 400);
      }
    } else {
      console.log('[Orders] ⚠️ Skipping signature verification (WalletConnect mode)');
    }
    
    // Submit to order book (with covenant metadata)
    const bookOrder: BookOrder = {
      ...order,
      id: '', // Will be assigned by order book
      marketId: body.marketId,
      lockTxid: body.lockTxid,
      lockVout: body.lockVout,
      covenantAddress: body.covenantAddress,
      covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
      // For BuyOrder covenant reconstruction during distribution
      makerPkh: body.makerPkh,
      covenantPrice: body.covenantPrice,
    };
    
    const result = orderBookManager.submitOrder(body.marketId, bookOrder);
    
    // Persist order to MongoDB (for active markets too)
    await db.createOrder({
      id: result.orderId,
      marketId: body.marketId,
      side: body.side === OrderSide.Buy ? 'buy' : 'sell',
      tokenType: body.tokenType === OrderTokenType.YES ? 'yes' : 'no',
      amount: body.amount,
      price: body.price,
      maker: body.maker,
      makerPk: body.makerPk,
      signature: body.signature,
      nonce: body.nonce,
      expiry: body.expiry,
      // Covenant fields
      lockTxid: body.lockTxid,
      lockVout: body.lockVout,
      covenantAddress: body.covenantAddress,
      covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
    });
    
    // Store pending matches (same-book BUY/SELL matches)
    for (const match of result.matches) {
      pendingMatches.set(match.id, match);
    }
    
    // Check for cross-book minting matches (YES BUY + NO BUY)
    // Only check if this is a BUY order (minting requires both sides to be buyers)
    let mintingMatches: MintingMatch[] = [];
    if (body.side === OrderSide.Buy) {
      mintingMatches = market.findMintingMatches();
      
      if (mintingMatches.length > 0) {
        console.log(`[Orders] 🎯 Found ${mintingMatches.length} cross-book minting match(es)!`);
        
        // Process the best match (largest fill)
        const bestMatch = mintingMatches[0];
        console.log(`[Orders]   Best match: ${bestMatch.matchAmount} tokens`);
        console.log(`[Orders]   YES @ $${Number(bestMatch.effectiveYesPrice) / 100_000_000} (${formatMusd(bestMatch.yesMusdAmount)} MUSD)`);
        console.log(`[Orders]   NO  @ $${Number(bestMatch.effectiveNoPrice) / 100_000_000} (${formatMusd(bestMatch.noMusdAmount)} MUSD)`);
        
        if (bestMatch.priceImprovement) {
          const improvementUsd = Number(bestMatch.priceImprovement.amount) / 100_000_000;
          console.log(`[Orders] 💰 Price improvement: ${bestMatch.priceImprovement.side.toUpperCase()} saves $${improvementUsd.toFixed(4)} per token!`);
        }
        
        // Trigger distribution via coordinator
        try {
          const distResult = await executeDistribution(body.marketId, bestMatch);
          console.log(`[Orders] ✅ Distribution executed: YES=${distResult.yesTxid}, NO=${distResult.noTxid}`);
          
          // Update order states after successful minting
          bestMatch.yesOrder.filledAmount = (bestMatch.yesOrder.filledAmount ?? 0n) + bestMatch.matchAmount;
          bestMatch.noOrder.filledAmount = (bestMatch.noOrder.filledAmount ?? 0n) + bestMatch.matchAmount;
          
          if (bestMatch.yesOrder.filledAmount >= bestMatch.yesOrder.amount) {
            bestMatch.yesOrder.status = OrderStatus.Filled;
          } else {
            bestMatch.yesOrder.status = OrderStatus.PartiallyFilled;
          }
          
          if (bestMatch.noOrder.filledAmount >= bestMatch.noOrder.amount) {
            bestMatch.noOrder.status = OrderStatus.Filled;
          } else {
            bestMatch.noOrder.status = OrderStatus.PartiallyFilled;
          }
          
          // Update database - order statuses
          await db.updateOrderStatus(bestMatch.yesOrder.id, bestMatch.yesOrder.status === OrderStatus.Filled ? 'filled' : 'partial', bestMatch.yesOrder.filledAmount.toString());
          await db.updateOrderStatus(bestMatch.noOrder.id, bestMatch.noOrder.status === OrderStatus.Filled ? 'filled' : 'partial', bestMatch.noOrder.filledAmount.toString());
          
          // Record trades and update market prices after successful distribution
          const yesPrice = Number(bestMatch.effectiveYesPrice) / 100_000_000; // Convert from PRICE_SCALE to decimal
          const noPrice = Number(bestMatch.effectiveNoPrice) / 100_000_000;
          const tradeAmount = Number(bestMatch.matchAmount) / 100_000; // Convert from TOKEN_SCALE to shares

          // Record the trades - makers are buyers receiving tokens
          await db.recordTrade(
            body.marketId,
            'yes',
            yesPrice,
            tradeAmount,
            bestMatch.yesOrder.maker,  // recipient = YES buyer
            bestMatch.yesOrder.maker,
            undefined,
            distResult.yesTxid,
          );
          await db.recordTrade(
            body.marketId,
            'no',
            noPrice,
            tradeAmount,
            bestMatch.noOrder.maker,   // recipient = NO buyer
            bestMatch.noOrder.maker,
            undefined,
            distResult.noTxid,
          );
          
          // Update market's last traded prices
          await db.updatePrices(body.marketId, yesPrice, noPrice);
          console.log(`[Orders] 📊 Updated market prices: YES=$${yesPrice.toFixed(2)}, NO=$${noPrice.toFixed(2)}`);
          
          // Broadcast updates for both books
          broadcastOrderBookUpdate(body.marketId, OrderTokenType.YES);
          broadcastOrderBookUpdate(body.marketId, OrderTokenType.NO);
          
        } catch (mintError: any) {
          console.error(`[Orders] ❌ Minting match execution failed:`, mintError.message);
          // Order is still placed, minting just failed - could retry later
        }
      }
    }
    
    // Broadcast updates
    broadcastOrderBookUpdate(body.marketId, body.tokenType);
    
    for (const match of result.matches) {
      broadcastMatchPending(match);
    }
    
    const response: SubmitOrderResponse = {
      orderId: result.orderId,
      status: result.matches.length > 0 
        ? (result.matches.reduce((sum, m) => sum + m.fillAmount, 0n) >= order.amount
          ? OrderStatus.Filled
          : OrderStatus.PartiallyFilled)
        : OrderStatus.Open,
      matches: result.matches,
      mintingMatches: mintingMatches.length > 0 ? mintingMatches.map(m => ({
        yesOrderId: m.yesOrder.id,
        noOrderId: m.noOrder.id,
        matchAmount: bigIntToString(m.matchAmount),
        yesMusdAmount: bigIntToString(m.yesMusdAmount),
        noMusdAmount: bigIntToString(m.noMusdAmount),
      })) : undefined,
    };
    
    return c.json({
      ...response,
      matches: response.matches?.map(m => ({
        id: m.id,
        fillAmount: bigIntToString(m.fillAmount),
        bchAmount: bigIntToString(m.bchAmount),
        expiresAt: m.expiresAt.toISOString(),
      })),
    });
  } catch (err: any) {
    console.error('Submit order error:', err);
    return c.json({
      code: 'SUBMIT_FAILED',
      message: err.message,
    }, 400);
  }
});

/**
 * Handle order for pending market
 * Stores order and checks for complementary match to trigger activation
 * 
 * REQUIRES MintingOrder covenant lock to prevent ghost orders!
 */
async function handlePendingMarketOrder(c: any, body: SubmitOrderRequest): Promise<Response> {
  console.log(`[OrderBook] Processing order for pending market: ${body.marketId}`);
  
  const pending = pendingMarketOrders.get(body.marketId) || {
    yesOrders: [],
    noOrders: [],
  };
  
  // Check for covenant lock
  const hasCovenant = !!(body.lockTxid && body.lockVout !== undefined && body.covenantAddress);
  
  // REQUIRE MintingOrder covenant for pending markets (prevents ghost orders)
  if (REQUIRE_MINTING_ORDER_COVENANT && !hasCovenant) {
    return c.json({
      code: 'MINTING_ORDER_REQUIRED',
      message: 'Pending market orders require MUSD to be locked in a MintingOrder covenant. This prevents ghost orders and ensures your order is backed by real funds.',
    }, 400);
  }
  
  // Validate MintingOrder covenant if provided
  if (hasCovenant) {
    console.log(`[OrderBook] 🔒 Validating MintingOrder covenant: ${body.lockTxid}:${body.lockVout}`);
    
    const tokenAmount = stringToBigInt(body.amount);
    const pricePerToken = stringToBigInt(body.price);
    
    const validation = await validateMintingOrderCovenant(
      body.covenantAddress!,
      body.lockTxid!,
      body.lockVout!,
      tokenAmount,
      pricePerToken,
    );
    
    if (!validation.valid) {
      return c.json({
        code: 'INVALID_MINTING_ORDER',
        message: validation.error || 'MintingOrder covenant validation failed',
      }, 400);
    }
    
    console.log(`[OrderBook] ✅ MintingOrder validated with ${validation.utxo?.musdAmount} MUSD locked`);
  }
  
  // Create book order
  const orderId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const bookOrder: BookOrder = {
    id: orderId,
    marketId: body.marketId,
    maker: body.maker,
    makerPk: body.makerPk ? hexToBin(body.makerPk) : new Uint8Array(33),
    side: body.side,
    tokenCategory: '', // Unknown until activation
    tokenType: body.tokenType,
    amount: stringToBigInt(body.amount),
    price: stringToBigInt(body.price),
    nonce: stringToBigInt(body.nonce),
    expiry: BigInt(body.expiry),
    signature: hexToBin(body.signature),
    status: OrderStatus.Open,
    filledAmount: 0n,
    createdAt: new Date(),
    // Covenant fields
    lockTxid: body.lockTxid,
    lockVout: body.lockVout,
    covenantAddress: body.covenantAddress,
    covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
  };

  // Add to pending orders (in-memory)
  if (body.tokenType === OrderTokenType.YES) {
    pending.yesOrders.push(bookOrder);
  } else {
    pending.noOrders.push(bookOrder);
  }
  pendingMarketOrders.set(body.marketId, pending);
  
  // Persist order to MongoDB
  await db.createOrder({
    id: orderId,
    marketId: body.marketId,
    side: body.side === OrderSide.Buy ? 'buy' : 'sell',
    tokenType: body.tokenType === OrderTokenType.YES ? 'yes' : 'no',
    amount: body.amount,
    price: body.price,
    maker: body.maker,
    makerPk: body.makerPk,
    signature: body.signature,
    nonce: body.nonce,
    expiry: body.expiry,
    // Covenant fields
    lockTxid: body.lockTxid,
    lockVout: body.lockVout,
    covenantAddress: body.covenantAddress,
    covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
  });
  
  console.log(`[OrderBook] Added ${body.tokenType} order for pending market. YES: ${pending.yesOrders.length}, NO: ${pending.noOrders.length}`);
  
  // Check for complementary match
  // We need a YES BUY order and a NO BUY order with prices that sum to $1.00 (PRICE_SCALE)
  // Amounts don't need to match exactly - we'll use partial fills
  const yesBuys = pending.yesOrders.filter(o => o.side === OrderSide.Buy);
  const noBuys = pending.noOrders.filter(o => o.side === OrderSide.Buy);
  
  // PRICE_SCALE: 100,000,000 = $1.00 (matches frontend TradeForm.tsx)
  const PRICE_SCALE = 100_000_000n;
  
  if (yesBuys.length > 0 && noBuys.length > 0) {
    // Find complementary price matches and calculate total matchable amount
    const matchResult = findComplementaryMatch(yesBuys, noBuys, PRICE_SCALE);
    
    if (matchResult) {
      console.log(`[OrderBook] 🎯 Found complementary match!`);
      console.log(`[OrderBook]   YES side: ${matchResult.yesOrders.length} order(s) totaling ${matchResult.totalYesAmount} raw units`);
      console.log(`[OrderBook]     Limit price: $${Number(matchResult.yesPrice) / 100_000_000}`);
      console.log(`[OrderBook]     Execution price: $${Number(matchResult.effectiveYesPrice) / 100_000_000}`);
      console.log(`[OrderBook]   NO side:  ${matchResult.noOrders.length} order(s) totaling ${matchResult.totalNoAmount} raw units`);
      console.log(`[OrderBook]     Limit price: $${Number(matchResult.noPrice) / 100_000_000}`);
      console.log(`[OrderBook]     Execution price: $${Number(matchResult.effectiveNoPrice) / 100_000_000}`);
      console.log(`[OrderBook]   Match amount: ${matchResult.matchAmount} raw units (${Number(matchResult.matchAmount) / 100000} shares)`);
      console.log(`[OrderBook]   Original sum: $${Number(matchResult.yesPrice + matchResult.noPrice) / 100_000_000}`);
      console.log(`[OrderBook]   Execution sum: $${Number(matchResult.effectiveYesPrice + matchResult.effectiveNoPrice) / 100_000_000} ✓`);
      
      if (matchResult.priceImprovement) {
        const improvementUsd = Number(matchResult.priceImprovement.amount) / 100_000_000;
        console.log(`[OrderBook] 💰 Price improvement: ${matchResult.priceImprovement.side.toUpperCase()} side saves $${improvementUsd.toFixed(4)} per share!`);
      }
      
      console.log(`[OrderBook] Triggering activation...`);
      
      // Create aggregated orders for activation (with the match amount and EFFECTIVE prices)
      const aggregatedYesOrder: BookOrder = {
        ...matchResult.yesOrders[0],
        id: `agg_yes_${Date.now()}`,
        amount: matchResult.matchAmount,
        price: matchResult.effectiveYesPrice, // Use effective price for collateral calculation
      };
      const aggregatedNoOrder: BookOrder = {
        ...matchResult.noOrders[0],
        id: `agg_no_${Date.now()}`,
        amount: matchResult.matchAmount,
        price: matchResult.effectiveNoPrice, // Use effective price for collateral calculation
      };
      
      // Trigger activation via coordinator
      const activationResult = await triggerMarketActivation(
        body.marketId,
        aggregatedYesOrder,
        aggregatedNoOrder,
      );
      
      if (activationResult.success) {
        // Process fills and create residual orders
        const { residualOrders, filledOrders } = processPartialFills(
          matchResult.yesOrders,
          matchResult.noOrders,
          matchResult.matchAmount,
        );
        
        // Remove fully filled orders from pending (in-memory)
        const filledIds = new Set(filledOrders.map(o => o.id));
        pending.yesOrders = pending.yesOrders.filter(o => !filledIds.has(o.id));
        pending.noOrders = pending.noOrders.filter(o => !filledIds.has(o.id));
        
        // Update partially filled orders - only update filledAmount, keep original amount
        // Migration logic uses (amount - filledAmount) to get remaining
        for (const residual of residualOrders) {
          if (residual.tokenType === OrderTokenType.YES) {
            const idx = pending.yesOrders.findIndex(o => o.id === residual.originalId);
            if (idx >= 0) {
              pending.yesOrders[idx].filledAmount = (pending.yesOrders[idx].filledAmount || 0n) + residual.filledAmount;
            }
          } else {
            const idx = pending.noOrders.findIndex(o => o.id === residual.originalId);
            if (idx >= 0) {
              pending.noOrders[idx].filledAmount = (pending.noOrders[idx].filledAmount || 0n) + residual.filledAmount;
            }
          }
        }
        
        pendingMarketOrders.set(body.marketId, pending);
        
        // Update MongoDB for filled orders
        for (const order of filledOrders) {
          await db.updateOrderStatus(order.id, 'filled', order.amount.toString());
        }
        
        // Update MongoDB for partial fills
        for (const residual of residualOrders) {
          await db.updateOrderStatus(
            residual.originalId!,
            'partial',
            residual.filledAmount.toString(),
          );
        }
        
        // Migrate remaining pending orders to the active market's orderbook
        if (activationResult.market) {
          await migrateRemainingOrdersToActiveMarket(
            body.marketId,
            pending,
            activationResult.market,
          );
        }
        
        return c.json({
          orderId,
          status: 'activation_triggered',
          message: 'Market activated! First trade completed.',
          activation: activationResult,
          matchDetails: {
            matchedShares: Number(matchResult.matchAmount) / 100000,
            filledOrders: filledOrders.length,
            residualOrders: residualOrders.length,
          },
        });
      } else {
        return c.json({
          orderId,
          status: OrderStatus.Open,
          message: 'Order stored. Activation failed - will retry.',
          activationError: activationResult.error,
        });
      }
    }
  }
  
  return c.json({
    orderId,
    status: OrderStatus.Open,
    message: 'Order stored for pending market. Waiting for complementary order to activate.',
    pendingOrders: {
      yes: pending.yesOrders.length,
      no: pending.noOrders.length,
    },
  });
}

/**
 * Trigger market activation via coordinator
 */
async function triggerMarketActivation(
  marketId: string,
  yesOrder: BookOrder,
  noOrder: BookOrder,
): Promise<{ 
  success: boolean; 
  error?: string; 
  txid?: string;
  market?: { yesCategory: string; noCategory: string; contractAddress: string };
}> {
  try {
    console.log(`[OrderBook] Calling coordinator to activate market ${marketId}`);
    
    // Calculate MUSD amounts for collateral:
    // - amount is in TOKEN_SCALE units (100,000 = 1 token)
    // - price is in PRICE_SCALE units (100,000,000 = $1.00)
    // - musdAmount is in raw MUSD units (1,000,000 = 1 MUSD = $1.00)
    // 
    // Formula: musdAmount = tokens × price_usd × MUSD_per_dollar
    //        = (amount/TOKEN_SCALE) × (price/PRICE_SCALE) × MUSD_SCALE
    //        = amount × price × MUSD_SCALE / (TOKEN_SCALE × PRICE_SCALE)
    //        = amount × price / 10,000,000,000
    const TOKEN_SCALE = 100000n;
    const PRICE_SCALE = 100000000n;
    const MUSD_SCALE = 1000000n; // 6 decimals: 1,000,000 = 1 MUSD
    const DIVISOR = (TOKEN_SCALE * PRICE_SCALE) / MUSD_SCALE; // 10,000,000,000
    
    const yesMusdAmount = (yesOrder.amount * yesOrder.price) / DIVISOR;
    const noMusdAmount = (noOrder.amount * noOrder.price) / DIVISOR;
    
    const yesTokens = yesOrder.amount / TOKEN_SCALE;
    const noTokens = noOrder.amount / TOKEN_SCALE;
    const yesPriceUsd = Number(yesOrder.price) / Number(PRICE_SCALE);
    const noPriceUsd = Number(noOrder.price) / Number(PRICE_SCALE);
    const yesUsdTotal = Number(yesTokens) * yesPriceUsd;
    const noUsdTotal = Number(noTokens) * noPriceUsd;
    
    console.log(`[OrderBook] YES order: ${yesTokens} tokens @ $${yesPriceUsd.toFixed(2)} = $${yesUsdTotal.toFixed(2)} USD = ${yesMusdAmount} raw MUSD (${Number(yesMusdAmount) / 1000000} MUSD)`);
    console.log(`[OrderBook] NO order: ${noTokens} tokens @ $${noPriceUsd.toFixed(2)} = $${noUsdTotal.toFixed(2)} USD = ${noMusdAmount} raw MUSD (${Number(noMusdAmount) / 1000000} MUSD)`);
    console.log(`[OrderBook] Total collateral: ${Number(yesMusdAmount + noMusdAmount) / 1000000} MUSD for ${yesTokens} tokens (1 MUSD per token)`);
    
    const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        yesOrder: {
          walletAddress: yesOrder.maker,
          tokenAddress: yesOrder.maker, // For demo, same address
          amount: yesOrder.amount.toString(),
          musdAmount: yesMusdAmount.toString(), // MUSD collateral in raw units
        },
        noOrder: {
          walletAddress: noOrder.maker,
          tokenAddress: noOrder.maker,
          amount: noOrder.amount.toString(),
          musdAmount: noMusdAmount.toString(), // MUSD collateral in raw units
        },
      }),
    });
    
    if (!response.ok) {
      const error = await response.text();
      console.error(`[OrderBook] Activation failed: ${error}`);
      return { success: false, error };
    }
    
    const result = await response.json();
    console.log(`[OrderBook] ✅ Market activated! TX: ${result.transactions?.genesis}`);
    
    // Update market status and register with order book
    marketStatus.set(marketId, 'active');
    
    if (result.market) {
      orderBookManager.registerMarket(
        marketId,
        result.market.contractAddress,
        result.market.yesCategory,
        result.market.noCategory,
      );
      
      // Update database: activate market and record initial trades
      await db.activateMarket(
        marketId,
        result.market.yesCategory,
        result.market.noCategory,
        result.market.contractAddress,
        yesPriceUsd,  // Last YES price
        noPriceUsd,   // Last NO price
      );
      
      // Record the initial trades - makers are buyers receiving tokens
      await db.recordTrade(
        marketId,
        'yes',
        yesPriceUsd,
        Number(yesTokens),
        yesOrder.maker,  // recipient = YES buyer
        yesOrder.maker,
        undefined,  // No taker for activation trade
        result.transactions?.genesis,
      );
      await db.recordTrade(
        marketId,
        'no',
        noPriceUsd,
        Number(noTokens),
        noOrder.maker,   // recipient = NO buyer
        noOrder.maker,
        undefined,
        result.transactions?.genesis,
      );
    }
    
    return { 
      success: true, 
      txid: result.transactions?.genesis,
      market: result.market ? {
        yesCategory: result.market.yesCategory,
        noCategory: result.market.noCategory,
        contractAddress: result.market.contractAddress,
      } : undefined,
    };
  } catch (err: any) {
    console.error(`[OrderBook] Activation error: ${err.message}`);
    return { success: false, error: err.message };
  }
}

/**
 * GET /orders/history - Get historical orders for a maker from MongoDB
 *
 * NOTE: This route MUST come before /orders/:id to avoid `:id` matching "history"
 *
 * Query params:
 * - maker: (required) The maker address
 * - marketId: (optional) Filter by market
 * - status: (optional) Filter by status: 'filled', 'partial', 'cancelled', or 'all' (default: 'all')
 * - limit: (optional) Max results (default: 50)
 */
app.get('/orders/history', async (c) => {
  const maker = c.req.query('maker');
  const marketId = c.req.query('marketId');
  const statusFilter = c.req.query('status') as 'filled' | 'partial' | 'cancelled' | 'all' | undefined;
  const limit = parseInt(c.req.query('limit') ?? '50');

  if (!maker) {
    return c.json({
      code: 'MISSING_PARAM',
      message: 'Missing required query param: maker',
    }, 400);
  }

  try {
    // Get all historical orders from database
    // If status is not specified or 'all', get filled, partial, and cancelled
    let orders: db.Order[] = [];

    if (statusFilter && statusFilter !== 'all') {
      orders = await db.getOrdersByMaker(maker, statusFilter);
    } else {
      // Get all non-open orders (historical)
      const filled = await db.getOrdersByMaker(maker, 'filled');
      const partial = await db.getOrdersByMaker(maker, 'partial');
      const cancelled = await db.getOrdersByMaker(maker, 'cancelled');
      orders = [...filled, ...partial, ...cancelled];
    }

    // Filter by market if specified
    if (marketId) {
      orders = orders.filter(o => o.market_id === marketId);
    }

    // Sort by created_at descending and limit
    orders.sort((a, b) => b.created_at - a.created_at);
    orders = orders.slice(0, limit);

    return c.json({
      orders: orders.map(o => ({
        id: o.id,
        marketId: o.market_id,
        maker: o.maker,
        side: o.side,
        tokenType: o.token_type,
        amount: o.amount,
        price: o.price,
        filledAmount: o.filled_amount,
        remainingAmount: (BigInt(o.amount) - BigInt(o.filled_amount)).toString(),
        status: o.status,
        createdAt: new Date(o.created_at).toISOString(),
        lockTxid: o.lock_txid,
        lockVout: o.lock_vout,
        covenantAddress: o.covenant_address,
        covenantType: o.covenant_type,
      })),
    });
  } catch (error: any) {
    console.error('[OrderBook] Failed to fetch order history:', error);
    return c.json({
      code: 'DB_ERROR',
      message: 'Failed to fetch order history',
    }, 500);
  }
});

/**
 * GET /orders/:id - Get order status
 */
app.get('/orders/:id', (c) => {
  const orderId = c.req.param('id');
  
  // Check pending orders first
  if (orderId.startsWith('pending_')) {
    for (const [marketId, pending] of pendingMarketOrders) {
      const order = [...pending.yesOrders, ...pending.noOrders].find(o => o.id === orderId);
      if (order) {
        return c.json({
          id: order.id,
          marketId: order.marketId,
          maker: order.maker,
          side: order.side,
          tokenType: order.tokenType,
          amount: bigIntToString(order.amount),
          price: bigIntToString(order.price),
          status: 'pending_activation',
          message: 'Order waiting for market activation',
        });
      }
    }
  }
  
  // Search active markets
  for (const marketId of orderBookManager.listMarkets()) {
    const market = orderBookManager.getMarket(marketId);
    if (!market) continue;
    
    const order = market.getOrder(orderId);
    if (order) {
      return c.json({
        id: order.id,
        marketId: order.marketId,
        maker: order.maker,
        side: order.side,
        tokenType: order.tokenType,
        amount: bigIntToString(order.amount),
        price: bigIntToString(order.price),
        filledAmount: bigIntToString(order.filledAmount ?? 0n),
        remainingAmount: bigIntToString(order.amount - (order.filledAmount ?? 0n)),
        status: order.status,
        createdAt: order.createdAt?.toISOString(),
      });
    }
  }
  
  return c.json({
    code: 'ORDER_NOT_FOUND',
    message: `Order not found: ${orderId}`,
  }, 404);
});

/**
 * DELETE /orders/:id - Cancel order
 */
app.delete('/orders/:id', async (c) => {
  const orderId = c.req.param('id');
  
  // Check pending orders first
  if (orderId.startsWith('pending_')) {
    for (const [marketId, pending] of pendingMarketOrders) {
      const yesIndex = pending.yesOrders.findIndex(o => o.id === orderId);
      if (yesIndex >= 0) {
        pending.yesOrders.splice(yesIndex, 1);
        // Update MongoDB
        await db.updateOrderStatus(orderId, 'cancelled');
        return c.json({ success: true, orderId, status: OrderStatus.Cancelled });
      }
      
      const noIndex = pending.noOrders.findIndex(o => o.id === orderId);
      if (noIndex >= 0) {
        pending.noOrders.splice(noIndex, 1);
        // Update MongoDB
        await db.updateOrderStatus(orderId, 'cancelled');
        return c.json({ success: true, orderId, status: OrderStatus.Cancelled });
      }
    }
  }
  
  // Search active markets
  for (const marketId of orderBookManager.listMarkets()) {
    const order = orderBookManager.cancelOrder(marketId, orderId);
    if (order) {
      broadcastOrderBookUpdate(marketId, order.tokenType);
      // Update MongoDB
      await db.updateOrderStatus(orderId, 'cancelled');
      
      return c.json({
        success: true,
        orderId,
        status: OrderStatus.Cancelled,
      });
    }
  }
  
  return c.json({
    code: 'ORDER_NOT_FOUND',
    message: `Order not found: ${orderId}`,
  }, 404);
});

/**
 * GET /orders - Get orders for a maker
 */
app.get('/orders', (c) => {
  const maker = c.req.query('maker');
  const marketId = c.req.query('marketId');
  
  if (!maker) {
    return c.json({
      code: 'MISSING_PARAM',
      message: 'Missing required query param: maker',
    }, 400);
  }
  
  const orders: BookOrder[] = [];
  
  // Include pending orders
  for (const [mId, pending] of pendingMarketOrders) {
    if (marketId && mId !== marketId) continue;
    
    for (const order of [...pending.yesOrders, ...pending.noOrders]) {
      if (order.maker === maker) {
        orders.push(order);
      }
    }
  }
  
  // Include active market orders
  const marketIds = marketId ? [marketId] : orderBookManager.listMarkets();
  
  for (const id of marketIds) {
    const market = orderBookManager.getMarket(id);
    if (!market) continue;
    
    orders.push(...market.getOrdersByMaker(maker));
  }
  
  return c.json({
    orders: orders.map(o => ({
      id: o.id,
      marketId: o.marketId,
      maker: o.maker,
      side: o.side,
      tokenType: o.tokenType,
      amount: bigIntToString(o.amount),
      price: bigIntToString(o.price),
      filledAmount: bigIntToString(o.filledAmount ?? 0n),
      remainingAmount: bigIntToString(o.amount - (o.filledAmount ?? 0n)),
      status: o.status,
      createdAt: o.createdAt?.toISOString(),
    })),
  });
});

// =============================================================================
// Trade Routes
// =============================================================================

/**
 * GET /trades - Get recent trades
 */
app.get('/trades', (c) => {
  const marketId = c.req.query('marketId');
  const limit = parseInt(c.req.query('limit') ?? '50');
  
  let trades: Trade[] = [];
  
  if (marketId) {
    const market = orderBookManager.getMarket(marketId);
    if (market) {
      trades = market.getRecentTrades(limit);
    }
  } else {
    for (const id of orderBookManager.listMarkets()) {
      const market = orderBookManager.getMarket(id);
      if (market) {
        trades.push(...market.getRecentTrades(limit));
      }
    }
    trades.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    trades = trades.slice(0, limit);
  }
  
  return c.json({
    trades: trades.map(t => ({
      id: t.id,
      marketId: t.marketId,
      tokenType: t.tokenType,
      price: bigIntToString(t.price),
      amount: bigIntToString(t.amount),
      bchAmount: bigIntToString(t.bchAmount),
      txid: t.txid,
      timestamp: t.timestamp.toISOString(),
    })),
  });
});

/**
 * GET /matches/:id - Get pending match details
 */
app.get('/matches/:id', (c) => {
  const matchId = c.req.param('id');
  const match = pendingMatches.get(matchId);
  
  if (!match) {
    return c.json({
      code: 'MATCH_NOT_FOUND',
      message: `Match not found: ${matchId}`,
    }, 404);
  }
  
  return c.json({
    id: match.id,
    makerOrderId: match.makerOrder.id,
    takerOrderId: match.takerOrder.id,
    fillAmount: bigIntToString(match.fillAmount),
    bchAmount: bigIntToString(match.bchAmount),
    createdAt: match.createdAt.toISOString(),
    expiresAt: match.expiresAt.toISOString(),
  });
});

/**
 * POST /matches/:id/settle - Confirm trade settlement
 */
app.post('/matches/:id/settle', async (c) => {
  const matchId = c.req.param('id');
  const body = await c.req.json<{ txid: string }>();
  
  const match = pendingMatches.get(matchId);
  if (!match) {
    return c.json({
      code: 'MATCH_NOT_FOUND',
      message: `Match not found: ${matchId}`,
    }, 404);
  }
  
  const market = orderBookManager.getMarket(match.makerOrder.marketId);
  if (market) {
    const trade = market.recordTrade(match, body.txid);
    pendingMatches.delete(matchId);
    broadcastTradeExecuted(trade);
    
    return c.json({
      success: true,
      trade: {
        id: trade.id,
        txid: trade.txid,
        amount: bigIntToString(trade.amount),
        bchAmount: bigIntToString(trade.bchAmount),
      },
    });
  }
  
  return c.json({
    code: 'MARKET_NOT_FOUND',
    message: 'Market not found for match',
  }, 404);
});

// =============================================================================
// Secondary Trading - Covenant Fill Routes
// =============================================================================

/**
 * GET /markets/:id/fillable - Get fillable covenant-locked orders for a market
 * 
 * Returns orders that have covenant locks and can be filled by anyone.
 * These are trustless orders where funds are locked in smart contracts.
 */
app.get('/markets/:id/fillable', async (c) => {
  const marketId = c.req.param('id');
  const tokenType = c.req.query('tokenType')?.toUpperCase() as 'YES' | 'NO' | undefined;

  console.log(`[Fillable] Request for market: ${marketId}, tokenType: ${tokenType || 'all'}`);

  const status = marketStatus.get(marketId);
  console.log(`[Fillable] Market status in memory: ${status || 'not in map'}`);

  if (status === 'pending') {
    console.log(`[Fillable] Returning empty - market is pending`);
    return c.json({
      marketId,
      message: 'Market is pending activation - no fillable orders yet',
      orders: [],
    });
  }

  try {
    // Get covenant-locked orders from database
    console.log(`[Fillable] Querying database for locked orders...`);
    const orders = await db.getLockedOrders(marketId);
    console.log(`[Fillable] Found ${orders.length} locked orders in database`);
    
    // Filter by token type if specified
    const filteredOrders = tokenType 
      ? orders.filter(o => o.token_type === tokenType.toLowerCase())
      : orders;
    
    // Format for response
    const fillableOrders = filteredOrders.map(order => ({
      orderId: order.id,
      marketId: order.market_id,
      tokenType: order.token_type.toUpperCase(),
      side: order.side,
      amount: order.amount,
      filledAmount: order.filled_amount,
      remainingAmount: (BigInt(order.amount) - BigInt(order.filled_amount)).toString(),
      price: order.price,
      maker: order.maker,
      covenantAddress: order.covenant_address,
      covenantType: order.covenant_type,
      lockTxid: order.lock_txid,
      lockVout: order.lock_vout,
      createdAt: order.created_at,
    }));
    
    return c.json({
      marketId,
      fillableOrders,
      count: fillableOrders.length,
    });
  } catch (err: any) {
    return c.json({
      code: 'QUERY_FAILED',
      message: err.message,
    }, 500);
  }
});

/**
 * POST /orders/:id/fill - Record a covenant fill execution
 * 
 * Called after a taker has executed the fill transaction on-chain.
 * This updates the order status and records the trade.
 */
app.post('/orders/:id/fill', async (c) => {
  try {
    const orderId = c.req.param('id');
    const body = await c.req.json<{
      fillAmount: string;     // Amount filled (in token units)
      bchAmount: string;      // BCH exchanged (in sats)
      taker: string;          // Taker's address
      txid: string;           // On-chain transaction ID
    }>();
    
    // Validate required fields
    if (!body.fillAmount || !body.bchAmount || !body.taker || !body.txid) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Required fields: fillAmount, bchAmount, taker, txid',
      }, 400);
    }
    
    // Get order from database
    const order = await db.getOrder(orderId);
    if (!order) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: `Order not found: ${orderId}`,
      }, 404);
    }
    
    // Validate order has covenant lock
    if (!order.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Order does not have a covenant lock',
      }, 400);
    }
    
    // Calculate new filled amount
    const fillAmount = BigInt(body.fillAmount);
    const previousFilled = BigInt(order.filled_amount);
    const orderAmount = BigInt(order.amount);
    const newFilledAmount = previousFilled + fillAmount;
    
    // Determine new status
    const isFullyFilled = newFilledAmount >= orderAmount;
    const newStatus = isFullyFilled ? 'filled' : 'partial';
    
    // Update order in database
    await db.updateOrderStatus(orderId, newStatus, newFilledAmount.toString());
    
    // Record trade
    const price = Number(order.price) / 100000000; // Convert from raw to USD
    const amount = Number(fillAmount) / 100000;    // Convert from raw to tokens

    // Determine recipient: for buy orders, maker receives tokens; for sell orders, taker receives tokens
    const recipient = order.side === 'buy' ? order.maker : body.taker;

    await db.recordTrade(
      order.market_id,
      order.token_type,
      price,
      amount,
      recipient,
      order.maker,
      body.taker,
      body.txid,
    );
    
    // Update market price if active
    const market = await db.getMarket(order.market_id);
    if (market && market.status === 'active') {
      if (order.token_type === 'yes') {
        await db.updatePrices(order.market_id, price, market.last_no_price || 1 - price);
      } else {
        await db.updatePrices(order.market_id, market.last_yes_price || 1 - price, price);
      }
    }
    
    console.log(`[OrderBook] 🔄 Covenant fill recorded: ${orderId} - ${fillAmount} tokens @ ${price} (tx: ${body.txid})`);
    
    return c.json({
      success: true,
      orderId,
      fillAmount: body.fillAmount,
      bchAmount: body.bchAmount,
      txid: body.txid,
      newStatus,
      remainingAmount: (orderAmount - newFilledAmount).toString(),
      fullyFilled: isFullyFilled,
    });
  } catch (err: any) {
    console.error('Fill order error:', err);
    return c.json({
      code: 'FILL_FAILED',
      message: err.message,
    }, 500);
  }
});

/**
 * GET /markets/:id/matches - Get matching covenant orders that can be settled
 * 
 * Returns pairs of buy/sell covenant orders that can be atomically settled.
 * For secondary trading: buy orders offer BCH for tokens, sell orders offer tokens for BCH.
 */
app.get('/markets/:id/matches', async (c) => {
  const marketId = c.req.param('id');
  const tokenType = c.req.query('tokenType')?.toUpperCase() as 'YES' | 'NO' | undefined;
  
  try {
    // Get all locked orders for this market
    const orders = await db.getLockedOrders(marketId);
    
    // Filter by token type if specified
    const filteredOrders = tokenType 
      ? orders.filter(o => o.token_type === tokenType.toLowerCase())
      : orders;
    
    // Separate buy and sell orders
    const buyOrders = filteredOrders.filter(o => o.side === 'buy');
    const sellOrders = filteredOrders.filter(o => o.side === 'sell');
    
    // Find matching pairs (where buy price >= sell price)
    const matches: Array<{
      buyOrder: typeof buyOrders[0];
      sellOrder: typeof sellOrders[0];
      matchAmount: string;
      bchAmount: string;
    }> = [];
    
    for (const buyOrder of buyOrders) {
      for (const sellOrder of sellOrders) {
        // Check if they're for the same token type
        if (buyOrder.token_type !== sellOrder.token_type) continue;
        
        const buyPrice = BigInt(buyOrder.price);
        const sellPrice = BigInt(sellOrder.price);
        
        // Buy must be >= sell for a match
        if (buyPrice < sellPrice) continue;
        
        // Calculate remaining amounts
        const buyRemaining = BigInt(buyOrder.amount) - BigInt(buyOrder.filled_amount);
        const sellRemaining = BigInt(sellOrder.amount) - BigInt(sellOrder.filled_amount);
        
        if (buyRemaining <= 0n || sellRemaining <= 0n) continue;
        
        // Match amount is the minimum of both sides
        const matchAmount = buyRemaining < sellRemaining ? buyRemaining : sellRemaining;
        
        // BCH amount uses the sell price (maker's price)
        const bchAmount = matchAmount * sellPrice;
        
        matches.push({
          buyOrder,
          sellOrder,
          matchAmount: matchAmount.toString(),
          bchAmount: bchAmount.toString(),
        });
      }
    }
    
    return c.json({
      marketId,
      tokenType: tokenType || 'ALL',
      matches: matches.map(m => ({
        buyOrderId: m.buyOrder.id,
        sellOrderId: m.sellOrder.id,
        tokenType: m.buyOrder.token_type.toUpperCase(),
        matchAmount: m.matchAmount,
        bchAmount: m.bchAmount,
        buyPrice: m.buyOrder.price,
        sellPrice: m.sellOrder.price,
        buyCovenantAddress: m.buyOrder.covenant_address,
        sellCovenantAddress: m.sellOrder.covenant_address,
        buyLockTxid: m.buyOrder.lock_txid,
        buyLockVout: m.buyOrder.lock_vout,
        sellLockTxid: m.sellOrder.lock_txid,
        sellLockVout: m.sellOrder.lock_vout,
      })),
      count: matches.length,
    });
  } catch (err: any) {
    return c.json({
      code: 'QUERY_FAILED',
      message: err.message,
    }, 500);
  }
});

/**
 * POST /markets/:id/settle - Settle a matched pair of covenant orders
 * 
 * This is called by a settler (could be anyone) to atomically execute
 * a matched buy/sell pair on-chain.
 */
app.post('/markets/:id/settle', async (c) => {
  const marketId = c.req.param('id');
  
  try {
    const body = await c.req.json<{
      buyOrderId: string;
      sellOrderId: string;
      fillAmount: string;
    }>();
    
    if (!body.buyOrderId || !body.sellOrderId || !body.fillAmount) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Required: buyOrderId, sellOrderId, fillAmount',
      }, 400);
    }
    
    // Get both orders
    const [buyOrder, sellOrder] = await Promise.all([
      db.getOrder(body.buyOrderId),
      db.getOrder(body.sellOrderId),
    ]);
    
    if (!buyOrder || !sellOrder) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: 'One or both orders not found',
      }, 404);
    }
    
    // Validate both have covenant locks
    if (!buyOrder.lock_txid || !sellOrder.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Both orders must have covenant locks',
      }, 400);
    }
    
    // Validate UTXOs still exist on-chain
    const [buyUtxo, sellUtxo] = await Promise.all([
      validateCovenantUtxo(buyOrder.covenant_address!, buyOrder.lock_txid, buyOrder.lock_vout!),
      validateCovenantUtxo(sellOrder.covenant_address!, sellOrder.lock_txid, sellOrder.lock_vout!),
    ]);
    
    if (!buyUtxo || !sellUtxo) {
      return c.json({
        code: 'UTXO_NOT_FOUND',
        message: 'One or both covenant UTXOs not found on-chain (may already be spent)',
      }, 400);
    }
    
    // This is where the actual settlement transaction would be built
    // For now, we return the settlement info that a client/settler would need
    const fillAmount = BigInt(body.fillAmount);
    const price = BigInt(sellOrder.price); // Use sell price
    const bchAmount = fillAmount * price;
    
    return c.json({
      success: true,
      message: 'Settlement info ready - client should execute on-chain',
      settlement: {
        marketId,
        fillAmount: fillAmount.toString(),
        bchAmount: bchAmount.toString(),
        price: sellOrder.price,
        buyOrder: {
          id: buyOrder.id,
          maker: buyOrder.maker,
          covenantAddress: buyOrder.covenant_address,
          lockTxid: buyOrder.lock_txid,
          lockVout: buyOrder.lock_vout,
          availableBch: buyUtxo.satoshis.toString(),
        },
        sellOrder: {
          id: sellOrder.id,
          maker: sellOrder.maker,
          covenantAddress: sellOrder.covenant_address,
          lockTxid: sellOrder.lock_txid,
          lockVout: sellOrder.lock_vout,
          availableTokens: sellUtxo.token?.amount.toString() || '0',
          tokenCategory: sellUtxo.token?.category,
        },
      },
    });
  } catch (err: any) {
    console.error('Settlement error:', err);
    return c.json({
      code: 'SETTLEMENT_FAILED',
      message: err.message,
    }, 500);
  }
});

/**
 * POST /orders/:id/cancel-covenant - Record a covenant cancellation
 * 
 * Called after a maker has cancelled their covenant order on-chain.
 */
app.post('/orders/:id/cancel-covenant', async (c) => {
  try {
    const orderId = c.req.param('id');
    const body = await c.req.json<{
      txid: string;   // Cancellation transaction ID
    }>();
    
    // Get order from database
    const order = await db.getOrder(orderId);
    if (!order) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: `Order not found: ${orderId}`,
      }, 404);
    }
    
    // Validate order has covenant lock
    if (!order.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Order does not have a covenant lock',
      }, 400);
    }
    
    // Update order status
    await db.updateOrderStatus(orderId, 'cancelled');
    
    // Also remove from in-memory order book if active market
    const marketStatus_ = marketStatus.get(order.market_id);
    if (marketStatus_ === 'active') {
      const tokenType = order.token_type === 'yes' ? OrderTokenType.YES : OrderTokenType.NO;
      orderBookManager.cancelOrder(order.market_id, orderId);
      broadcastOrderBookUpdate(order.market_id, tokenType);
    }
    
    console.log(`[OrderBook] ❌ Covenant order cancelled: ${orderId} (tx: ${body.txid})`);
    
    return c.json({
      success: true,
      orderId,
      txid: body.txid,
    });
  } catch (err: any) {
    console.error('Cancel covenant error:', err);
    return c.json({
      code: 'CANCEL_FAILED',
      message: err.message,
    }, 500);
  }
});

// =============================================================================
// Health Check
// =============================================================================

app.get('/health', (c) => {
  const pendingCount = Array.from(marketStatus.values()).filter(s => s === 'pending').length;
  const activeCount = orderBookManager.listMarkets().length;
  
  return c.json({
    status: 'ok',
    architecture: 'instant-premint',
    markets: {
      pending: pendingCount, // Legacy - should be 0 for new markets
      active: activeCount,
      total: pendingCount + activeCount,
    },
    pendingMatches: pendingMatches.size,
    timestamp: new Date().toISOString(),
  });
});

// =============================================================================
// Helper Functions
// =============================================================================

async function validateOrderSignature(order: Order): Promise<boolean> {
  return !!order.signature && order.signature.length > 0;
}

// =============================================================================
// Complementary Order Matching (Partial Fills + Multi-Order Aggregation)
// =============================================================================

interface ComplementaryMatchResult {
  yesOrders: BookOrder[];
  noOrders: BookOrder[];
  yesPrice: bigint;           // Original YES limit price
  noPrice: bigint;            // Original NO limit price
  effectiveYesPrice: bigint;  // Execution price for YES (after price improvement)
  effectiveNoPrice: bigint;   // Execution price for NO (after price improvement)
  totalYesAmount: bigint;
  totalNoAmount: bigint;
  matchAmount: bigint;        // The actual amount that can be matched (min of both sides)
  priceImprovement: {
    side: 'yes' | 'no';       // Which side gets price improvement
    amount: bigint;           // How much improvement per token
  } | null;
}

interface ResidualOrder {
  originalId: string;
  tokenType: OrderTokenType;
  remainingAmount: bigint;
  filledAmount: bigint;
}

/**
 * Find complementary YES and NO buy orders where prices sum to >= $1.00
 * Supports partial fills (different amounts) and multi-order aggregation
 * 
 * Price Improvement Logic (FIFO):
 * - When prices sum to MORE than $1.00, there's surplus value
 * - The side that placed their order FIRST gets their exact limit price
 * - The side that placed later gets price improvement (pays less)
 * 
 * Example: YES @ $0.65 (first) + NO @ $0.40 (second) = $1.05
 * → YES executes at $0.65 (their limit)
 * → NO executes at $0.35 (gets $0.05 improvement!)
 * 
 * Returns the best match (highest total liquidity) if multiple price pairs exist
 */
function findComplementaryMatch(
  yesBuys: BookOrder[],
  noBuys: BookOrder[],
  priceScale: bigint,
): ComplementaryMatchResult | null {
  // Group orders by price, tracking earliest order time per price level
  const yesByPrice = new Map<bigint, { orders: BookOrder[]; earliestTime: number }>();
  const noByPrice = new Map<bigint, { orders: BookOrder[]; earliestTime: number }>();
  
  for (const order of yesBuys) {
    const existing = yesByPrice.get(order.price);
    const orderTime = order.createdAt?.getTime() || Date.now();
    if (existing) {
      existing.orders.push(order);
      existing.earliestTime = Math.min(existing.earliestTime, orderTime);
    } else {
      yesByPrice.set(order.price, { orders: [order], earliestTime: orderTime });
    }
  }
  
  for (const order of noBuys) {
    const existing = noByPrice.get(order.price);
    const orderTime = order.createdAt?.getTime() || Date.now();
    if (existing) {
      existing.orders.push(order);
      existing.earliestTime = Math.min(existing.earliestTime, orderTime);
    } else {
      noByPrice.set(order.price, { orders: [order], earliestTime: orderTime });
    }
  }
  
  let bestMatch: ComplementaryMatchResult | null = null;
  let bestMatchAmount = 0n;
  
  // Find price pairs where sum >= $1.00 (allowing price improvement)
  for (const [yesPrice, yesData] of yesByPrice) {
    // Skip invalid YES prices
    if (yesPrice <= 0n || yesPrice >= priceScale) {
      continue;
    }
    
    // Find all NO prices that can match (where yesPrice + noPrice >= priceScale)
    for (const [noPrice, noData] of noByPrice) {
      // Skip invalid NO prices
      if (noPrice <= 0n || noPrice >= priceScale) {
        continue;
      }
      
      const priceSum = yesPrice + noPrice;
      
      // Must sum to at least $1.00 to be a valid match
      if (priceSum < priceScale) {
        continue;
      }
      
      // Calculate total amounts at these price levels
      const totalYesAmount = yesData.orders.reduce(
        (sum, o) => sum + (o.amount - (o.filledAmount || 0n)), 0n
      );
      const totalNoAmount = noData.orders.reduce(
        (sum, o) => sum + (o.amount - (o.filledAmount || 0n)), 0n
      );
      
      // Match amount is the minimum of both sides
      const matchAmount = totalYesAmount < totalNoAmount ? totalYesAmount : totalNoAmount;
      
      if (matchAmount <= 0n) {
        continue;
      }
      
      // Calculate price improvement using FIFO
      const surplus = priceSum - priceScale;
      let effectiveYesPrice: bigint;
      let effectiveNoPrice: bigint;
      let priceImprovement: { side: 'yes' | 'no'; amount: bigint } | null = null;
      
      if (surplus > 0n) {
        // There's surplus - give improvement to the LATER side (FIFO)
        if (yesData.earliestTime <= noData.earliestTime) {
          // YES was first, NO gets improvement
          effectiveYesPrice = yesPrice;
          effectiveNoPrice = priceScale - yesPrice; // Adjusted down
          priceImprovement = { side: 'no', amount: surplus };
        } else {
          // NO was first, YES gets improvement
          effectiveNoPrice = noPrice;
          effectiveYesPrice = priceScale - noPrice; // Adjusted down
          priceImprovement = { side: 'yes', amount: surplus };
        }
      } else {
        // Exact match - no improvement
        effectiveYesPrice = yesPrice;
        effectiveNoPrice = noPrice;
      }
      
      // Prefer matches with higher liquidity
      if (matchAmount > bestMatchAmount) {
        bestMatch = {
          yesOrders: yesData.orders,
          noOrders: noData.orders,
          yesPrice,
          noPrice,
          effectiveYesPrice,
          effectiveNoPrice,
          totalYesAmount,
          totalNoAmount,
          matchAmount,
          priceImprovement,
        };
        bestMatchAmount = matchAmount;
      }
    }
  }
  
  return bestMatch;
}

/**
 * Process partial fills: determine which orders are fully filled and which have residuals
 */
function processPartialFills(
  yesOrders: BookOrder[],
  noOrders: BookOrder[],
  matchAmount: bigint,
): { residualOrders: ResidualOrder[]; filledOrders: BookOrder[] } {
  const residualOrders: ResidualOrder[] = [];
  const filledOrders: BookOrder[] = [];
  
  // Process YES orders (FIFO - oldest first)
  let remainingYes = matchAmount;
  const sortedYes = [...yesOrders].sort((a, b) => 
    (a.createdAt?.getTime() || 0) - (b.createdAt?.getTime() || 0)
  );
  
  for (const order of sortedYes) {
    const available = order.amount - (order.filledAmount || 0n);
    
    if (remainingYes >= available) {
      // Fully fill this order
      filledOrders.push(order);
      remainingYes -= available;
    } else if (remainingYes > 0n) {
      // Partially fill this order
      residualOrders.push({
        originalId: order.id,
        tokenType: OrderTokenType.YES,
        remainingAmount: available - remainingYes,
        filledAmount: remainingYes,
      });
      remainingYes = 0n;
    }
    
    if (remainingYes === 0n) break;
  }
  
  // Process NO orders (FIFO - oldest first)
  let remainingNo = matchAmount;
  const sortedNo = [...noOrders].sort((a, b) => 
    (a.createdAt?.getTime() || 0) - (b.createdAt?.getTime() || 0)
  );
  
  for (const order of sortedNo) {
    const available = order.amount - (order.filledAmount || 0n);
    
    if (remainingNo >= available) {
      // Fully fill this order
      filledOrders.push(order);
      remainingNo -= available;
    } else if (remainingNo > 0n) {
      // Partially fill this order
      residualOrders.push({
        originalId: order.id,
        tokenType: OrderTokenType.NO,
        remainingAmount: available - remainingNo,
        filledAmount: remainingNo,
      });
      remainingNo = 0n;
    }
    
    if (remainingNo === 0n) break;
  }
  
  return { residualOrders, filledOrders };
}

/**
 * Migrate remaining pending orders to the active market's orderbook
 * This is called after market activation to move unfilled/partially filled orders
 */
async function migrateRemainingOrdersToActiveMarket(
  marketId: string,
  pending: { yesOrders: BookOrder[]; noOrders: BookOrder[] },
  activatedMarket: { yesCategory: string; noCategory: string; contractAddress: string },
): Promise<void> {
  console.log(`[OrderBook] Migrating remaining orders to active market ${marketId}...`);
  
  // Get the market from orderbook manager
  const market = orderBookManager.getMarket(marketId);
  if (!market) {
    console.log(`[OrderBook] ⚠️ Market not found in orderbook manager, skipping migration`);
    return;
  }
  
  let migratedCount = 0;
  
  // Migrate YES orders
  for (const order of pending.yesOrders) {
    const remaining = order.amount - (order.filledAmount || 0n);
    if (remaining <= 0n) continue;
    
    const migratedOrder: BookOrder = {
      ...order,
      tokenCategory: activatedMarket.yesCategory,
      amount: remaining,
      filledAmount: 0n, // Reset for active market
    };
    
    try {
      orderBookManager.submitOrder(marketId, migratedOrder);
      migratedCount++;
      console.log(`[OrderBook]   Migrated YES order ${order.id}: ${remaining} tokens @ ${order.price}`);
    } catch (err: any) {
      console.error(`[OrderBook]   Failed to migrate YES order ${order.id}: ${err.message}`);
    }
  }
  
  // Migrate NO orders
  for (const order of pending.noOrders) {
    const remaining = order.amount - (order.filledAmount || 0n);
    if (remaining <= 0n) continue;
    
    const migratedOrder: BookOrder = {
      ...order,
      tokenCategory: activatedMarket.noCategory,
      amount: remaining,
      filledAmount: 0n, // Reset for active market
    };
    
    try {
      orderBookManager.submitOrder(marketId, migratedOrder);
      migratedCount++;
      console.log(`[OrderBook]   Migrated NO order ${order.id}: ${remaining} tokens @ ${order.price}`);
    } catch (err: any) {
      console.error(`[OrderBook]   Failed to migrate NO order ${order.id}: ${err.message}`);
    }
  }
  
  // Clear pending orders for this market
  pendingMarketOrders.delete(marketId);
  
  console.log(`[OrderBook] ✅ Migrated ${migratedCount} orders to active market`);
}

/**
 * Validate that a covenant UTXO exists on-chain
 * Returns the UTXO if found, null otherwise
 */
async function validateCovenantUtxo(
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
): Promise<{ satoshis: bigint; token?: { category: string; amount: bigint } } | null> {
  try {
    const utxos = await provider.getUtxos(covenantAddress);
    const utxo = utxos.find(u => u.txid === lockTxid && u.vout === lockVout);
    if (!utxo) {
      console.log(`[Covenant] UTXO not found: ${lockTxid}:${lockVout} at ${covenantAddress}`);
      return null;
    }
    return {
      satoshis: utxo.satoshis,
      token: utxo.token ? {
        category: utxo.token.category,
        amount: utxo.token.amount,
      } : undefined,
    };
  } catch (err: any) {
    console.error(`[Covenant] Error validating UTXO:`, err.message);
    return null;
  }
}

/**
 * Validate a MintingOrder covenant UTXO for pending market orders
 * 
 * Verifies:
 * 1. UTXO exists at the covenant address
 * 2. UTXO contains MUSD tokens (correct category)
 * 3. MUSD amount is sufficient for the order (amount * price)
 * 
 * @param covenantAddress - The MintingOrder covenant address
 * @param lockTxid - Transaction ID of the lock
 * @param lockVout - Output index of the lock
 * @param tokenAmount - Amount of outcome tokens being ordered
 * @param pricePerToken - Price per token in MUSD units
 * @returns Validation result with UTXO details or error
 */
async function validateMintingOrderCovenant(
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
  tokenAmount: bigint,
  pricePerToken: bigint,
): Promise<{ 
  valid: boolean; 
  error?: string;
  utxo?: { satoshis: bigint; musdAmount: bigint };
}> {
  try {
    const utxos = await provider.getUtxos(covenantAddress);
    const utxo = utxos.find(u => u.txid === lockTxid && u.vout === lockVout);
    
    if (!utxo) {
      return { 
        valid: false, 
        error: `MintingOrder UTXO not found at ${covenantAddress}. Ensure lock TX is confirmed (${lockTxid}:${lockVout})` 
      };
    }
    
    // Verify UTXO has MUSD tokens
    if (!utxo.token) {
      return { 
        valid: false, 
        error: 'MintingOrder covenant has no tokens. Expected MUSD.' 
      };
    }
    
    // Verify correct token category (MUSD)
    if (utxo.token.category !== MUSD_CATEGORY_TXID) {
      return { 
        valid: false, 
        error: `MintingOrder covenant has wrong token category. Expected MUSD (${MUSD_CATEGORY_TXID}), got ${utxo.token.category}` 
      };
    }
    
    // Calculate required MUSD: tokenAmount * pricePerToken
    // Note: pricePerToken is in MUSD base units per token base unit
    // For example: 100 tokens @ $0.60 = 100 * 600000 = 60,000,000 raw MUSD units
    const requiredMusd = tokenAmount * pricePerToken / 100_000_000n; // Convert from PRICE_SCALE to MUSD units
    
    if (utxo.token.amount < requiredMusd) {
      return { 
        valid: false, 
        error: `Insufficient MUSD locked. Order needs ${requiredMusd} raw units, covenant has ${utxo.token.amount}` 
      };
    }
    
    console.log(`[MintingOrder] ✅ Validated: ${utxo.token.amount} MUSD locked (required: ${requiredMusd})`);
    
    return {
      valid: true,
      utxo: {
        satoshis: utxo.satoshis,
        musdAmount: utxo.token.amount,
      },
    };
  } catch (err: any) {
    console.error(`[MintingOrder] Error validating UTXO:`, err.message);
    return { valid: false, error: `Validation error: ${err.message}` };
  }
}

/**
 * Check if order is a covenant-locked sell order
 */
function isCovenantSellOrder(order: BookOrder): boolean {
  return order.side === OrderSide.Sell && !!order.lockTxid && !!order.covenantAddress;
}

/**
 * Check if order is a covenant-locked buy order
 */
function isCovenantBuyOrder(order: BookOrder): boolean {
  return order.side === OrderSide.Buy && !!order.lockTxid && !!order.covenantAddress;
}

function broadcastOrderBookUpdate(marketId: MarketId, tokenType: OrderTokenType): void {
  const market = orderBookManager.getMarket(marketId);
  if (!market) return;
  
  const snapshot = market.getSnapshot(tokenType, 20);
  
  const message: WsOrderBookUpdate = {
    type: WsEventType.OrderBookUpdate,
    payload: {
      marketId,
      tokenType,
      bids: snapshot.bids,
      asks: snapshot.asks,
    },
  };
  
  broadcastToSubscribers(`orderbook:${marketId}`, message);
}

function broadcastTradeExecuted(trade: Trade): void {
  const message: WsTradeExecuted = {
    type: WsEventType.TradeExecuted,
    payload: trade,
  };
  
  broadcastToSubscribers(`trades:${trade.marketId}`, message);
}

function broadcastMatchPending(match: PendingMatch): void {
  const message: WsMatchPending = {
    type: WsEventType.MatchPending,
    payload: match,
  };
  
  broadcastToSubscribers(`orders:${match.makerOrder.maker}`, message);
  broadcastToSubscribers(`orders:${match.takerOrder.maker}`, message);
}

function broadcastToSubscribers(channel: string, message: any): void {
  for (const [clientId, client] of wsClients) {
    if (client.subscriptions.has(channel)) {
      try {
        client.ws.send(JSON.stringify(message));
      } catch (err) {
        console.error(`Failed to send to client ${clientId}:`, err);
      }
    }
  }
}

// =============================================================================
// Load Orders from Database
// =============================================================================

/**
 * Load pending orders from MongoDB on server startup
 */
async function loadPendingOrdersFromDb(): Promise<void> {
  try {
    console.log('[OrderBook] Loading pending orders from MongoDB...');
    
    const allOrders = await db.getAllPendingOrders();
    let totalOrders = 0;
    
    for (const [marketId, orders] of allOrders) {
      // Ensure market is registered
      if (!marketStatus.has(marketId)) {
        marketStatus.set(marketId, 'pending');
      }
      
      // Convert DB orders to BookOrders and add to in-memory map
      const pending = pendingMarketOrders.get(marketId) || { yesOrders: [], noOrders: [] };
      
      for (const order of orders.yesOrders) {
        const bookOrder: BookOrder = {
          id: order.id,
          marketId: order.market_id,
          maker: order.maker,
          makerPk: hexToBin(order.maker_pk),
          side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
          tokenCategory: '',
          tokenType: OrderTokenType.YES,
          amount: BigInt(order.amount),
          price: BigInt(order.price),
          nonce: BigInt(order.nonce),
          expiry: BigInt(order.expiry),
          signature: hexToBin(order.signature),
          status: OrderStatus.Open,
          filledAmount: BigInt(order.filled_amount),
          createdAt: new Date(order.created_at),
        };
        pending.yesOrders.push(bookOrder);
        totalOrders++;
      }
      
      for (const order of orders.noOrders) {
        const bookOrder: BookOrder = {
          id: order.id,
          marketId: order.market_id,
          maker: order.maker,
          makerPk: hexToBin(order.maker_pk),
          side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
          tokenCategory: '',
          tokenType: OrderTokenType.NO,
          amount: BigInt(order.amount),
          price: BigInt(order.price),
          nonce: BigInt(order.nonce),
          expiry: BigInt(order.expiry),
          signature: hexToBin(order.signature),
          status: OrderStatus.Open,
          filledAmount: BigInt(order.filled_amount),
          createdAt: new Date(order.created_at),
        };
        pending.noOrders.push(bookOrder);
        totalOrders++;
      }
      
      pendingMarketOrders.set(marketId, pending);
    }
    
    console.log(`[OrderBook] Loaded ${totalOrders} pending orders for ${allOrders.size} markets from MongoDB`);
  } catch (error) {
    console.error('[OrderBook] Failed to load pending orders from MongoDB:', error);
  }
}

// =============================================================================
// Load Active Markets from Database
// =============================================================================

/**
 * Load active markets from database on startup
 * This ensures markets are registered even if the coordinator hasn't re-registered them yet
 */
async function loadActiveMarketsFromDb(): Promise<void> {
  try {
    console.log('[OrderBook] Loading active markets from MongoDB...');

    const allMarkets = await db.getAllMarketsFromDb();
    let activeCount = 0;

    for (const market of allMarkets) {
      // Only register markets that have token categories (indicating they're active)
      if (market.yes_category && market.no_category && market.status === 'active') {
        // Register with order book manager
        orderBookManager.registerMarket(
          market.id,
          market.contract_address || '',
          market.yes_category,
          market.no_category,
        );

        // Set status as active
        marketStatus.set(market.id, 'active');
        activeCount++;

        console.log(`[OrderBook] Registered active market: ${market.id}`);
      }
    }

    console.log(`[OrderBook] Loaded ${activeCount} active markets from MongoDB`);
  } catch (error) {
    console.error('[OrderBook] Failed to load active markets from MongoDB:', error);
  }
}

// =============================================================================
// Load Covenant-Locked Orders into OrderBook
// =============================================================================

/**
 * Load covenant-locked orders from database into in-memory order book
 * This ensures the orderbook endpoint returns orders that were locked before restart
 */
async function loadLockedOrdersIntoOrderBook(): Promise<void> {
  try {
    console.log('[OrderBook] Loading covenant-locked orders into order book...');

    // Get all active markets
    const allMarkets = await db.getAllMarketsFromDb();
    console.log(`[OrderBook] Found ${allMarkets.length} total markets in DB`);

    let totalOrders = 0;
    let activeMarketCount = 0;

    for (const market of allMarkets) {
      if (market.status !== 'active' || !market.yes_category || !market.no_category) {
        continue;
      }
      activeMarketCount++;

      // Get locked orders for this market
      const lockedOrders = await db.getLockedOrders(market.id);
      if (lockedOrders.length > 0) {
        console.log(`[OrderBook] Market ${market.id}: found ${lockedOrders.length} locked orders`);
      }

      for (const order of lockedOrders) {
        try {
          // Convert DB order to the format expected by orderBookManager.submitOrder
          // Use type assertion since Order doesn't have covenant fields but submitOrder spreads them
          const bookOrder = {
            maker: order.maker,
            makerPk: hexToBin(order.maker_pk),
            side: order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell,
            tokenCategory: order.token_type === 'yes' ? market.yes_category : market.no_category,
            tokenType: order.token_type === 'yes' ? OrderTokenType.YES : OrderTokenType.NO,
            amount: BigInt(order.amount) - BigInt(order.filled_amount), // Remaining amount
            price: BigInt(order.price),
            nonce: BigInt(order.nonce),
            expiry: BigInt(order.expiry),
            signature: hexToBin(order.signature),
            // Include covenant info (spread into BookOrder by submitOrder)
            lockTxid: order.lock_txid || undefined,
            lockVout: order.lock_vout ?? undefined,
            covenantAddress: order.covenant_address || undefined,
            covenantPrice: order.price, // Store price for covenant operations
          } as Order;

          // Submit to order book manager (marketId is passed as first argument)
          orderBookManager.submitOrder(market.id, bookOrder);
          totalOrders++;

          console.log(`[OrderBook] Loaded order ${order.id}: ${order.side.toUpperCase()} ${order.token_type.toUpperCase()} @ ${order.price}`);
        } catch (err: any) {
          console.error(`[OrderBook] Failed to load order ${order.id}:`, err.message);
        }
      }
    }

    console.log(`[OrderBook] Loaded ${totalOrders} covenant-locked orders from ${activeMarketCount} active markets`);
  } catch (error) {
    console.error('[OrderBook] Failed to load locked orders:', error);
  }
}

// =============================================================================
// Export
// =============================================================================

export { app, orderBookManager, pendingMatches, marketStatus, pendingMarketOrders, loadPendingOrdersFromDb, loadActiveMarketsFromDb, loadLockedOrdersIntoOrderBook };

/**
 * Start the server
 */
export async function startServer(port: number = 3000): Promise<void> {
  console.log(`
╔═══════════════════════════════════════════════════════════════════╗
║  BCH Prediction Market - Order Book Server (Instant Pre-Mint)     ║
╚═══════════════════════════════════════════════════════════════════╝

Starting server on port ${port}...
  `);
  
  // Load active markets from MongoDB first
  await loadActiveMarketsFromDb();

  // Load pending orders from MongoDB (for pre-activation orders)
  await loadPendingOrdersFromDb();

  // Load covenant-locked orders into the in-memory order book
  await loadLockedOrdersIntoOrderBook();
  
  orderBookManager.setEventHandlers({
    onOrderAdded: (order) => {
      console.log(`📝 Order added: ${order.id} - ${order.side === OrderSide.Buy ? 'BUY' : 'SELL'} ${order.amount} ${order.tokenType} @ ${order.price}`);
    },
    onOrderCancelled: (order) => {
      console.log(`❌ Order cancelled: ${order.id}`);
    },
    onMatchFound: (match) => {
      console.log(`🤝 Match found: ${match.fillAmount} tokens @ ${match.makerOrder.price} sats`);
    },
    onTradeExecuted: (trade) => {
      console.log(`✅ Trade executed: ${trade.id} - ${trade.amount} tokens for ${trade.bchAmount} sats (tx: ${trade.txid})`);
    },
    onBookUpdate: (marketId, tokenType) => {
      console.log(`📊 Order book updated: ${marketId} ${tokenType}`);
    },
  });
  
  // Note: This function is for Bun runtime. For Node.js, use scripts/start-orderbook.ts
  (globalThis as { Bun?: { serve: (opts: { port: number; fetch: typeof app.fetch }) => void } }).Bun?.serve({
    port,
    fetch: app.fetch,
  });
  
  console.log(`
🚀 Server running at http://localhost:${port}

Architecture: Instant Pre-Minted Markets
  - Markets created instantly with 1B YES + 1B NO tokens
  - All tokens held by coordinator
  - Cross-book matches trigger token distribution
  - Immediate trading after market creation

Endpoints:
  GET  /health                    - Health check
  GET  /markets                   - List markets
  POST /markets                   - Register market
  GET  /markets/:id               - Market details
  GET  /markets/:id/orderbook/:t  - Order book (YES/NO)
  POST /orders                    - Submit order
  GET  /orders/:id                - Order status
  DELETE /orders/:id              - Cancel order
  GET  /trades                    - Recent trades
  `);
}
