/**
 * Covenant Locking Hook
 * 
 * React hook for locking MUSD in MintingOrder covenants and canceling orders.
 * Used by TradeForm to enable covenant-backed limit orders for pending markets.
 */

import { useState, useCallback, useMemo } from 'react';
import { ElectrumNetworkProvider, type Utxo } from 'cashscript';
import { useWallet } from './WalletContext';
import { getElectrumProvider, toTokenAddress } from './electrum';
import {
  buildLockMusdTransaction,
  calculateMusdRequired,
  getUserMusdUtxos,
  getUserBchUtxos,
  findBestMusdUtxo,
  findFeeUtxo,
  getMusdCategory,
  PRICE_SCALE,
  ONE_MUSD,
} from '../services/frontendMintingOrderService';

// =============================================================================
// Types
// =============================================================================

export interface CovenantLockParams {
  /** Amount of tokens to buy (raw units, 100,000 = 1 share) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE (100,000,000 = $1.00) */
  pricePerToken: bigint;
  /** User's public key (33 bytes hex) - from WalletConnect sign */
  makerPublicKey: string;
}

export interface CovenantLockResult {
  /** Lock transaction ID */
  lockTxid: string;
  /** Covenant output index */
  lockVout: number;
  /** Covenant address */
  covenantAddress: string;
  /** Amount of MUSD locked */
  musdLocked: bigint;
  /** Contract parameters for order submission */
  covenantParams: {
    makerPkh: string;
    coordinatorPkh: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
}

export interface CovenantLockingState {
  /** Whether covenant locking is in progress */
  isLocking: boolean;
  /** Current step in the locking process */
  lockStep: 'idle' | 'building' | 'signing' | 'broadcasting' | 'confirming' | 'done' | 'error';
  /** Error message if locking failed */
  lockError: string | null;
  /** Result of successful lock */
  lockResult: CovenantLockResult | null;
  
  /** User's MUSD balance (raw units) */
  musdBalance: bigint | null;
  /** Whether balance is loading */
  isLoadingBalance: boolean;
  
  /** Lock MUSD in a MintingOrder covenant */
  lockMusd: (params: CovenantLockParams) => Promise<CovenantLockResult | null>;
  /** Refresh MUSD balance */
  refreshMusdBalance: () => Promise<void>;
  /** Reset locking state */
  resetLockState: () => void;
  
