/**
 * Orphaned Covenant Recovery (DB-based)
 *
 * Checks for orphaned covenant UTXOs by querying expired intents from the DB.
 *
 * The intent flow guarantees a DB record exists BEFORE any covenant is locked:
 *   POST /orders/intent → DB record (status='intent')
 *   Lock covenant on-chain
 *   PUT /orders/intent/:id/confirm → DB updated (status='open')
 *
 * If the browser crashes between lock and confirm, the intent expires and is
 * marked status='expired'. From the intent's stored params (maker, marketId,
 * side, tokenType, price), we can reconstruct the exact covenant address and
 * check for a UTXO — only 1 Electrum call per expired intent.
 */

import { Contract, ElectrumNetworkProvider } from 'cashscript';
import {
  cashAddressToLockingBytecode,
  binToHex,
  hexToBin,
} from '@bitauth/libauth';
import BuyOrderArtifact from '../../artifacts/BuyOrder.json';
import SellOrderArtifact from '../../artifacts/SellOrder.json';
// NOTE: Do NOT import from ../config/musd.js — it uses Node.js 'fs' module
// which crashes in the browser (Vite externalizes it). Instead we fetch the
// MUSD category from the coordinator API via frontendMintingOrderService.
import { getMusdCategory } from './frontendMintingOrderService';
import { getCoordinatorPkhBytes } from '../config/coordinator.js';
import { getFeeWalletPkhBytes } from '../config/feeWallet.js';
import { TRADING_FEES } from '../config/fees.js';
import { listMarkets, type StoredMarket } from './coordinatorApi';
import { getExpiredIntents, type ExpiredIntent } from './orderBookApi';

// =============================================================================
// Types
// =============================================================================

export interface ScannedCovenant {
  lockTxid: string;
  lockVout: number;
  covenantAddress: string;
  covenantType: 'buy' | 'sell';
  tokenType: 'YES' | 'NO';
  marketId: string;
  marketQuestion?: string;
  pricePerToken: string;
  amount: string;
  musdLocked?: string;
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh?: string;
    makerMusdPkh?: string;
    musdCategory: string;
    coordinatorPkh: string;
  };
  timestamp: number;
  intentId?: string;
}

export interface ScanProgress {
  phase: 'fetching-intents' | 'checking-utxos' | 'done';
  current: number;
  total: number;
  message: string;
}

// =============================================================================
// Helpers
// =============================================================================

function reverseHex(hex: string): string {
  return hex.match(/../g)!.reverse().join('');
}

/**
 * Extract PKH (20 bytes) from a CashAddress.
 */
function pkhFromAddress(address: string): Uint8Array | null {
  const lockResult = cashAddressToLockingBytecode(address);
  if (typeof lockResult === 'string') return null;
  // P2PKH lockingBytecode: OP_DUP OP_HASH160 <20> <pkh> OP_EQUALVERIFY OP_CHECKSIG
  if (lockResult.bytecode.length === 25) {
    return lockResult.bytecode.slice(3, 23);
  }
  return null;
}

/**
 * Reconstruct the covenant contract address from an expired intent's params.
 */
function reconstructCovenantAddress(
  intent: ExpiredIntent,
  market: StoredMarket,
  makerPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
  coordinatorPkh: Uint8Array,
  feeRecipientPkh: Uint8Array,
  provider: ElectrumNetworkProvider,
): { address: string; covenantType: 'buy' | 'sell'; tokenType: 'YES' | 'NO'; tokenCategoryLE: string; coordinatorPkhHex: string; musdCategoryHex: string } | null {
  // Determine token category from intent's tokenType + market data
  const normalizedTokenType = intent.tokenType.toLowerCase();
  const categoryTxid = normalizedTokenType === 'yes' ? market.yesCategoryTxid : market.noCategoryTxid;
  if (!categoryTxid) return null;

  const tokenCategoryLE = reverseHex(categoryTxid);
  const tokenCategoryBytes = hexToBin(tokenCategoryLE);

  // Determine covenant type from intent's side
  const covenantType: 'buy' | 'sell' = intent.side.toLowerCase() === 'buy' ? 'buy' : 'sell';
  const tokenType: 'YES' | 'NO' = normalizedTokenType === 'yes' ? 'YES' : 'NO';

  const coordinatorPkhHex = market.walletPublicKeyHash || binToHex(coordinatorPkh);
  const effectiveCoordinatorPkh = market.walletPublicKeyHash
    ? hexToBin(market.walletPublicKeyHash)
    : coordinatorPkh;

  const pricePerToken = BigInt(intent.price);
  const makerFeeBps = BigInt(TRADING_FEES.makerFeeBps);
  const takerFeeBps = BigInt(TRADING_FEES.takerFeeBps);

  const artifact = covenantType === 'buy' ? BuyOrderArtifact : SellOrderArtifact;

  try {
    const contract = new Contract(
      artifact,
      [makerPkh, tokenCategoryBytes, pricePerToken, makerPkh, musdCategoryBytes, effectiveCoordinatorPkh, feeRecipientPkh, makerFeeBps, takerFeeBps],
      { provider },
    );

    return {
      address: contract.tokenAddress,
      covenantType,
      tokenType,
      tokenCategoryLE,
      coordinatorPkhHex,
      musdCategoryHex: binToHex(musdCategoryBytes),
    };
  } catch (err) {
    console.error(`[CovenantRecovery] Failed to reconstruct covenant for intent ${intent.id}:`, err);
    return null;
  }
}

