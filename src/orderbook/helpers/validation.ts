/**
 * Validation Helper
 *
 * Utility functions for validating covenant UTXOs and order conditions.
 */

import { getProvider } from '../state.js';
import { MUSD_CATEGORY_TXID } from '../../config/musd.js';
import { OrderSide } from '../../sdk/types.js';
import type { BookOrder } from '../types.js';

/**
 * Validate that a covenant UTXO exists on-chain
 * Returns the UTXO if found, null otherwise
 */
export async function validateCovenantUtxo(
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
): Promise<{ satoshis: bigint; token?: { category: string; amount: bigint } } | null> {
  const provider = getProvider();
  try {
    const utxos = await provider.getUtxos(covenantAddress);
    const utxo = utxos.find(u => u.txid === lockTxid && u.vout === lockVout);
    if (!utxo) {
      console.log(`[Covenant] UTXO not found: ${lockTxid}:${lockVout} at ${covenantAddress}`);
      return null;
    }
    return {
      satoshis: utxo.satoshis,
      token: utxo.token ? {
        category: utxo.token.category,
        amount: utxo.token.amount,
      } : undefined,
    };
  } catch (err: any) {
    console.error(`[Covenant] Error validating UTXO:`, err.message);
    return null;
  }
}

/**
 * Validate a MintingOrder covenant UTXO for pending market orders
 *
 * Verifies:
 * 1. UTXO exists at the covenant address
 * 2. UTXO contains MUSD tokens (correct category)
 * 3. MUSD amount is sufficient for the order (amount * price)
 *
 * @param covenantAddress - The MintingOrder covenant address
 * @param lockTxid - Transaction ID of the lock
 * @param lockVout - Output index of the lock
 * @param tokenAmount - Amount of outcome tokens being ordered
 * @param pricePerToken - Price per token in MUSD units
 * @returns Validation result with UTXO details or error
 */
export async function validateMintingOrderCovenant(
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
  tokenAmount: bigint,
  pricePerToken: bigint,
): Promise<{
  valid: boolean;
  error?: string;
  utxo?: { satoshis: bigint; musdAmount: bigint };
}> {
  const provider = getProvider();
  try {
    const utxos = await provider.getUtxos(covenantAddress);
    const utxo = utxos.find(u => u.txid === lockTxid && u.vout === lockVout);

    if (!utxo) {
      return {
        valid: false,
        error: `MintingOrder UTXO not found at ${covenantAddress}. Ensure lock TX is confirmed (${lockTxid}:${lockVout})`
      };
    }

    // Verify UTXO has MUSD tokens
    if (!utxo.token) {
      return {
        valid: false,
        error: 'MintingOrder covenant has no tokens. Expected MUSD.'
      };
    }

    // Verify correct token category (MUSD)
    if (utxo.token.category !== MUSD_CATEGORY_TXID) {
      return {
        valid: false,
        error: `MintingOrder covenant has wrong token category. Expected MUSD (${MUSD_CATEGORY_TXID}), got ${utxo.token.category}`
      };
    }

    // Calculate required MUSD: tokenAmount * pricePerToken
    // Note: pricePerToken is in MUSD base units per token base unit
    // For example: 100 tokens @ $0.60 = 100 * 600000 = 60,000,000 raw MUSD units
    const requiredMusd = tokenAmount * pricePerToken / 100_000_000n; // Convert from PRICE_SCALE to MUSD units

    if (utxo.token.amount < requiredMusd) {
      return {
        valid: false,
        error: `Insufficient MUSD locked. Order needs ${requiredMusd} raw units, covenant has ${utxo.token.amount}`
      };
    }

    console.log(`[MintingOrder] Validated: ${utxo.token.amount} MUSD locked (required: ${requiredMusd})`);

    return {
      valid: true,
      utxo: {
        satoshis: utxo.satoshis,
        musdAmount: utxo.token.amount,
      },
    };
  } catch (err: any) {
    console.error(`[MintingOrder] Error validating UTXO:`, err.message);
    return { valid: false, error: `Validation error: ${err.message}` };
  }
}

/**
 * Check if order is a covenant-locked sell order
 */
export function isCovenantSellOrder(order: BookOrder): boolean {
  return order.side === OrderSide.Sell && !!order.lockTxid && !!order.covenantAddress;
}

/**
 * Check if order is a covenant-locked buy order
 */
export function isCovenantBuyOrder(order: BookOrder): boolean {
  return order.side === OrderSide.Buy && !!order.lockTxid && !!order.covenantAddress;
}
