/**
 * Order Routes
 *
 * Endpoints for order submission, queries, and management.
 * Handles both pending market orders and active market orders.
 */

import { Hono } from 'hono';
import { hexToBin } from '@bitauth/libauth';
import {
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
} from '../../sdk/types.js';
import {
  type BookOrder,
  type SubmitOrderRequest,
  type SubmitOrderResponse,
  bigIntToString,
  stringToBigInt,
} from '../types.js';
import type { MintingMatch } from '../OrderBook.js';
import type { DbMintingMatch } from '../../db/index.js';
import {
  getOrderBookManager,
  getPendingMatches,
  getPendingMarketOrders,
  getMarketStatus,
  REQUIRE_COVENANT_LOCK_ACTIVE,
  REQUIRE_MINTING_ORDER_COVENANT,
  COORDINATOR_URL,
} from '../state.js';
import { MUSD_CATEGORY_TXID, formatMusd } from '../../config/musd.js';
import * as db from '../../db/index.js';
import {
  validateCovenantUtxo,
  validateMintingOrderCovenant,
} from '../helpers/validation.js';
import {
  findComplementaryMatch,
  processPartialFills,
} from '../helpers/matching.js';
import {
  triggerMarketActivation,
  migrateRemainingOrdersToActiveMarket,
} from '../helpers/activation.js';
import { executeDistribution, executeDistributionFromDb } from '../helpers/distribution.js';
import {
  broadcastOrderBookUpdate,
  broadcastMatchPending,
} from '../helpers/broadcast.js';

export const orderRoutes = new Hono();

// Helper function for signature validation
async function validateOrderSignature(order: Order): Promise<boolean> {
  return !!order.signature && order.signature.length > 0;
}

/**
 * POST /orders - Submit a signed order
 */