  /** Calculate MUSD required for an order */
  getMusdRequired: (tokenAmount: bigint, pricePerToken: bigint) => bigint;
  /** Format MUSD for display */
  formatMusd: (rawAmount: bigint) => string;
  /** Check if user has sufficient MUSD */
  hasSufficientMusd: (tokenAmount: bigint, pricePerToken: bigint) => boolean;
}

// =============================================================================
// Constants
// =============================================================================

/** Minimum BCH for fee UTXO */
const MIN_FEE_BCH = 5000n;

// =============================================================================
// Hook
// =============================================================================

export function useCovenantLocking(): CovenantLockingState {
  const wallet = useWallet();
  
  // State
  const [isLocking, setIsLocking] = useState(false);
  const [lockStep, setLockStep] = useState<CovenantLockingState['lockStep']>('idle');
  const [lockError, setLockError] = useState<string | null>(null);
  const [lockResult, setLockResult] = useState<CovenantLockResult | null>(null);
  
  // Use MUSD balance from wallet context (single source of truth)
  const musdBalance = wallet.musdBalance;
  const isLoadingBalance = wallet.isLoadingMusdBalance;
  
  // Provider (singleton)
  const provider = useMemo(() => getElectrumProvider(), []);
  
  // Calculate MUSD required for an order
  const getMusdRequired = useCallback((tokenAmount: bigint, pricePerToken: bigint): bigint => {
    return calculateMusdRequired(tokenAmount, pricePerToken);
  }, []);
  
  // Format MUSD for display
  const formatMusd = useCallback((rawAmount: bigint): string => {
    const whole = rawAmount / ONE_MUSD;
    const fraction = rawAmount % ONE_MUSD;
    
    if (fraction === 0n) {
      return whole.toString();
    }
    
    const fractionStr = fraction.toString().padStart(6, '0').replace(/0+$/, '');
    return `${whole}.${fractionStr}`;
  }, []);
  
  // Check if user has sufficient MUSD
  const hasSufficientMusd = useCallback((tokenAmount: bigint, pricePerToken: bigint): boolean => {
    if (musdBalance === null) return false;
    const required = calculateMusdRequired(tokenAmount, pricePerToken);
    return musdBalance >= required;
  }, [musdBalance]);
  
  // Refresh MUSD balance (delegates to wallet context)
  const refreshMusdBalance = useCallback(async () => {
    await wallet.refreshMusdBalance();
  }, [wallet]);
  
  // Reset locking state
  const resetLockState = useCallback(() => {
    setIsLocking(false);
    setLockStep('idle');
    setLockError(null);
    setLockResult(null);
  }, []);
  
  // Lock MUSD in a MintingOrder covenant
  const lockMusd = useCallback(async (params: CovenantLockParams): Promise<CovenantLockResult | null> => {
    const { tokenAmount, pricePerToken, makerPublicKey } = params;
    
    if (!wallet.isConnected || !wallet.addresses[0]) {
      setLockError('Wallet not connected');
      return null;
    }
    
    const address = wallet.addresses[0].address;
    const tokenAddress = wallet.addresses[0].tokenAddress || toTokenAddress(address);
    
    setIsLocking(true);
    setLockStep('building');
    setLockError(null);
    setLockResult(null);
    
    try {
      // Calculate required MUSD
      const musdRequired = calculateMusdRequired(tokenAmount, pricePerToken);
      console.log(`[CovenantLocking] Locking ${formatMusd(musdRequired)} MUSD`);
      
      // Get user's UTXOs
      console.log('[CovenantLocking] Fetching UTXOs...');
      const [musdUtxos, bchUtxos] = await Promise.all([
        getUserMusdUtxos(provider, tokenAddress),
        getUserBchUtxos(provider, address),
      ]);
      
      console.log(`[CovenantLocking] Found ${musdUtxos.length} MUSD UTXOs, ${bchUtxos.length} BCH UTXOs`);
      
      // Find best MUSD UTXO
      const musdUtxo = findBestMusdUtxo(musdUtxos, musdRequired);
      if (!musdUtxo) {
        throw new Error(`Insufficient MUSD: need ${formatMusd(musdRequired)} MUSD`);
      }
      
      // Find fee UTXO
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }
      
      console.log('[CovenantLocking] Building transaction...');
      console.log(`  MUSD UTXO: ${musdUtxo.txid}:${musdUtxo.vout} (${formatMusd(musdUtxo.token!.amount)} MUSD)`);
      console.log(`  Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout} (${feeUtxo.satoshis} sats)`);
      
      // Build the lock transaction
      const lockTxData = await buildLockMusdTransaction(provider, {
        tokenAmount,
        pricePerToken,
        makerPublicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        musdUtxo,
        feeUtxo,
      });
      
      console.log('[CovenantLocking] Transaction built');
      console.log(`  Covenant address: ${lockTxData.covenantAddress}`);
      console.log(`  MUSD to lock: ${formatMusd(lockTxData.musdToLock)}`);
      
      // Sign the transaction via WalletConnect
      setLockStep('signing');
      console.log('[CovenantLocking] Requesting wallet signature...');
      
      const signResult = await wallet.signTransaction(lockTxData.wcTransaction);
      
      if (!signResult) {
        throw new Error('Transaction signing was rejected');
      }
      
      console.log('[CovenantLocking] Transaction signed');
      
      // If broadcast was set to true, WalletConnect should have broadcast it
      // The signedTransactionHash should be the txid
      setLockStep('broadcasting');
      
      // Wait for confirmation
      setLockStep('confirming');
      console.log(`[CovenantLocking] Waiting for confirmation... txid: ${signResult.signedTransactionHash}`);
      
      // Brief delay to allow propagation
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Build result
      const result: CovenantLockResult = {
        lockTxid: signResult.signedTransactionHash,
        lockVout: lockTxData.covenantVout,
        covenantAddress: lockTxData.covenantAddress,
        musdLocked: lockTxData.musdToLock,
        covenantParams: lockTxData.covenantParams,
      };
      
      setLockStep('done');
      setLockResult(result);
      
      console.log('[CovenantLocking] Lock complete!');
      console.log(`  TXID: ${result.lockTxid}`);
      console.log(`  Covenant: ${result.covenantAddress}`);
      
      // Refresh MUSD balance
      refreshMusdBalance();
      
      return result;
    } catch (err: any) {
      console.error('[CovenantLocking] Lock failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to lock MUSD');
      return null;
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, formatMusd, refreshMusdBalance]);
  
  return {
    isLocking,
    lockStep,
    lockError,
    lockResult,
    musdBalance,
    isLoadingBalance,
    lockMusd,
    refreshMusdBalance,
    resetLockState,
    getMusdRequired,
    formatMusd,
    hasSufficientMusd,
  };
}

// =============================================================================
// Helper Components
// =============================================================================

/**
 * Lock step descriptions for UI
 */
export const LOCK_STEP_LABELS: Record<CovenantLockingState['lockStep'], string> = {
  idle: 'Ready',
  building: 'Building transaction...',
  signing: 'Waiting for wallet approval...',
  broadcasting: 'Broadcasting...',
  confirming: 'Confirming...',
  done: 'Complete!',
  error: 'Failed',
};