// =============================================================================
// Public API
// =============================================================================

/**
 * Check expired intents from the DB for orphaned covenants.
 *
 * For each expired intent, reconstructs the covenant address and checks
 * if a UTXO still exists there. Much faster and more reliable than the
 * brute-force on-chain scanner (~3 Electrum calls vs 200+).
 *
 * Works across devices — data is server-side in MongoDB.
 */
export async function checkExpiredIntentsForOrphans(
  userAddress: string,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScannedCovenant[]> {
  onProgress?.({ phase: 'fetching-intents', current: 0, total: 0, message: 'Checking for expired intents...' });

  // 1. Fetch expired intents from DB
  const intents = await getExpiredIntents(userAddress);
  if (intents.length === 0) {
    onProgress?.({ phase: 'done', current: 0, total: 0, message: 'No expired intents found' });
    return [];
  }

  console.log(`[CovenantRecovery] Found ${intents.length} expired intent(s) for ${userAddress}`);

  // 2. Extract user's PKH
  const makerPkh = pkhFromAddress(userAddress);
  if (!makerPkh) {
    console.error('[CovenantRecovery] Failed to extract PKH from address');
    return [];
  }
  const makerPkhHex = binToHex(makerPkh);

  // 3. Fetch shared data (1 API call + config lookups)
  const [musdCategoryTxid, markets] = await Promise.all([
    getMusdCategory(),
    listMarkets(),
  ]);
  const musdCategoryLE = reverseHex(musdCategoryTxid);
  const musdCategoryBytes = hexToBin(musdCategoryLE);
  const feeRecipientPkh = getFeeWalletPkhBytes();
  const globalCoordinatorPkh = getCoordinatorPkhBytes();

  // 4. For each intent, reconstruct covenant and check UTXO
  const provider = new ElectrumNetworkProvider('chipnet');
  const results: ScannedCovenant[] = [];

  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i];
    onProgress?.({
      phase: 'checking-utxos',
      current: i + 1,
      total: intents.length,
      message: `Checking intent ${i + 1}/${intents.length}...`,
    });

    const market = markets.find(m => m.id === intent.marketId);
    if (!market) {
      console.warn(`[CovenantRecovery] Market ${intent.marketId} not found for intent ${intent.id}`);
      continue;
    }

    const reconstructed = reconstructCovenantAddress(
      intent, market, makerPkh, musdCategoryBytes,
      globalCoordinatorPkh, feeRecipientPkh, provider,
    );
    if (!reconstructed) continue;

    try {
      const utxos = await provider.getUtxos(reconstructed.address);
      if (utxos.length === 0) {
        console.log(`[CovenantRecovery] No UTXO at ${reconstructed.address} — intent ${intent.id} was never locked or already spent`);
        continue;
      }

      // Found UTXO(s) at the covenant address — this is an orphaned covenant
      for (const utxo of utxos) {
        let amount = intent.amount;
        let musdLocked: string | undefined;

        if (utxo.token?.amount) {
          const utxoAmount = utxo.token.amount.toString();
          if (reconstructed.covenantType === 'buy') {
            musdLocked = utxoAmount;
          } else {
            amount = utxoAmount;
          }
        }

        results.push({
          lockTxid: utxo.txid,
          lockVout: utxo.vout,
          covenantAddress: reconstructed.address,
          covenantType: reconstructed.covenantType,
          tokenType: reconstructed.tokenType,
          marketId: intent.marketId,
          marketQuestion: market.question,
          pricePerToken: intent.price,
          amount,
          musdLocked,
          covenantParams: {
            makerPkh: makerPkhHex,
            tokenCategory: reconstructed.tokenCategoryLE,
            pricePerToken: intent.price,
            ...(reconstructed.covenantType === 'buy'
              ? { makerTokenPkh: makerPkhHex }
              : { makerMusdPkh: makerPkhHex }),
            musdCategory: reconstructed.musdCategoryHex,
            coordinatorPkh: reconstructed.coordinatorPkhHex,
          },
          timestamp: Date.now(),
          intentId: intent.id,
        });
      }
    } catch (err) {
      console.warn(`[CovenantRecovery] Failed to check UTXO for intent ${intent.id}:`, err);
      continue;
    }
  }

  onProgress?.({ phase: 'done', current: results.length, total: results.length, message: `Found ${results.length} orphaned covenant(s)` });
  console.log(`[CovenantRecovery] Recovery check complete: ${results.length} orphaned covenant(s) found`);

  return results;
}

/**
 * @deprecated Use checkExpiredIntentsForOrphans() instead.
 * Kept for backward compatibility with existing Portfolio.tsx imports.
 */
export const scanForOrphanedCovenants = checkExpiredIntentsForOrphans;
