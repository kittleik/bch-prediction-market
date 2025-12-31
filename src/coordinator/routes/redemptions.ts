/**
 * Coordinator Redemption Routes
 *
 * API endpoints for recording and retrieving redemption history.
 */

import { Hono } from 'hono';
import {
  recordRedemption,
  getRedemptionsByUserAndMarket,
  getRedemptionsByUser,
  getRedemptionsByMarket,
} from '../../db/index.js';

export const redemptionRoutes = new Hono();

/**
 * POST /redemptions - Record a new redemption
 *
 * Body: {
 *   marketId: string,
 *   userAddress: string,
 *   tokenType: 'yes' | 'no',
 *   amount: string,
 *   musdReceived: string,
 *   txid: string
 * }
 */
redemptionRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const { marketId, userAddress, tokenType, amount, musdReceived, txid } = body;

    // Validate required fields
    if (!marketId || !userAddress || !tokenType || !amount || !musdReceived || !txid) {
      return c.json({
        error: 'Missing required fields',
        required: ['marketId', 'userAddress', 'tokenType', 'amount', 'musdReceived', 'txid'],
      }, 400);
    }

    // Validate tokenType
    if (tokenType !== 'yes' && tokenType !== 'no') {
      return c.json({ error: 'tokenType must be "yes" or "no"' }, 400);
    }

    const redemption = await recordRedemption(
      marketId,
      userAddress,
      tokenType,
      amount,
      musdReceived,
      txid,
    );

    return c.json({ success: true, redemption });
  } catch (error: any) {
    console.error('[Redemptions] Failed to record:', error);
    return c.json({ error: 'Failed to record redemption', message: error.message }, 500);
  }
});

/**
 * GET /redemptions/market/:marketId - Get all redemptions for a market
 */
redemptionRoutes.get('/market/:marketId', async (c) => {
  try {
    const marketId = c.req.param('marketId');
    const limit = parseInt(c.req.query('limit') || '100', 10);

    const redemptions = await getRedemptionsByMarket(marketId, limit);
    return c.json({ redemptions });
  } catch (error: any) {
    console.error('[Redemptions] Failed to get by market:', error);
    return c.json({ error: 'Failed to get redemptions', message: error.message }, 500);
  }
});

/**
 * GET /redemptions/user/:userAddress - Get all redemptions for a user
 */
redemptionRoutes.get('/user/:userAddress', async (c) => {
  try {
    const userAddress = c.req.param('userAddress');
    const limit = parseInt(c.req.query('limit') || '100', 10);

    const redemptions = await getRedemptionsByUser(userAddress, limit);
    return c.json({ redemptions });
  } catch (error: any) {
    console.error('[Redemptions] Failed to get by user:', error);
    return c.json({ error: 'Failed to get redemptions', message: error.message }, 500);
  }
});

/**
 * GET /redemptions/market/:marketId/user/:userAddress - Get redemptions for specific user and market
 */
redemptionRoutes.get('/market/:marketId/user/:userAddress', async (c) => {
  try {
    const marketId = c.req.param('marketId');
    const userAddress = c.req.param('userAddress');

    const redemptions = await getRedemptionsByUserAndMarket(marketId, userAddress);
    return c.json({ redemptions });
  } catch (error: any) {
    console.error('[Redemptions] Failed to get by user and market:', error);
    return c.json({ error: 'Failed to get redemptions', message: error.message }, 500);
  }
});
