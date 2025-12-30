/**
 * Matching Helper
 *
 * Functions for finding complementary order matches and processing partial fills.
 */

import { OrderTokenType } from '../../sdk/types.js';
import type { BookOrder } from '../types.js';

// =============================================================================
// Type Definitions
// =============================================================================

export interface ComplementaryMatchResult {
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

export interface ResidualOrder {
  originalId: string;
  tokenType: OrderTokenType;
  remainingAmount: bigint;
  filledAmount: bigint;
}

// =============================================================================
// Matching Functions
// =============================================================================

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
 * - YES executes at $0.65 (their limit)
 * - NO executes at $0.35 (gets $0.05 improvement!)
 *
 * Returns the best match (highest total liquidity) if multiple price pairs exist
 */
export function findComplementaryMatch(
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
export function processPartialFills(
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
