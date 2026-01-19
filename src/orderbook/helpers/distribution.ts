/**
 * Distribution Helper
 *
 * Handles cross-book distribution for pre-minted token markets.
 */

import { MintingMatch } from '../OrderBook.js';
import { COORDINATOR_URL } from '../state.js';
import { type DbMintingMatch, getMarket } from '../../db/index.js';

/**
 * Execute a distribution match via the coordinator
 *
 * This distributes pre-minted YES + NO tokens from coordinator to buyers.
 * The coordinator holds 1B of each token type and transfers on match.
 */
export async function executeDistribution(
  marketId: string,
  match: MintingMatch,
): Promise<{ yesTxid: string; noTxid: string; yesRecipient: string; noRecipient: string }> {
  console.log(`[Distribution] Executing cross-book distribution for market ${marketId}`);
  console.log(`[Distribution]   Match amount: ${match.matchAmount} tokens`);
  console.log(`[Distribution]   YES buyer: ${match.yesOrder.maker}`);
  console.log(`[Distribution]   NO buyer: ${match.noOrder.maker}`);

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

  // Call coordinator's distribute endpoint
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
  if (result.musdCollected) {
    console.log(`[Distribution]   MUSD collected: ${result.musdCollected}`);
  }

  return {
    yesTxid: result.yesTxid,
    noTxid: result.noTxid,
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
  };
}

/**
 * Execute a distribution match via the coordinator (database-based version)
 *
 * This version accepts DbMintingMatch which uses database Order objects
 * with snake_case fields. This is the preferred method for database-first matching.
 */
export async function executeDistributionFromDb(
  marketId: string,
  match: DbMintingMatch,
): Promise<{ yesTxid: string; noTxid: string; yesRecipient: string; noRecipient: string }> {
  console.log(`[Distribution] Executing cross-book distribution for market ${marketId} (DB-based)`);
  console.log(`[Distribution]   Match amount: ${match.matchAmount} tokens`);
  console.log(`[Distribution]   YES order: ${match.yesOrder.id} (filled: ${match.yesOrder.filled_amount}/${match.yesOrder.amount})`);
  console.log(`[Distribution]   NO order:  ${match.noOrder.id} (filled: ${match.noOrder.filled_amount}/${match.noOrder.amount})`);
  console.log(`[Distribution]   YES buyer: ${match.yesOrder.maker}`);
  console.log(`[Distribution]   NO buyer: ${match.noOrder.maker}`);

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

  // Call coordinator's distribute endpoint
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
  if (result.musdCollected) {
    console.log(`[Distribution]   MUSD collected: ${result.musdCollected}`);
  }

  return {
    yesTxid: result.yesTxid,
    noTxid: result.noTxid,
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
  };
}
