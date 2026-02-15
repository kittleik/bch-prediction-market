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
import { executeDistribution, executeDistributionFromDb, executeSecondaryFillFromDb } from '../helpers/distribution.js';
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
    const sideStr = body.side === OrderSide.Buy ? 'buy' : 'sell';
    const executedDbMatches = await runCrossBookMatching(body.marketId, sideStr);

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
 * GET /orders/check-fee-type - Pre-flight check to determine if a new order will be maker or taker
 *
 * Call this BEFORE locking a covenant to know which fee to lock:
 * - maker: 0.5% fee (order will wait on book)
 * - taker: 1.5% fee (order will match immediately)
 *
 * For BuyOrders, cross-book matching happens when YES BUY + NO BUY prices sum to >= $1.00.
 * If matching orders exist on the opposite side, the new order will be a taker.
 */
orderRoutes.get('/check-fee-type', async (c) => {
  const marketId = c.req.query('marketId');
  const tokenType = c.req.query('tokenType')?.toLowerCase() as 'yes' | 'no' | undefined;
  const priceStr = c.req.query('price');

  // Validate required params
  if (!marketId || !tokenType || !priceStr) {
    return c.json({
      code: 'MISSING_PARAMS',
      message: 'Missing required query params: marketId, tokenType, price',
    }, 400);
  }

  if (tokenType !== 'yes' && tokenType !== 'no') {
    return c.json({
      code: 'INVALID_TOKEN_TYPE',
      message: 'tokenType must be "yes" or "no"',
    }, 400);
  }

  try {
    const price = BigInt(priceStr);

    // Check if there are matching orders on the opposite side
    const hasMatch = await db.checkForCrossBookMatch(marketId, tokenType, price);

    const feeType = hasMatch ? 'taker' : 'maker';
    console.log(`[OrderBook] check-fee-type: ${tokenType} @ ${priceStr} → ${feeType}`);

    return c.json({ feeType });
  } catch (error: any) {
    console.error('[OrderBook] check-fee-type error:', error);
    // Default to taker on error (safer - locks more MUSD)
    return c.json({ feeType: 'taker' });
  }
});

// =============================================================================
// Intent-Based Atomic Lock+Submit
// =============================================================================

// Constants for MUSD calculation (matching frontendActiveOrderService.ts)
const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100_000_000n;
const ONE_MUSD = 1000000n;
const INTENT_TTL_MS = 5 * 60 * 1000; // 5 minutes

import { calculateMakerFee, calculateTakerFee } from '../../config/fees.js';

/**
 * Calculate MUSD required to lock in a BuyOrder covenant.
 * Server-side equivalent of frontendActiveOrderService.calculateMusdForBuyOrder()
 */
