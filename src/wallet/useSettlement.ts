/**
 * BCH Prediction Market - Settlement Hook
 * 
 * Custom hook for settling matched orders via WalletConnect.
 * This handles the on-chain atomic swap when orders are matched.
 */

import { useCallback, useState } from 'react';
import { useWallet, WcTransactionObject, SignedTxObject } from './WalletContext';

// =============================================================================
// Types
// =============================================================================

export interface SettlementParams {
  matchId: string;
  buyOrder: {
    maker: string;
    signature: string;
    amount: bigint;
    price: bigint;
  };
  sellOrder: {
    maker: string;
    signature: string;
    amount: bigint;
    price: bigint;
  };
  fillAmount: bigint;
  bchAmount: bigint;
  tokenCategory: string;
}

export interface SettlementResult {
  success: boolean;
  txid?: string;
  error?: string;
}

export interface UseSettlementResult {
  settleMatch: (wcTransactionObj: WcTransactionObject, userPrompt?: string) => Promise<SignedTxObject | undefined>;
  isSettling: boolean;
  settlementError: string | null;
}

// =============================================================================
// Hook
// =============================================================================

export function useSettlement(): UseSettlementResult {
  const { isConnected, signTransaction } = useWallet();
  const [isSettling, setIsSettling] = useState(false);
  const [settlementError, setSettlementError] = useState<string | null>(null);

  const settleMatch = useCallback(async (
    wcTransactionObj: WcTransactionObject,
    userPrompt?: string
  ): Promise<SignedTxObject | undefined> => {
    if (!isConnected) {
      throw new Error('Wallet not connected');
    }

    setIsSettling(true);
    setSettlementError(null);

    try {
      // Add user prompt if provided
      const txObj: WcTransactionObject = {
        ...wcTransactionObj,
        userPrompt: userPrompt || 'Settle Prediction Market Trade',
        broadcast: true, // Broadcast after signing
      };

      console.log('[Settlement] Requesting transaction signature...');
      const result = await signTransaction(txObj);

      if (result) {
        console.log('[Settlement] Transaction signed and broadcast:', result.signedTransactionHash);
        return result;
      } else {
        throw new Error('User rejected the transaction');
      }
    } catch (error: any) {
      console.error('[Settlement] Settlement failed:', error);
      setSettlementError(error.message || 'Settlement failed');
      return undefined;
    } finally {
      setIsSettling(false);
    }
  }, [isConnected, signTransaction]);

  return {
    settleMatch,
    isSettling,
    settlementError,
  };
}

// =============================================================================
// Settlement API
// =============================================================================

const ORDER_BOOK_API = import.meta.env.VITE_ORDERBOOK_API || 'http://localhost:3000';

/**
 * Notify the order book that a settlement was completed
 */
export async function notifySettlementComplete(
  matchId: string,
  txid: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const response = await fetch(`${ORDER_BOOK_API}/settlements/${matchId}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ txid }),
    });

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || 'Failed to notify settlement' };
    }

    return { success: true };
  } catch (error: any) {
    console.error('[Settlement] Failed to notify settlement:', error);
    return { success: false, error: error.message || 'Network error' };
  }
}

/**
 * Get pending settlements for the connected wallet
 */
export async function getPendingSettlements(
  address: string
): Promise<{ success: boolean; settlements?: any[]; error?: string }> {
  try {
    const response = await fetch(
      `${ORDER_BOOK_API}/settlements/pending?address=${encodeURIComponent(address)}`
    );

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || 'Failed to get settlements' };
    }

    return { success: true, settlements: data.settlements };
  } catch (error: any) {
    console.error('[Settlement] Failed to get settlements:', error);
    return { success: false, error: error.message || 'Network error' };
  }
}

