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
 */
marketRoutes.get('/:id', (c) => {
  const orderBookManager = getOrderBookManager();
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
 */
marketRoutes.get('/:id/orderbook/:token', (c) => {
  const orderBookManager = getOrderBookManager();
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
