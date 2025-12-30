/**
 * Health Routes
 *
 * Health check endpoint for the orderbook server.
 */

import { Hono } from 'hono';
import {
  getOrderBookManager,
  getPendingMatches,
  getMarketStatus,
} from '../state.js';

export const healthRoutes = new Hono();

healthRoutes.get('/health', (c) => {
  const marketStatus = getMarketStatus();
  const orderBookManager = getOrderBookManager();
  const pendingMatches = getPendingMatches();

  const pendingCount = Array.from(marketStatus.values()).filter(s => s === 'pending').length;
  const activeCount = orderBookManager.listMarkets().length;

  return c.json({
    status: 'ok',
    architecture: 'instant-premint',
    markets: {
      pending: pendingCount,
      active: activeCount,
      total: pendingCount + activeCount,
    },
    pendingMatches: pendingMatches.size,
    timestamp: new Date().toISOString(),
  });
});
