/**
 * Distribution Helper
 *
 * Handles cross-book distribution for pre-minted token markets.
 */

import { MintingMatch } from '../OrderBook.js';
import { COORDINATOR_URL } from '../state.js';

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
