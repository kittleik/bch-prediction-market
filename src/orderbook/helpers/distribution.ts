/**
 * Distribution Helper
 *
 * Handles cross-book distribution for pre-minted token markets.
 *
 * Fee Model:
 * - Maker fee: 0.5% (50 bps) - paid by order that was placed first
 * - Taker fee: 1.5% (150 bps) - paid by order that matched immediately
 * - Fees are collected on-chain via covenant fee output
 * - Redemption is FREE (winners receive full $1.00 per share)
 */

import { MintingMatch } from '../OrderBook.js';
import { COORDINATOR_URL } from '../state.js';
import { type DbMintingMatch, getMarket } from '../../db/index.js';
import { calculateMakerFee, calculateTakerFee } from '../../config/fees.js';

/**
 * Execute a distribution match via the coordinator
 *
 * This distributes pre-minted YES + NO tokens from coordinator to buyers.
 * The coordinator holds 1B of each token type and transfers on match.
 *
 * Fee Model:
 * - Maker fee: 0.5% - paid by order placed first (provides liquidity)
 * - Taker fee: 1.5% - paid by order that matched (removes liquidity)
 * - Fees enforced on-chain via covenant fee output
 */
export async function executeDistribution(
  marketId: string,
  match: MintingMatch,
): Promise<DistributionResult> {
  console.log(`[Distribution] Executing cross-book distribution for market ${marketId}`);
  console.log(`[Distribution]   Match amount: ${match.matchAmount} tokens`);
  console.log(`[Distribution]   YES buyer: ${match.yesOrder.maker}`);
  console.log(`[Distribution]   NO buyer: ${match.noOrder.maker}`);

  // Calculate fees based on maker/taker status
  // The order placed first is the maker, the one that matched is the taker
  const yesFee = match.yesMakerOrTaker === 'maker'
    ? calculateMakerFee(match.yesMusdAmount)
    : calculateTakerFee(match.yesMusdAmount);
  const noFee = match.noMakerOrTaker === 'maker'
    ? calculateMakerFee(match.noMusdAmount)
    : calculateTakerFee(match.noMusdAmount);
  const totalFees = yesFee + noFee;

  console.log(`[Distribution]   YES MUSD: ${match.yesMusdAmount} (${match.yesMakerOrTaker} fee: ${yesFee})`);
  console.log(`[Distribution]   NO MUSD:  ${match.noMusdAmount} (${match.noMakerOrTaker} fee: ${noFee})`);
  console.log(`[Distribution]   Total fees: ${totalFees} raw MUSD`);

  // Build covenant info if orders have covenants locked
  // Include orderId so coordinator can notify orderbook after partial fills
  // Include tokenCategory for accurate covenant reconstruction
  const yesCovenant = match.yesOrder.covenantAddress ? {
    lockTxid: match.yesOrder.lockTxid,
    lockVout: match.yesOrder.lockVout,
    address: match.yesOrder.covenantAddress,
    makerPkh: match.yesOrder.makerPkh,
    price: match.yesOrder.covenantPrice,
    orderId: match.yesOrder.id,
    tokenCategory: match.yesOrder.covenantTokenCategory,
  } : undefined;

  const noCovenant = match.noOrder.covenantAddress ? {
    lockTxid: match.noOrder.lockTxid,
    lockVout: match.noOrder.lockVout,
    address: match.noOrder.covenantAddress,
    makerPkh: match.noOrder.makerPkh,
    price: match.noOrder.covenantPrice,
    orderId: match.noOrder.id,
    tokenCategory: match.noOrder.covenantTokenCategory,
  } : undefined;

  if (yesCovenant) {
    console.log(`[Distribution]   YES covenant: ${yesCovenant.lockTxid}:${yesCovenant.lockVout}`);
  }
  if (noCovenant) {
    console.log(`[Distribution]   NO covenant: ${noCovenant.lockTxid}:${noCovenant.lockVout}`);
  }

  // Call coordinator's distribute endpoint with full amounts (no fee deduction)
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
      // Pass maker/taker status for single-fee calculation
      yesMakerOrTaker: match.yesMakerOrTaker,
      noMakerOrTaker: match.noMakerOrTaker,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Unknown error' }));
    throw new Error(`Coordinator distribution failed: ${error.message || error.error || response.statusText}`);
  }

  const result = await response.json();

  console.log(`[Distribution] Distributed ${match.matchAmount} token pairs`);
  console.log(`[Distribution]   YES TX: ${result.yesTxid}`);
  console.log(`[Distribution]   NO TX: ${result.noTxid}`);
  console.log(`[Distribution]   MUSD collected: ${Number(match.yesMusdAmount + match.noMusdAmount) / 1_000_000}`);

  return {
    yesTxid: result.yesTxid,
    noTxid: result.noTxid,
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
    yesFee,
    noFee,
    totalFees,
  };
}

/** Distribution result including fee information */
export interface DistributionResult {
  yesTxid: string;
  noTxid: string;
  yesRecipient: string;
  noRecipient: string;
  /** Fee charged to YES buyer (in MUSD raw units) */
  yesFee: bigint;
  /** Fee charged to NO buyer (in MUSD raw units) */
  noFee: bigint;
  /** Total fees collected (in MUSD raw units) */
  totalFees: bigint;
}

