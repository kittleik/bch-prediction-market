/**
 * Trade Routes
 *
 * Endpoints for trade history and match settlement.
 */

import { Hono } from 'hono';
import {
  getOrderBookManager,
  getPendingMatches,
} from '../state.js';
import { type Trade, bigIntToString } from '../types.js';
import { broadcastTradeExecuted } from '../helpers/broadcast.js';

export const tradeRoutes = new Hono();

/**
 * GET /trades - Get recent trades across all markets
 */
tradeRoutes.get('/trades', (c) => {
  const orderBookManager = getOrderBookManager();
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
tradeRoutes.get('/matches/:id', (c) => {
  const pendingMatches = getPendingMatches();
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
tradeRoutes.post('/matches/:id/settle', async (c) => {
  const orderBookManager = getOrderBookManager();
  const pendingMatches = getPendingMatches();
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