orderRoutes.post('/', async (c) => {
  const orderBookManager = getOrderBookManager();
  const pendingMatches = getPendingMatches();
  const marketStatus = getMarketStatus();

  try {
    const body = await c.req.json<SubmitOrderRequest>();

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
      id: '',
      marketId: body.marketId,
      lockTxid: body.lockTxid,
      lockVout: body.lockVout,
      covenantAddress: body.covenantAddress,
      covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
      makerPkh: body.makerPkh,
      covenantPrice: body.covenantPrice,
      covenantTokenCategory: body.covenantTokenCategory,
    };

    const result = orderBookManager.submitOrder(body.marketId, bookOrder);

    // Persist order to MongoDB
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
      lockTxid: body.lockTxid,
      lockVout: body.lockVout,
      covenantAddress: body.covenantAddress,
      covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
      makerPkh: body.makerPkh,  // For covenant reconstruction
      covenantTokenCategory: body.covenantTokenCategory,  // Token category used in covenant
    });

    // Store pending matches
    for (const match of result.matches) {
      pendingMatches.set(match.id, match);
    }

    // Check for cross-book minting matches using DATABASE as source of truth
    // This ensures partially filled orders (updated via coordinator) are correctly matched
    let dbMintingMatches: DbMintingMatch[] = [];
    const executedDbMatches: DbMintingMatch[] = [];
    if (body.side === OrderSide.Buy) {
      dbMintingMatches = await db.findCrossBookMatches(body.marketId);

      // Pre-flight check: ensure coordinator has enough fee UTXOs before matching
      if (dbMintingMatches.length > 0) {
        try {
          const feeCheckResponse = await fetch(`${COORDINATOR_URL}/markets/fee-utxos`);
          const feeCheck = await feeCheckResponse.json() as { available: number; minSatoshis: number; totalSatoshis: string };
          const requiredFeeUtxos = dbMintingMatches.length * 2; // 1 YES + 1 NO per match

          if (feeCheck.available < requiredFeeUtxos) {
            console.error(`[Orders] ❌ Pre-flight check failed: need ${requiredFeeUtxos} fee UTXOs, have ${feeCheck.available}`);
            return c.json({
              error: 'INSUFFICIENT_FEE_UTXOS',
              message: `Coordinator has insufficient fee UTXOs for ${dbMintingMatches.length} matches. Need: ${requiredFeeUtxos}, Available: ${feeCheck.available}. Please run split-coordinator-utxo.ts or fund the coordinator.`,
              matches: dbMintingMatches.length,
              requiredFeeUtxos,
              availableFeeUtxos: feeCheck.available,
            }, 503);
          }
          console.log(`[Orders] ✅ Pre-flight check passed: ${feeCheck.available} fee UTXOs available for ${dbMintingMatches.length} matches`);
        } catch (err) {
          console.warn(`[Orders] ⚠️ Could not check fee UTXOs, proceeding anyway:`, err);
        }
      }

      // Continue matching while there are valid matches
      while (dbMintingMatches.length > 0) {
        console.log(`[Orders] 🎯 Found ${dbMintingMatches.length} cross-book minting match(es) from DB!`);

        const bestMatch = dbMintingMatches[0];
        console.log(`[Orders]   Best match: ${bestMatch.matchAmount} tokens`);
        console.log(`[Orders]   YES order: ${bestMatch.yesOrder.id} (filled: ${bestMatch.yesOrder.filled_amount}/${bestMatch.yesOrder.amount})`);
        console.log(`[Orders]   NO order:  ${bestMatch.noOrder.id} (filled: ${bestMatch.noOrder.filled_amount}/${bestMatch.noOrder.amount})`);
        console.log(`[Orders]   YES @ $${Number(bestMatch.effectiveYesPrice) / 100_000_000} (${formatMusd(bestMatch.yesMusdAmount)} MUSD)`);
        console.log(`[Orders]   NO  @ $${Number(bestMatch.effectiveNoPrice) / 100_000_000} (${formatMusd(bestMatch.noMusdAmount)} MUSD)`);

        if (bestMatch.priceImprovement) {
          const improvementUsd = Number(bestMatch.priceImprovement.amount) / 100_000_000;
          console.log(`[Orders] 💰 Price improvement: ${bestMatch.priceImprovement.side.toUpperCase()} saves $${improvementUsd.toFixed(4)} per token!`);
        }

        try {
          const distResult = await executeDistributionFromDb(body.marketId, bestMatch);
          console.log(`[Orders] ✅ Distribution executed: YES=${distResult.yesTxid}, NO=${distResult.noTxid}`);

          executedDbMatches.push(bestMatch);

          // Calculate new filled amounts
          const yesFilledAmount = BigInt(bestMatch.yesOrder.filled_amount) + bestMatch.matchAmount;
          const noFilledAmount = BigInt(bestMatch.noOrder.filled_amount) + bestMatch.matchAmount;
          const yesAmount = BigInt(bestMatch.yesOrder.amount);
          const noAmount = BigInt(bestMatch.noOrder.amount);

          const yesStatus = yesFilledAmount >= yesAmount ? 'filled' : 'partial';
          const noStatus = noFilledAmount >= noAmount ? 'filled' : 'partial';

          // Update database (source of truth)
          await db.updateOrderStatus(bestMatch.yesOrder.id, yesStatus, yesFilledAmount.toString());
          await db.updateOrderStatus(bestMatch.noOrder.id, noStatus, noFilledAmount.toString());

          console.log(`[Orders]   After fill - YES: ${yesFilledAmount}/${yesAmount} (${yesStatus})`);
          console.log(`[Orders]   After fill - NO:  ${noFilledAmount}/${noAmount} (${noStatus})`);

          const yesPrice = Number(bestMatch.effectiveYesPrice) / 100_000_000;
          const noPrice = Number(bestMatch.effectiveNoPrice) / 100_000_000;

          // Note: Trades are recorded by the coordinator in /distribute endpoint
          // We only update prices here to avoid duplicate trade records
          await db.updatePrices(body.marketId, yesPrice, noPrice);
          console.log(`[Orders] 📊 Updated market prices: YES=$${yesPrice.toFixed(2)}, NO=$${noPrice.toFixed(2)}`);

          // Re-check database for more matches (database is source of truth)
          console.log(`[Orders] 🔄 Re-checking database for more matches...`);
          dbMintingMatches = await db.findCrossBookMatches(body.marketId);
          console.log(`[Orders]   Found ${dbMintingMatches.length} more potential match(es)`);

        } catch (mintError: any) {
          console.error(`[Orders] ❌ Minting match execution failed:`, mintError.message);
          // Stop trying to match on error to avoid infinite loop
          break;
        }
      }

      // Broadcast updates once after all matches are processed
      if (executedDbMatches.length > 0) {
        console.log(`[Orders] 🏁 Completed ${executedDbMatches.length} cross-book match(es)`);
        broadcastOrderBookUpdate(body.marketId, OrderTokenType.YES);
        broadcastOrderBookUpdate(body.marketId, OrderTokenType.NO);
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
      mintingMatches: executedDbMatches.length > 0 ? executedDbMatches.map(m => ({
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
 */
async function handlePendingMarketOrder(c: any, body: SubmitOrderRequest): Promise<Response> {
  const pendingMarketOrders = getPendingMarketOrders();
  const marketStatus = getMarketStatus();

  console.log(`[OrderBook] Processing order for pending market: ${body.marketId}`);

  const pending = pendingMarketOrders.get(body.marketId) || {
    yesOrders: [],
    noOrders: [],
  };

  const hasCovenant = !!(body.lockTxid && body.lockVout !== undefined && body.covenantAddress);

  if (REQUIRE_MINTING_ORDER_COVENANT && !hasCovenant) {
    return c.json({
      code: 'MINTING_ORDER_REQUIRED',
      message: 'Pending market orders require MUSD to be locked in a MintingOrder covenant. This prevents ghost orders and ensures your order is backed by real funds.',
    }, 400);
  }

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

  const orderId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const bookOrder: BookOrder = {
    id: orderId,
    marketId: body.marketId,
    maker: body.maker,
    makerPk: body.makerPk ? hexToBin(body.makerPk) : new Uint8Array(33),
    side: body.side,
    tokenCategory: '',
    tokenType: body.tokenType,
    amount: stringToBigInt(body.amount),
    price: stringToBigInt(body.price),
    nonce: stringToBigInt(body.nonce),
    expiry: BigInt(body.expiry),
    signature: hexToBin(body.signature),
    status: OrderStatus.Open,
    filledAmount: 0n,
    createdAt: new Date(),
    lockTxid: body.lockTxid,
    lockVout: body.lockVout,
    covenantAddress: body.covenantAddress,
    covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
  };

  if (body.tokenType === OrderTokenType.YES) {
    pending.yesOrders.push(bookOrder);
  } else {
    pending.noOrders.push(bookOrder);
  }
  pendingMarketOrders.set(body.marketId, pending);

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
    lockTxid: body.lockTxid,
    lockVout: body.lockVout,
    covenantAddress: body.covenantAddress,
    covenantType: body.side === OrderSide.Buy ? 'buy' : 'sell',
    makerPkh: body.makerPkh,  // For covenant reconstruction
  });

  console.log(`[OrderBook] Added ${body.tokenType} order for pending market. YES: ${pending.yesOrders.length}, NO: ${pending.noOrders.length}`);

  const yesBuys = pending.yesOrders.filter(o => o.side === OrderSide.Buy);
  const noBuys = pending.noOrders.filter(o => o.side === OrderSide.Buy);

  const PRICE_SCALE = 100_000_000n;

  if (yesBuys.length > 0 && noBuys.length > 0) {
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

      const aggregatedYesOrder: BookOrder = {
        ...matchResult.yesOrders[0],
        id: `agg_yes_${Date.now()}`,
        amount: matchResult.matchAmount,
        price: matchResult.effectiveYesPrice,
      };
      const aggregatedNoOrder: BookOrder = {
        ...matchResult.noOrders[0],
        id: `agg_no_${Date.now()}`,
        amount: matchResult.matchAmount,
        price: matchResult.effectiveNoPrice,
      };

      const activationResult = await triggerMarketActivation(
        body.marketId,
        aggregatedYesOrder,
        aggregatedNoOrder,
      );

      if (activationResult.success) {
        const { residualOrders, filledOrders } = processPartialFills(
          matchResult.yesOrders,
          matchResult.noOrders,
          matchResult.matchAmount,
        );

        const filledIds = new Set(filledOrders.map(o => o.id));
        pending.yesOrders = pending.yesOrders.filter(o => !filledIds.has(o.id));
        pending.noOrders = pending.noOrders.filter(o => !filledIds.has(o.id));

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

        for (const order of filledOrders) {
          await db.updateOrderStatus(order.id, 'filled', order.amount.toString());
        }

        for (const residual of residualOrders) {
          await db.updateOrderStatus(
            residual.originalId!,
            'partial',
            residual.filledAmount.toString(),
          );
        }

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
 * GET /orders/history - Get historical orders for a maker from MongoDB
 */
orderRoutes.get('/history', async (c) => {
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
    let orders: db.Order[] = [];

    if (statusFilter && statusFilter !== 'all') {
      orders = await db.getOrdersByMaker(maker, statusFilter);
    } else {
      const filled = await db.getOrdersByMaker(maker, 'filled');
      const partial = await db.getOrdersByMaker(maker, 'partial');
      const cancelled = await db.getOrdersByMaker(maker, 'cancelled');
      orders = [...filled, ...partial, ...cancelled];
    }

    if (marketId) {
      orders = orders.filter(o => o.market_id === marketId);
    }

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
        lastFilledAt: o.last_filled_at ? new Date(o.last_filled_at).toISOString() : null,
        cancelledAt: o.cancelled_at ? new Date(o.cancelled_at).toISOString() : null,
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
orderRoutes.get('/:id', (c) => {
  const orderBookManager = getOrderBookManager();
  const pendingMarketOrders = getPendingMarketOrders();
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
orderRoutes.delete('/:id', async (c) => {
  const orderBookManager = getOrderBookManager();
  const pendingMarketOrders = getPendingMarketOrders();
  const orderId = c.req.param('id');

  // Check pending orders first
  if (orderId.startsWith('pending_')) {
    for (const [marketId, pending] of pendingMarketOrders) {
      const yesIndex = pending.yesOrders.findIndex(o => o.id === orderId);
      if (yesIndex >= 0) {
        pending.yesOrders.splice(yesIndex, 1);
        await db.updateOrderStatus(orderId, 'cancelled');
        return c.json({ success: true, orderId, status: OrderStatus.Cancelled });
      }

      const noIndex = pending.noOrders.findIndex(o => o.id === orderId);
      if (noIndex >= 0) {
        pending.noOrders.splice(noIndex, 1);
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
orderRoutes.get('/', (c) => {
  const orderBookManager = getOrderBookManager();
  const pendingMarketOrders = getPendingMarketOrders();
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
