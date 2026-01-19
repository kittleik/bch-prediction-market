/**
 * Market Routes
 *
 * Endpoints for market information, order books, and price data.
 */

import { Hono } from 'hono';
import {
  getOrderBookManager,
  getPendingMarketOrders,
  getMarketStatus,
} from '../state.js';
import {
  type MarketSummary,
  bigIntToString,
} from '../types.js';
import { OrderSide, OrderTokenType } from '../../sdk/types.js';
import * as db from '../../db/index.js';

export const marketRoutes = new Hono();

/**
 * GET /markets - List all markets
 */
marketRoutes.get('/', (c) => {
  const orderBookManager = getOrderBookManager();
  const marketStatus = getMarketStatus();
  const pendingMarketOrders = getPendingMarketOrders();

  const marketIds = orderBookManager.listMarkets();
  const summaries: (MarketSummary & { status: string })[] = [];

  for (const id of marketIds) {
    const status = marketStatus.get(id) || 'active';

    if (status === 'pending') {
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
marketRoutes.post('/', async (c) => {
  const orderBookManager = getOrderBookManager();
  const marketStatus = getMarketStatus();
  const pendingMarketOrders = getPendingMarketOrders();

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
      // Linked market fields
      isPartOfGroup?: boolean;
      groupId?: string;
      groupName?: string;
      totalOutcomes?: number;
      linkedOutcomeIndex?: number;
      // Category/metadata fields
      category?: string;
      subcategory?: string;
      description?: string;
      resolutionDate?: string;
      resolutionCriteria?: string;
    }>();

    const status = body.status || (body.yesCategory ? 'active' : 'pending');

    if (status === 'pending') {
      console.log(`[OrderBook] Registering pending market: ${body.marketId}`);
      marketStatus.set(body.marketId, 'pending');
      pendingMarketOrders.set(body.marketId, {
        yesOrders: [],
        noOrders: [],
      });

      const existingMarket = await db.getMarket(body.marketId);
      if (!existingMarket) {
        await db.createMarket(body.marketId, body.question || 'Unknown question', {
          // Linked market fields
          isPartOfGroup: body.isPartOfGroup,
          groupId: body.groupId,
          groupName: body.groupName,
          totalOutcomes: body.totalOutcomes,
          outcomeIndex: body.linkedOutcomeIndex, // Store linkedOutcomeIndex as outcomeIndex
          // Category/metadata fields
          category: body.category,
          subcategory: body.subcategory,
          description: body.description,
          resolutionDate: body.resolutionDate ? new Date(body.resolutionDate).getTime() : undefined,
          resolutionCriteria: body.resolutionCriteria,
        });
      }

      return c.json({
        success: true,
        marketId: body.marketId,
        status: 'pending',
        message: 'Market registered as pending. Will activate on first complementary match.',
      });
    }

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
    pendingMarketOrders.delete(body.marketId);

    const existingMarket = await db.getMarket(body.marketId);
    if (!existingMarket) {
      await db.createMarket(body.marketId, body.question || 'Unknown question', {
        // Linked market fields
        isPartOfGroup: body.isPartOfGroup,
        groupId: body.groupId,
        groupName: body.groupName,
        totalOutcomes: body.totalOutcomes,
        outcomeIndex: body.linkedOutcomeIndex, // Store linkedOutcomeIndex as outcomeIndex
        // Category/metadata fields
        category: body.category,
        subcategory: body.subcategory,
        description: body.description,
        resolutionDate: body.resolutionDate ? new Date(body.resolutionDate).getTime() : undefined,
        resolutionCriteria: body.resolutionCriteria,
      });
      await db.activateMarket(
        body.marketId,
        body.yesCategoryTxid || body.yesCategory,
        body.noCategoryTxid || body.noCategory,
        body.contractAddress || '',
        0,
        0,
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
 *
 * Uses MongoDB as source of truth for order data.
 */
marketRoutes.get('/:id', async (c) => {
  const marketStatus = getMarketStatus();
  const pendingMarketOrders = getPendingMarketOrders();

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

  // Get market details from database
  const market = await db.getMarket(marketId);

  if (!market) {
    return c.json({
      code: 'MARKET_NOT_FOUND',
      message: `Market not found: ${marketId}`,
    }, 404);
  }

  // Get orders from MongoDB (source of truth)
  const allOrders = await db.getLockedOrders(marketId);
  const yesOrders = allOrders.filter(o => o.token_type === 'yes');
  const noOrders = allOrders.filter(o => o.token_type === 'no');

  // Helper to build orderbook snapshot from DB orders
  const buildSnapshot = (orders: typeof allOrders) => {
    const bidOrders = orders.filter(o => o.side === 'buy');
    const askOrders = orders.filter(o => o.side === 'sell');

    const aggregateLevels = (orderList: typeof orders, isBids: boolean) => {
      const levels: Map<string, { price: bigint; quantity: bigint; orderCount: number }> = new Map();

      for (const order of orderList) {
        const remaining = BigInt(order.amount) - BigInt(order.filled_amount);
        if (remaining <= 0n) continue;

        const priceKey = order.price;
        const existing = levels.get(priceKey);
        if (existing) {
          existing.quantity += remaining;
          existing.orderCount++;
        } else {
          levels.set(priceKey, {
            price: BigInt(order.price),
            quantity: remaining,
            orderCount: 1,
          });
        }
      }

      const sorted = Array.from(levels.values()).sort((a, b) => {
        const diff = isBids ? b.price - a.price : a.price - b.price;
        return diff > 0n ? 1 : diff < 0n ? -1 : 0;
      });

      return sorted.slice(0, 5);
    };

    const bids = aggregateLevels(bidOrders, true);
    const asks = aggregateLevels(askOrders, false);

    const bestBid = bids[0]?.price;
    const bestAsk = asks[0]?.price;
    const spread = bestBid !== undefined && bestAsk !== undefined
      ? bestAsk - bestBid
      : undefined;

    return { bids, asks, bestBid, bestAsk, spread };
  };

  const yesSnapshot = buildSnapshot(yesOrders);
  const noSnapshot = buildSnapshot(noOrders);

  // Calculate implied probability from YES mid price
  let impliedProbability: number | undefined;
  if (yesSnapshot.bestBid && yesSnapshot.bestAsk) {
    const midPrice = (yesSnapshot.bestBid + yesSnapshot.bestAsk) / 2n;
    impliedProbability = Number(midPrice);
  }

  return c.json({
    id: marketId,
    status: 'active',
    contractAddress: market.contract_address || '',
    yesCategory: market.yes_category || '',
    noCategory: market.no_category || '',
    yesOrderBook: {
      bestBid: yesSnapshot.bestBid ? bigIntToString(yesSnapshot.bestBid) : null,
      bestAsk: yesSnapshot.bestAsk ? bigIntToString(yesSnapshot.bestAsk) : null,
      spread: yesSnapshot.spread ? bigIntToString(yesSnapshot.spread) : null,
      bids: yesSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: yesSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    noOrderBook: {
      bestBid: noSnapshot.bestBid ? bigIntToString(noSnapshot.bestBid) : null,
      bestAsk: noSnapshot.bestAsk ? bigIntToString(noSnapshot.bestAsk) : null,
      spread: noSnapshot.spread ? bigIntToString(noSnapshot.spread) : null,
      bids: noSnapshot.bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: noSnapshot.asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
    },
    impliedProbability,
    volume24h: '0', // Could query from trades collection if needed
    trades24h: 0,
  });
});

/**
 * GET /markets/:id/price - Get last traded prices for a market
 */
marketRoutes.get('/:id/price', async (c) => {
  const marketStatus = getMarketStatus();
  const marketId = c.req.param('id');

  const market = await db.getMarket(marketId);

  if (!market) {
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
marketRoutes.get('/:id/volume', async (c) => {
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
marketRoutes.get('/:id/holders', async (c) => {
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
 */
marketRoutes.get('/:id/price-history', async (c) => {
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
marketRoutes.get('/:id/trades', async (c) => {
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
      recipient: t.recipient,
      maker: t.maker,
      taker: t.taker,
      txHash: t.tx_hash,
      createdAt: t.created_at,
    })),
  });
});

/**
 * GET /markets/:id/orderbook/:token - Get order book for specific token
 *
 * Uses MongoDB as source of truth for order data (not in-memory).
 */
marketRoutes.get('/:id/orderbook/:token', async (c) => {
  const marketStatus = getMarketStatus();
  const pendingMarketOrders = getPendingMarketOrders();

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

  try {
    // Read from MongoDB as source of truth (filters out filled/cancelled orders)
    const allOrders = await db.getLockedOrders(marketId);
    const tokenTypeLC = tokenParam.toLowerCase();
    const orders = allOrders.filter(o => o.token_type === tokenTypeLC);

    // Separate bids and asks
    const bidOrders = orders.filter(o => o.side === 'buy');
    const askOrders = orders.filter(o => o.side === 'sell');

    // Aggregate into price levels
    const aggregateLevels = (orderList: typeof orders, isBids: boolean) => {
      const levels: Map<string, { price: bigint; quantity: bigint; orderCount: number }> = new Map();

      for (const order of orderList) {
        const remaining = BigInt(order.amount) - BigInt(order.filled_amount);
        if (remaining <= 0n) continue;

        const priceKey = order.price;
        const existing = levels.get(priceKey);
        if (existing) {
          existing.quantity += remaining;
          existing.orderCount++;
        } else {
          levels.set(priceKey, {
            price: BigInt(order.price),
            quantity: remaining,
            orderCount: 1,
          });
        }
      }

      // Sort: bids by price DESC, asks by price ASC
      const sorted = Array.from(levels.values()).sort((a, b) => {
        const diff = isBids ? b.price - a.price : a.price - b.price;
        return diff > 0n ? 1 : diff < 0n ? -1 : 0;
      });

      return sorted.slice(0, depth);
    };

    const bids = aggregateLevels(bidOrders, true);
    const asks = aggregateLevels(askOrders, false);

    const bestBid = bids[0]?.price;
    const bestAsk = asks[0]?.price;
    const spread = bestBid !== undefined && bestAsk !== undefined
      ? bestAsk - bestBid
      : undefined;

    return c.json({
      marketId,
      tokenType: tokenParam,
      status: 'active',
      bestBid: bestBid ? bigIntToString(bestBid) : null,
      bestAsk: bestAsk ? bigIntToString(bestAsk) : null,
      spread: spread ? bigIntToString(spread) : null,
      bids: bids.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: asks.map(l => ({
        price: bigIntToString(l.price),
        quantity: bigIntToString(l.quantity),
        orderCount: l.orderCount,
      })),
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Orderbook query error:', err);
    return c.json({
      code: 'QUERY_FAILED',
      message: err.message,
    }, 500);
  }
});
