/**
 * Covenant Routes
 *
 * Endpoints for covenant-based order filling and cancellation.
 * These handle trustless order settlement via smart contract covenants.
 */

import { Hono } from 'hono';
import {
  getOrderBookManager,
  getMarketStatus,
} from '../state.js';
import { OrderTokenType } from '../../sdk/types.js';
import * as db from '../../db/index.js';
import { validateCovenantUtxo } from '../helpers/validation.js';
import { broadcastOrderBookUpdate } from '../helpers/broadcast.js';

export const covenantRoutes = new Hono();

/**
 * GET /markets/:id/fillable - Get fillable covenant-locked orders for a market
 */
covenantRoutes.get('/markets/:id/fillable', async (c) => {
  const marketStatus = getMarketStatus();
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
    console.log(`[Fillable] Querying database for locked orders...`);
    const orders = await db.getLockedOrders(marketId);
    console.log(`[Fillable] Found ${orders.length} locked orders in database`);

    const filteredOrders = tokenType
      ? orders.filter(o => o.token_type === tokenType.toLowerCase())
      : orders;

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
 */
covenantRoutes.post('/orders/:id/fill', async (c) => {
  try {
    const orderId = c.req.param('id');
    const body = await c.req.json<{
      fillAmount: string;
      bchAmount: string;
      taker: string;
      txid: string;
    }>();

    if (!body.fillAmount || !body.bchAmount || !body.taker || !body.txid) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Required fields: fillAmount, bchAmount, taker, txid',
      }, 400);
    }

    const order = await db.getOrder(orderId);
    if (!order) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: `Order not found: ${orderId}`,
      }, 404);
    }

    if (!order.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Order does not have a covenant lock',
      }, 400);
    }

    const fillAmount = BigInt(body.fillAmount);
    const previousFilled = BigInt(order.filled_amount);
    const orderAmount = BigInt(order.amount);
    const newFilledAmount = previousFilled + fillAmount;

    const isFullyFilled = newFilledAmount >= orderAmount;
    const newStatus = isFullyFilled ? 'filled' : 'partial';

    await db.updateOrderStatus(orderId, newStatus, newFilledAmount.toString());

    const price = Number(order.price) / 100000000;
    const amount = Number(fillAmount) / 100000;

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
 */
covenantRoutes.get('/markets/:id/matches', async (c) => {
  const marketId = c.req.param('id');
  const tokenType = c.req.query('tokenType')?.toUpperCase() as 'YES' | 'NO' | undefined;

  try {
    const orders = await db.getLockedOrders(marketId);

    const filteredOrders = tokenType
      ? orders.filter(o => o.token_type === tokenType.toLowerCase())
      : orders;

    const buyOrders = filteredOrders.filter(o => o.side === 'buy');
    const sellOrders = filteredOrders.filter(o => o.side === 'sell');

    const matches: Array<{
      buyOrder: typeof buyOrders[0];
      sellOrder: typeof sellOrders[0];
      matchAmount: string;
      bchAmount: string;
    }> = [];

    for (const buyOrder of buyOrders) {
      for (const sellOrder of sellOrders) {
        if (buyOrder.token_type !== sellOrder.token_type) continue;

        const buyPrice = BigInt(buyOrder.price);
        const sellPrice = BigInt(sellOrder.price);

        if (buyPrice < sellPrice) continue;

        const buyRemaining = BigInt(buyOrder.amount) - BigInt(buyOrder.filled_amount);
        const sellRemaining = BigInt(sellOrder.amount) - BigInt(sellOrder.filled_amount);

        if (buyRemaining <= 0n || sellRemaining <= 0n) continue;

        const matchAmount = buyRemaining < sellRemaining ? buyRemaining : sellRemaining;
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
 */
covenantRoutes.post('/markets/:id/settle', async (c) => {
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

    if (!buyOrder.lock_txid || !sellOrder.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Both orders must have covenant locks',
      }, 400);
    }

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

    const fillAmount = BigInt(body.fillAmount);
    const price = BigInt(sellOrder.price);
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
 */
covenantRoutes.post('/orders/:id/cancel-covenant', async (c) => {
  const orderBookManager = getOrderBookManager();
  const marketStatus = getMarketStatus();

  try {
    const orderId = c.req.param('id');
    const body = await c.req.json<{
      txid: string;
    }>();

    const order = await db.getOrder(orderId);
    if (!order) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: `Order not found: ${orderId}`,
      }, 404);
    }

    if (!order.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Order does not have a covenant lock',
      }, 400);
    }

    await db.updateOrderStatus(orderId, 'cancelled');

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

/**
 * POST /orders/:id/partial-fill - Update order after partial fill
 *
 * Called by coordinator after a partial fill to update the covenant UTXO reference.
 * The original UTXO is spent and a new one is created at output 0 of the fill tx.
 */
covenantRoutes.post('/orders/:id/partial-fill', async (c) => {
  const orderId = c.req.param('id');

  try {
    const body = await c.req.json<{
      fillTxid: string;      // The fill transaction txid
      fillVout: number;      // The output index of the new covenant (usually 0)
      filledAmount: string;  // Total amount filled so far
    }>();

    const order = await db.getOrder(orderId);
    if (!order) {
      return c.json({
        code: 'ORDER_NOT_FOUND',
        message: `Order not found: ${orderId}`,
      }, 404);
    }

    if (!order.lock_txid) {
      return c.json({
        code: 'NOT_COVENANT_ORDER',
        message: 'Order does not have a covenant lock',
      }, 400);
    }

    // Update the order with new covenant UTXO reference
    await db.updateOrderCovenantUtxo(
      orderId,
      body.fillTxid,
      body.fillVout,
      body.filledAmount
    );

    console.log(`[OrderBook] 📝 Order ${orderId} partial fill recorded: new UTXO ${body.fillTxid}:${body.fillVout}`);

    return c.json({
      success: true,
      orderId,
      newLockTxid: body.fillTxid,
      newLockVout: body.fillVout,
      filledAmount: body.filledAmount,
    });
  } catch (err: any) {
    console.error('Partial fill update error:', err);
    return c.json({
      code: 'UPDATE_FAILED',
      message: err.message,
    }, 500);
  }
});