/**
 * Execute a distribution match via the coordinator (database-based version)
 *
 * This version accepts DbMintingMatch which uses database Order objects
 * with snake_case fields. This is the preferred method for database-first matching.
 *
 * Fee Model:
 * - Maker fee: 0.5% - paid by order placed first (provides liquidity)
 * - Taker fee: 1.5% - paid by order that matched (removes liquidity)
 * - Fees enforced on-chain via covenant fee output
 */
export async function executeDistributionFromDb(
  marketId: string,
  match: DbMintingMatch,
): Promise<DistributionResult> {
  console.log(`[Distribution] Executing cross-book distribution for market ${marketId} (DB-based)`);
  console.log(`[Distribution]   Match amount: ${match.matchAmount} tokens`);
  console.log(`[Distribution]   YES order: ${match.yesOrder.id} (filled: ${match.yesOrder.filled_amount}/${match.yesOrder.amount})`);
  console.log(`[Distribution]   NO order:  ${match.noOrder.id} (filled: ${match.noOrder.filled_amount}/${match.noOrder.amount})`);
  console.log(`[Distribution]   YES buyer: ${match.yesOrder.maker}`);
  console.log(`[Distribution]   NO buyer: ${match.noOrder.maker}`);

  // Calculate fees based on maker/taker status
  const yesFee = match.yesMakerOrTaker === 'maker'
    ? calculateMakerFee(match.yesMusdAmount)
    : calculateTakerFee(match.yesMusdAmount);
  const noFee = match.noMakerOrTaker === 'maker'
    ? calculateMakerFee(match.noMusdAmount)
    : calculateTakerFee(match.noMusdAmount);
  const totalFees = yesFee + noFee;

  console.log(`[Distribution]   YES MUSD: ${match.yesMusdAmount} (${match.yesMakerOrTaker} fee: ${yesFee})`);
  console.log(`[Distribution]   NO MUSD:  ${match.noMusdAmount} (${match.noMakerOrTaker} fee: ${noFee})`);
  console.log(`[Distribution]   Total fees: ${totalFees} raw MUSD`);

  // Fetch market to get token categories as fallback for old orders
  const market = await getMarket(marketId);
  const yesTokenCategory = match.yesOrder.covenant_token_category || market?.yes_category || null;
  const noTokenCategory = match.noOrder.covenant_token_category || market?.no_category || null;

  console.log(`[Distribution]   YES tokenCategory: ${yesTokenCategory} (from ${match.yesOrder.covenant_token_category ? 'order' : 'market'})`);
  console.log(`[Distribution]   NO tokenCategory: ${noTokenCategory} (from ${match.noOrder.covenant_token_category ? 'order' : 'market'})`);

  // Build covenant info from database Order (snake_case fields)
  const yesCovenant = match.yesOrder.covenant_address ? {
    lockTxid: match.yesOrder.lock_txid,
    lockVout: match.yesOrder.lock_vout,
    address: match.yesOrder.covenant_address,
    makerPkh: match.yesOrder.maker_pkh,
    price: match.yesOrder.price,  // Use order price for covenant
    orderId: match.yesOrder.id,
    tokenCategory: yesTokenCategory,
  } : undefined;

  const noCovenant = match.noOrder.covenant_address ? {
    lockTxid: match.noOrder.lock_txid,
    lockVout: match.noOrder.lock_vout,
    address: match.noOrder.covenant_address,
    makerPkh: match.noOrder.maker_pkh,
    price: match.noOrder.price,  // Use order price for covenant
    orderId: match.noOrder.id,
    tokenCategory: noTokenCategory,
  } : undefined;

  if (yesCovenant) {
    console.log(`[Distribution]   YES covenant: ${yesCovenant.lockTxid}:${yesCovenant.lockVout}`);
  }
  if (noCovenant) {
    console.log(`[Distribution]   NO covenant: ${noCovenant.lockTxid}:${noCovenant.lockVout}`);
  }

  // Call coordinator's distribute endpoint with full amounts (no fee deduction)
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
      // Pass maker/taker status for single-fee calculation
      yesMakerOrTaker: match.yesMakerOrTaker,
      noMakerOrTaker: match.noMakerOrTaker,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Unknown error' }));
    throw new Error(`Coordinator distribution failed: ${error.message || error.error || response.statusText}`);
  }

  const result = await response.json();

  console.log(`[Distribution] Distributed ${match.matchAmount} token pairs`);
  console.log(`[Distribution]   YES TX: ${result.yesTxid}`);
  console.log(`[Distribution]   NO TX: ${result.noTxid}`);
  console.log(`[Distribution]   MUSD collected: ${Number(match.yesMusdAmount + match.noMusdAmount) / 1_000_000}`);

  return {
    yesTxid: result.yesTxid,
    noTxid: result.noTxid,
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
    yesFee,
    noFee,
    totalFees,
  };
}