function calculateRequiredMusd(
  tokenAmount: bigint,
  pricePerToken: bigint,
  feeType: 'maker' | 'taker',
): bigint {
  const tradeValue = (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
  const fee = feeType === 'maker'
    ? calculateMakerFee(tradeValue)
    : calculateTakerFee(tradeValue);
  return tradeValue + fee;
}

/**
 * Run cross-book matching for a market after an order is confirmed.
 * Extracted from POST /orders to be reused by PUT /orders/intent/:id/confirm.
 *
 * @returns Array of executed minting matches
 */
async function runCrossBookMatching(
  marketId: string,
  side: string,
): Promise<DbMintingMatch[]> {
  if (side !== 'buy') return [];

  const executedDbMatches: DbMintingMatch[] = [];
  let dbMintingMatches = await db.findCrossBookMatches(marketId);

  // Pre-flight check: ensure coordinator has enough fee UTXOs before matching
  if (dbMintingMatches.length > 0) {
    try {
      const feeCheckResponse = await fetch(`${COORDINATOR_URL}/markets/fee-utxos?marketId=${encodeURIComponent(marketId)}`);
      const feeCheck = await feeCheckResponse.json() as { available: number; minSatoshis: number; totalSatoshis: string };
      // Only need 1 fee UTXO to start — fills are sequential with BCH change reuse,
      // and auto-refill handles replenishment when BCH runs low
      if (feeCheck.available < 1) {
        console.error(`[Orders] Pre-flight check failed: no fee UTXOs available in market wallet`);
        return [];
      }
      console.log(`[Orders] Pre-flight check passed: ${feeCheck.available} fee UTXOs available (${feeCheck.totalSatoshis} sats) for ${dbMintingMatches.length} matches`);
    } catch (err) {
      console.warn(`[Orders] Could not check fee UTXOs, proceeding anyway:`, err);
    }
  }

  // Continue matching while there are valid matches
  while (dbMintingMatches.length > 0) {
    console.log(`[Orders] Found ${dbMintingMatches.length} cross-book minting match(es) from DB`);

    const bestMatch = dbMintingMatches[0];
    console.log(`[Orders]   Best match: ${bestMatch.matchAmount} tokens`);
    console.log(`[Orders]   YES order: ${bestMatch.yesOrder.id} (filled: ${bestMatch.yesOrder.filled_amount}/${bestMatch.yesOrder.amount})`);
    console.log(`[Orders]   NO order:  ${bestMatch.noOrder.id} (filled: ${bestMatch.noOrder.filled_amount}/${bestMatch.noOrder.amount})`);
    console.log(`[Orders]   YES @ $${Number(bestMatch.effectiveYesPrice) / 100_000_000} (${formatMusd(bestMatch.yesMusdAmount)} MUSD)`);
    console.log(`[Orders]   NO  @ $${Number(bestMatch.effectiveNoPrice) / 100_000_000} (${formatMusd(bestMatch.noMusdAmount)} MUSD)`);

    if (bestMatch.priceImprovement) {
      const improvementUsd = Number(bestMatch.priceImprovement.amount) / 100_000_000;
      console.log(`[Orders] Price improvement: ${bestMatch.priceImprovement.side.toUpperCase()} saves $${improvementUsd.toFixed(4)} per token`);
    }

    try {
      const distResult = await executeDistributionFromDb(marketId, bestMatch);
      console.log(`[Orders] Distribution executed: YES=${distResult.yesTxid}, NO=${distResult.noTxid}`);

      if (distResult.totalFees > 0n) {
        await db.recordTradingFees(marketId, bestMatch, distResult.yesFee, distResult.noFee);
        console.log(`[Orders] Trading fees recorded: YES=${distResult.yesFee}, NO=${distResult.noFee}, Total=${distResult.totalFees}`);
      }

      executedDbMatches.push(bestMatch);

      const yesFilledAmount = BigInt(bestMatch.yesOrder.filled_amount) + bestMatch.matchAmount;
      const noFilledAmount = BigInt(bestMatch.noOrder.filled_amount) + bestMatch.matchAmount;
      const yesAmount = BigInt(bestMatch.yesOrder.amount);
      const noAmount = BigInt(bestMatch.noOrder.amount);

      const yesStatus = yesFilledAmount >= yesAmount ? 'filled' : 'partial';
      const noStatus = noFilledAmount >= noAmount ? 'filled' : 'partial';

      await db.updateOrderStatus(bestMatch.yesOrder.id, yesStatus, yesFilledAmount.toString());
      await db.updateOrderStatus(bestMatch.noOrder.id, noStatus, noFilledAmount.toString());

      console.log(`[Orders]   After fill - YES: ${yesFilledAmount}/${yesAmount} (${yesStatus})`);
      console.log(`[Orders]   After fill - NO:  ${noFilledAmount}/${noAmount} (${noStatus})`);

      const yesPrice = Number(bestMatch.effectiveYesPrice) / 100_000_000;
      const noPrice = Number(bestMatch.effectiveNoPrice) / 100_000_000;

      await db.updatePrices(marketId, yesPrice, noPrice);
      console.log(`[Orders] Updated market prices: YES=$${yesPrice.toFixed(2)}, NO=$${noPrice.toFixed(2)}`);

      console.log(`[Orders] Re-checking database for more matches...`);
      dbMintingMatches = await db.findCrossBookMatches(marketId);
      console.log(`[Orders]   Found ${dbMintingMatches.length} more potential match(es)`);
    } catch (mintError: any) {
      console.error(`[Orders] Minting match execution failed:`, mintError.message);
      break;
    }
  }

  if (executedDbMatches.length > 0) {
    console.log(`[Orders] Completed ${executedDbMatches.length} cross-book match(es)`);
    broadcastOrderBookUpdate(marketId, OrderTokenType.YES);
    broadcastOrderBookUpdate(marketId, OrderTokenType.NO);
  }

  return executedDbMatches;
}

/**
 * Run secondary matching (BUY vs SELL on same token) for a market after an order is confirmed.
 *
 * This handles the case where a BUY and SELL order exist for the same token type
 * at compatible prices. The coordinator mediates a two-TX fill:
 * TX 1: Fill SellOrder (coordinator provides MUSD, gets tokens)
 * TX 2: Fill BuyOrder (coordinator provides tokens from TX 1, gets MUSD back)
 *
 * @returns Array of executed secondary matches
 */
async function runSecondaryMatching(
  marketId: string,
  side: string,
  tokenType: string,
): Promise<db.DbSecondaryMatch[]> {
  const executedMatches: db.DbSecondaryMatch[] = [];
  let secondaryMatches = await db.findSecondaryMatches(marketId, tokenType as 'yes' | 'no');

  if (secondaryMatches.length === 0) return [];

  // Pre-flight check: ensure coordinator has enough fee UTXOs
  try {
    const feeCheckResponse = await fetch(`${COORDINATOR_URL}/markets/fee-utxos?marketId=${encodeURIComponent(marketId)}`);
    const feeCheck = await feeCheckResponse.json() as { available: number; minSatoshis: number; totalSatoshis: string };
    if (feeCheck.available < 1) {
      console.error(`[Orders] Secondary pre-flight check failed: no fee UTXOs available`);
      return [];
    }
    console.log(`[Orders] Secondary pre-flight check passed: ${feeCheck.available} fee UTXOs (${feeCheck.totalSatoshis} sats) for ${secondaryMatches.length} match(es)`);
  } catch (err) {
    console.warn(`[Orders] Could not check fee UTXOs for secondary matching, proceeding anyway:`, err);
  }

  // Continue matching while there are valid matches
  while (secondaryMatches.length > 0) {
    console.log(`[Orders] Found ${secondaryMatches.length} secondary match(es) for ${tokenType.toUpperCase()}`);

    const bestMatch = secondaryMatches[0];
    const execPrice = Number(bestMatch.executionPrice) / 100_000_000;
    console.log(`[Orders]   Best secondary match: ${bestMatch.matchAmount} tokens @ $${execPrice.toFixed(4)}`);
    console.log(`[Orders]   BUY order: ${bestMatch.buyOrder.id} (filled: ${bestMatch.buyOrder.filled_amount}/${bestMatch.buyOrder.amount})`);
    console.log(`[Orders]   SELL order: ${bestMatch.sellOrder.id} (filled: ${bestMatch.sellOrder.filled_amount}/${bestMatch.sellOrder.amount})`);

    try {
      const fillResult = await executeSecondaryFillFromDb(marketId, bestMatch);
      console.log(`[Orders] Secondary fill executed: sellTx=${fillResult.sellFillTxid}, buyTx=${fillResult.buyFillTxid}`);

      if (fillResult.totalFees > 0n) {
        await db.recordSecondaryTradingFees(marketId, bestMatch, fillResult.buyerFee, fillResult.sellerFee);
        console.log(`[Orders] Secondary trading fees recorded: buyer=${fillResult.buyerFee}, seller=${fillResult.sellerFee}`);
      }

      executedMatches.push(bestMatch);

      // Update buy order status
      const buyFilledAmount = BigInt(bestMatch.buyOrder.filled_amount) + bestMatch.matchAmount;
      const buyAmount = BigInt(bestMatch.buyOrder.amount);
      const buyStatus = buyFilledAmount >= buyAmount ? 'filled' : 'partial';
      await db.updateOrderStatus(bestMatch.buyOrder.id, buyStatus, buyFilledAmount.toString());

      // Update sell order status
      const sellFilledAmount = BigInt(bestMatch.sellOrder.filled_amount) + bestMatch.matchAmount;
      const sellAmount = BigInt(bestMatch.sellOrder.amount);
      const sellStatus = sellFilledAmount >= sellAmount ? 'filled' : 'partial';
      await db.updateOrderStatus(bestMatch.sellOrder.id, sellStatus, sellFilledAmount.toString());

      console.log(`[Orders]   After fill - BUY: ${buyFilledAmount}/${buyAmount} (${buyStatus})`);
      console.log(`[Orders]   After fill - SELL: ${sellFilledAmount}/${sellAmount} (${sellStatus})`);

      // Update market prices based on execution price
      const price = Number(bestMatch.executionPrice) / 100_000_000;
      const complementPrice = 1 - price;
      if (tokenType === 'yes') {
        await db.updatePrices(marketId, price, complementPrice);
      } else {
        await db.updatePrices(marketId, complementPrice, price);
      }
      console.log(`[Orders] Updated market prices from secondary fill @ $${price.toFixed(4)}`);

      // Re-query for more matches
      console.log(`[Orders] Re-checking for more secondary matches...`);
      secondaryMatches = await db.findSecondaryMatches(marketId, tokenType as 'yes' | 'no');
      console.log(`[Orders]   Found ${secondaryMatches.length} more potential secondary match(es)`);
    } catch (fillError: any) {
      console.error(`[Orders] Secondary fill execution failed:`, fillError.message);
      break;
    }
  }

  if (executedMatches.length > 0) {
    console.log(`[Orders] Completed ${executedMatches.length} secondary match(es)`);
    const tokenTypeEnum = tokenType === 'yes' ? OrderTokenType.YES : OrderTokenType.NO;
    broadcastOrderBookUpdate(marketId, tokenTypeEnum);
  }

  return executedMatches;
}

/**
 * POST /orders/intent - Create an order intent for atomic lock+submit
 *
 * Atomically determines fee type and reserves a slot on the book.
 * The intent is visible to future fee-type checks but NOT matchable.
 *
 * Flow:
 * 1. Frontend calls POST /orders/intent → gets intentId, feeType, requiredMusd
 * 2. Frontend locks covenant with exact requiredMusd
 * 3. Frontend calls PUT /orders/intent/:id/confirm with covenant proof
 */
orderRoutes.post('/intent', async (c) => {
  try {
    const body = await c.req.json();

    const { marketId, side, tokenType, amount, price, maker, makerPk, orderType } = body;

    // Validate required fields
    if (!marketId || !side || !tokenType || !amount || !price || !maker || !makerPk) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Required fields: marketId, side, tokenType, amount, price, maker, makerPk',
      }, 400);
    }

    // Validate market exists
    const orderBookManager = getOrderBookManager();
    const marketStatus = getMarketStatus();
    const status = marketStatus.get(marketId);
    if (status !== 'active' && !orderBookManager.getMarket(marketId)) {
      return c.json({
        code: 'MARKET_NOT_FOUND',
        message: `Market not found or not active: ${marketId}`,
      }, 404);
    }

    // Normalize tokenType
    const normalizedTokenType = (tokenType as string).toLowerCase() as 'yes' | 'no';
    const normalizedSide = (side as string).toLowerCase() as 'buy' | 'sell';
    const isMarketOrder = orderType === 'market';

    // Determine fee type based on current book state (includes existing intents)
    const priceBigInt = BigInt(price);
    let feeType: 'maker' | 'taker' = 'taker'; // default safe
    try {
      if (normalizedSide === 'buy') {
        // Check cross-book match (YES BUY + NO BUY minting)
        const hasCrossBookMatch = await db.checkForCrossBookMatch(marketId, normalizedTokenType, priceBigInt);
        // Check secondary match (BUY vs SELL on same token)
        const hasSecondaryMatch = await db.checkForSecondaryMatch(marketId, normalizedSide, normalizedTokenType, priceBigInt);
        feeType = (hasCrossBookMatch || hasSecondaryMatch) ? 'taker' : 'maker';
      } else {
        // Sell orders: check if there's a matching buy order on the same token
        const hasSecondaryMatch = await db.checkForSecondaryMatch(marketId, normalizedSide, normalizedTokenType, priceBigInt);
        feeType = hasSecondaryMatch ? 'taker' : 'maker';
      }
    } catch {
      // Default to taker on error (safer)
      feeType = 'taker';
    }

    // Market order depth pre-computation
    let fillableAmount: string | undefined;
    let fillableTokens: string | undefined;
    let worstFillPrice: string | undefined;
    let depthLevels: { price: string; amount: string }[] | undefined;

    if (isMarketOrder) {
      try {
        const tokenAmountForDepth = BigInt(amount);
        const musdBudget = body.musdBudget ? BigInt(body.musdBudget) : undefined;
        const depth = await db.computeMarketOrderDepth(
          marketId, normalizedSide, normalizedTokenType,
          normalizedSide === 'buy' ? musdBudget : undefined,  // MUSD limit for BUY
          tokenAmountForDepth,
        );

        if (depth.fillableTokens === 0n) {
          return c.json({
            code: 'NO_LIQUIDITY',
            message: `No ${normalizedSide === 'buy' ? 'sell' : 'buy'} orders available for ${normalizedTokenType.toUpperCase()} tokens`,
          }, 400);
        }

        fillableAmount = depth.fillableMusd.toString();
        fillableTokens = depth.fillableTokens.toString();
        worstFillPrice = depth.worstFillPrice.toString();
        depthLevels = depth.levels.map(l => ({
          price: l.price.toString(),
          amount: l.amount.toString(),
        }));

        console.log(`[OrderBook] Market order depth: ${depth.fillableTokens} tokens fillable at worst price $${Number(depth.worstFillPrice) / 100_000_000}`);
      } catch (depthErr: any) {
        console.error(`[OrderBook] Market order depth computation failed:`, depthErr.message);
        return c.json({
          code: 'DEPTH_COMPUTATION_FAILED',
          message: depthErr.message,
        }, 500);
      }
    }

    // Calculate required MUSD for buy orders
    const tokenAmountBigInt = isMarketOrder && fillableTokens
      ? BigInt(fillableTokens)  // Market orders: only lock fillable amount
      : BigInt(amount);
    const effectivePrice = isMarketOrder && worstFillPrice
      ? BigInt(worstFillPrice)  // Market orders: use worst fill price
      : priceBigInt;
    let requiredMusd = '0';
    if (normalizedSide === 'buy') {
      requiredMusd = calculateRequiredMusd(tokenAmountBigInt, effectivePrice, feeType).toString();
    }

    // For market orders, use the fillable amount and worst fill price
    const intentAmount = isMarketOrder && fillableTokens ? fillableTokens : amount.toString();
    const intentPrice = isMarketOrder && worstFillPrice ? worstFillPrice : price.toString();

    // Create intent in database
    const intentId = `intent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const expiresAt = Date.now() + INTENT_TTL_MS;

    await db.createIntent({
      id: intentId,
      marketId,
      side: normalizedSide,
      tokenType: normalizedTokenType,
      amount: intentAmount,
      price: intentPrice,
      maker,
      makerPk,
      feeType,
      requiredMusd,
      expiresAt,
    });

    console.log(`[OrderBook] Intent created: ${intentId} (${normalizedTokenType.toUpperCase()} ${normalizedSide.toUpperCase()}${isMarketOrder ? ' MARKET' : ''}) feeType=${feeType} requiredMusd=${requiredMusd}`);

    return c.json({
      intentId,
      feeType,
      requiredMusd,
      expiresAt: new Date(expiresAt).toISOString(),
      marketId,
      side: normalizedSide,
      tokenType: normalizedTokenType,
      amount: intentAmount,
      price: intentPrice,
      // Market order depth info
      ...(fillableAmount && { fillableAmount }),
      ...(fillableTokens && { fillableTokens }),
      ...(worstFillPrice && { worstFillPrice }),
      ...(depthLevels && { depthLevels }),
    });
  } catch (err: any) {
    console.error('[OrderBook] Create intent error:', err);
    return c.json({
      code: 'INTENT_FAILED',
      message: err.message,
    }, 400);
  }
});

/**
 * PUT /orders/intent/:intentId/confirm - Confirm an intent with covenant proof
 *
 * Validates the covenant UTXO on-chain, transitions the intent to 'open',
 * and triggers cross-book matching.
 */
orderRoutes.put('/intent/:intentId/confirm', async (c) => {
  const intentId = c.req.param('intentId');

  try {
    const body = await c.req.json();
    const {
      lockTxid, lockVout, covenantAddress, covenantType,
      makerPkh, covenantTokenCategory,
      signature, nonce, expiry,
    } = body;

    // Validate required fields
    if (!lockTxid || lockVout === undefined || !covenantAddress || !signature || !nonce || expiry === undefined) {
      return c.json({
        code: 'MISSING_FIELDS',
        message: 'Required fields: lockTxid, lockVout, covenantAddress, signature, nonce, expiry',
      }, 400);
    }

    // Validate covenant UTXO exists on-chain
    console.log(`[OrderBook] Validating covenant for intent ${intentId}: ${lockTxid}:${lockVout}`);
    const covenantUtxo = await validateCovenantUtxo(covenantAddress, lockTxid, lockVout);

    if (!covenantUtxo) {
      return c.json({
        code: 'COVENANT_UTXO_NOT_FOUND',
        message: `Covenant UTXO not found at ${covenantAddress}. Ensure lock TX is confirmed.`,
      }, 400);
    }

    // Confirm the intent in the database
    const effectiveCovenantType = covenantType || 'buy';
    const { order, error } = await db.confirmIntent(intentId, {
      lockTxid,
      lockVout,
      covenantAddress,
      covenantType: effectiveCovenantType,
      makerPkh: makerPkh || '',
      covenantTokenCategory,
      signature,
      nonce: nonce.toString(),
      expiry: Number(expiry),
    });

    if (error) {
      const statusCode = error === 'INTENT_EXPIRED' ? 410 : error === 'INTENT_NOT_FOUND' ? 404 : 409;
      return c.json({ code: error, message: `Intent ${error.toLowerCase().replace(/_/g, ' ')}` }, statusCode);
    }

    if (!order) {
      return c.json({ code: 'CONFIRM_FAILED', message: 'Failed to confirm intent' }, 500);
    }

    console.log(`[OrderBook] Intent confirmed: ${intentId} → open`);

    // Submit to in-memory order book
    const orderBookManager = getOrderBookManager();
    const tokenType = order.token_type === 'yes' ? OrderTokenType.YES : OrderTokenType.NO;
    const orderSide = order.side === 'buy' ? OrderSide.Buy : OrderSide.Sell;

    const market = orderBookManager.getMarket(order.market_id);
    const tokenCategory = market
      ? (order.token_type === 'yes' ? market.yesCategory : market.noCategory)
      : '';

    const bookOrder: BookOrder = {
      id: '',
      marketId: order.market_id,
      maker: order.maker,
      makerPk: order.maker_pk ? hexToBin(order.maker_pk) : new Uint8Array(33),
      side: orderSide,
      tokenCategory,
      tokenType,
      amount: stringToBigInt(order.amount),
      price: stringToBigInt(order.price),
      nonce: stringToBigInt(order.nonce),
      expiry: BigInt(order.expiry),
      signature: order.signature ? hexToBin(order.signature) : new Uint8Array(0),
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(order.created_at),
      lockTxid,
      lockVout,
      covenantAddress,
      covenantType: effectiveCovenantType,
      makerPkh,
      covenantPrice: order.price,
      covenantTokenCategory,
    };

    const result = orderBookManager.submitOrder(order.market_id, bookOrder);

    // Run secondary matching first (BUY vs SELL on same token)
    // Wrapped in try/catch so cross-book matching still runs if this fails
    let executedSecondaryMatches: db.DbSecondaryMatch[] = [];
    try {
      executedSecondaryMatches = await runSecondaryMatching(
        order.market_id, order.side, order.token_type,
      );
      if (executedSecondaryMatches.length > 0) {
        console.log(`[Orders] Secondary matching completed: ${executedSecondaryMatches.length} fill(s)`);
      }
    } catch (err: any) {
      console.error('[Orders] Secondary matching failed, continuing to cross-book:', err.message);
    }

    // Run cross-book matching (completely unchanged)
    const executedDbMatches = await runCrossBookMatching(order.market_id, order.side);

    // Broadcast updates
    broadcastOrderBookUpdate(order.market_id, tokenType);

    // Determine final order status considering both secondary and cross-book matches
    let finalStatus: string = 'open';
    if (executedSecondaryMatches.length > 0 || executedDbMatches.length > 0) {
      // Re-read order from DB to get updated filled_amount
      const updatedOrder = await db.getOrder(intentId);
      if (updatedOrder) {
        const filledAmount = BigInt(updatedOrder.filled_amount);
        const totalAmount = BigInt(updatedOrder.amount);
        finalStatus = filledAmount >= totalAmount ? 'filled' : 'partial';
      } else {
        finalStatus = 'partial';
      }
    }

    const response = {
      orderId: intentId,
      status: finalStatus,
      mintingMatches: executedDbMatches.length > 0 ? executedDbMatches.map(m => ({
        yesOrderId: m.yesOrder.id,
        noOrderId: m.noOrder.id,
        matchAmount: bigIntToString(m.matchAmount),
        yesMusdAmount: bigIntToString(m.yesMusdAmount),
        noMusdAmount: bigIntToString(m.noMusdAmount),
      })) : undefined,
      secondaryMatches: executedSecondaryMatches.length > 0 ? executedSecondaryMatches.map(m => ({
        buyOrderId: m.buyOrder.id,
        sellOrderId: m.sellOrder.id,
        matchAmount: bigIntToString(m.matchAmount),
        musdAmount: bigIntToString(m.musdAmount),
        executionPrice: bigIntToString(m.executionPrice),
      })) : undefined,
    };

    return c.json(response);
  } catch (err: any) {
    console.error('[OrderBook] Confirm intent error:', err);
    return c.json({
      code: 'CONFIRM_FAILED',
      message: err.message,
    }, 400);
  }
});

/**
 * GET /orders/history - Get historical orders for a maker from MongoDB
 */
orderRoutes.get('/history', async (c) => {
  const maker = c.req.query('maker');
  const marketId = c.req.query('marketId');
  const statusFilter = c.req.query('status') as 'filled' | 'partial' | 'cancelled' | 'expired' | 'all' | undefined;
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
      const expired = await db.getOrdersByMaker(maker, 'expired');
      orders = [...filled, ...partial, ...cancelled, ...expired];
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
        // Intent fields (for orphan recovery)
        intentFeeType: o.intent_fee_type,
        intentRequiredMusd: o.intent_required_musd,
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
