/**
 * Covenant Locking Hook
 * 
 * React hook for locking MUSD/tokens in covenants and canceling orders.
 * 
 * Supports:
 * - MintingOrder: For pending markets (pre-activation)
 * - BuyOrder: For active markets (buy tokens with MUSD)
 * - SellOrder: For active markets (sell tokens for MUSD)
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
  TOKEN_SCALE,
} from '../services/frontendMintingOrderService';
import {
  buildLockBuyOrderTransaction,
  buildLockSellOrderTransaction,
  buildCancelActiveOrderTransaction,
  calculateMusdForBuyOrder,
  getUserTokenUtxos,
  findBestTokenUtxo,
} from '../services/frontendActiveOrderService';

// =============================================================================
// Types
// =============================================================================

/** Base params for all covenant lock operations */
export interface CovenantLockParams {
  /** Amount of tokens to buy (raw units, 100,000 = 1 share) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE (100,000,000 = $1.00) */
  pricePerToken: bigint;
  /** User's public key (33 bytes hex) - from WalletConnect sign */
  makerPublicKey: string;
}

/** Params for BuyOrder/SellOrder on active markets */
export interface ActiveOrderLockParams extends CovenantLockParams {
  /** Token category (YES or NO token category) */
  tokenCategory: string;
}

/** Result from MintingOrder lock (pending markets) */
export interface CovenantLockResult {
  /** Lock transaction ID */
  lockTxid: string;
  /** Covenant output index */
  lockVout: number;
  /** Covenant address */
  covenantAddress: string;
  /** Amount of MUSD locked */
  musdLocked: bigint;
  /** Covenant type */
  covenantType: 'minting';
  /** Contract parameters for order submission */
  covenantParams: {
    makerPkh: string;
    coordinatorPkh: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
}

/** Result from BuyOrder lock (active markets) */
export interface BuyOrderLockResult {
  /** Lock transaction ID */
  lockTxid: string;
  /** Covenant output index */
  lockVout: number;
  /** Covenant address */
  covenantAddress: string;
  /** Amount of MUSD locked */
  musdLocked: bigint;
  /** Covenant type */
  covenantType: 'buy';
  /** Contract parameters */
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
}

/** Result from SellOrder lock (active markets) */
export interface SellOrderLockResult {
  /** Lock transaction ID */
  lockTxid: string;
  /** Covenant output index */
  lockVout: number;
  /** Covenant address */
  covenantAddress: string;
  /** Amount of tokens locked */
  tokensLocked: bigint;
  /** Covenant type */
  covenantType: 'sell';
  /** Contract parameters */
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerMusdPkh: string;
    musdCategory: string;
  };
}

/** Union type for all lock results */
export type AnyLockResult = CovenantLockResult | BuyOrderLockResult | SellOrderLockResult;

export interface CovenantLockingState {
  /** Whether covenant locking is in progress */
  isLocking: boolean;
  /** Current step in the locking process */
  lockStep: 'idle' | 'building' | 'signing' | 'broadcasting' | 'confirming' | 'done' | 'error';
  /** Error message if locking failed */
  lockError: string | null;
  /** Result of successful lock */
  lockResult: AnyLockResult | null;
  
  /** User's MUSD balance (raw units) */
  musdBalance: bigint | null;
  /** Whether balance is loading */
  isLoadingBalance: boolean;
  
  // === Pending Market (MintingOrder) ===
  /** Lock MUSD in a MintingOrder covenant */
  lockMusd: (params: CovenantLockParams) => Promise<CovenantLockResult | null>;
  
  // === Active Market (BuyOrder/SellOrder) ===
  /** Lock MUSD in a BuyOrder covenant (buy tokens) */
  lockBuyOrder: (params: ActiveOrderLockParams) => Promise<BuyOrderLockResult | null>;
  /** Lock tokens in a SellOrder covenant (sell tokens) */
  lockSellOrder: (params: ActiveOrderLockParams) => Promise<SellOrderLockResult | null>;
  /** Cancel an active order and reclaim funds */
  cancelActiveOrder: (result: BuyOrderLockResult | SellOrderLockResult) => Promise<boolean>;
  
  // === Utilities ===
  /** Refresh MUSD balance */
  refreshMusdBalance: () => Promise<void>;
  /** Reset locking state */
  resetLockState: () => void;
  /** Calculate MUSD required for an order */
  getMusdRequired: (tokenAmount: bigint, pricePerToken: bigint) => bigint;
  /** Format MUSD for display */
  formatMusd: (rawAmount: bigint) => string;
  /** Format tokens for display */
  formatTokens: (rawAmount: bigint) => string;
  /** Check if user has sufficient MUSD */
  hasSufficientMusd: (tokenAmount: bigint, pricePerToken: bigint) => boolean;
  /** Check if user has sufficient tokens of a specific category */
  hasSufficientTokens: (tokenCategory: string, tokenAmount: bigint) => Promise<boolean>;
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
  const [lockResult, setLockResult] = useState<AnyLockResult | null>(null);
  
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
  
  // Format tokens for display
  const formatTokens = useCallback((rawAmount: bigint): string => {
    const whole = rawAmount / TOKEN_SCALE;
    const fraction = rawAmount % TOKEN_SCALE;
    
    if (fraction === 0n) {
      return whole.toString();
    }
    
    const fractionStr = fraction.toString().padStart(5, '0').replace(/0+$/, '');
    return `${whole}.${fractionStr}`;
  }, []);
  
  // Check if user has sufficient MUSD
  const hasSufficientMusd = useCallback((tokenAmount: bigint, pricePerToken: bigint): boolean => {
    if (musdBalance === null) return false;
    const required = calculateMusdRequired(tokenAmount, pricePerToken);
    return musdBalance >= required;
  }, [musdBalance]);
  
  // Check if user has sufficient tokens
  const hasSufficientTokens = useCallback(async (tokenCategory: string, tokenAmount: bigint): Promise<boolean> => {
    if (!wallet.isConnected || !wallet.addresses[0]) return false;
    
    const tokenAddress = wallet.addresses[0].tokenAddress || toTokenAddress(wallet.addresses[0].address);
    const tokenUtxos = await getUserTokenUtxos(provider, tokenAddress, tokenCategory);
    const totalTokens = tokenUtxos.reduce((sum, u) => sum + (u.token?.amount ?? 0n), 0n);
    
    return totalTokens >= tokenAmount;
  }, [wallet, provider]);
  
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
  
  // ==========================================================================
  // Lock MUSD in a MintingOrder covenant (Pending Markets)
  // ==========================================================================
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
      const musdRequired = calculateMusdRequired(tokenAmount, pricePerToken);
      console.log(`[CovenantLocking] Locking ${formatMusd(musdRequired)} MUSD in MintingOrder`);
      
      const [musdUtxos, bchUtxos] = await Promise.all([
        getUserMusdUtxos(provider, tokenAddress),
        getUserBchUtxos(provider, address),
      ]);
      
      const musdUtxo = findBestMusdUtxo(musdUtxos, musdRequired);
      if (!musdUtxo) {
        throw new Error(`Insufficient MUSD: need ${formatMusd(musdRequired)} MUSD`);
      }
      
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }
      
      const lockTxData = await buildLockMusdTransaction(provider, {
        tokenAmount,
        pricePerToken,
        makerPublicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        musdUtxo,
        feeUtxo,
      });
      
      setLockStep('signing');
      const signResult = await wallet.signTransaction(lockTxData.wcTransaction);
      
      if (!signResult) {
        throw new Error('Transaction signing was rejected');
      }
      
      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      const result: CovenantLockResult = {
        lockTxid: signResult.signedTransactionHash,
        lockVout: lockTxData.covenantVout,
        covenantAddress: lockTxData.covenantAddress,
        musdLocked: lockTxData.musdToLock,
        covenantType: 'minting',
        covenantParams: lockTxData.covenantParams,
      };
      
      setLockStep('done');
      setLockResult(result);
      refreshMusdBalance();
      
      return result;
    } catch (err: any) {
      console.error('[CovenantLocking] MintingOrder lock failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to lock MUSD');
      return null;
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, formatMusd, refreshMusdBalance]);
  
  // ==========================================================================
  // Lock MUSD in a BuyOrder covenant (Active Markets)
  // ==========================================================================
  const lockBuyOrder = useCallback(async (params: ActiveOrderLockParams): Promise<BuyOrderLockResult | null> => {
    const { tokenAmount, pricePerToken, makerPublicKey, tokenCategory } = params;
    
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
      const musdRequired = calculateMusdForBuyOrder(tokenAmount, pricePerToken);
      console.log(`[CovenantLocking] Locking ${formatMusd(musdRequired)} MUSD in BuyOrder`);
      
      const [musdUtxos, bchUtxos] = await Promise.all([
        getUserMusdUtxos(provider, tokenAddress),
        getUserBchUtxos(provider, address),
      ]);
      
      const musdUtxo = findBestMusdUtxo(musdUtxos, musdRequired);
      if (!musdUtxo) {
        throw new Error(`Insufficient MUSD: need ${formatMusd(musdRequired)} MUSD`);
      }
      
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }
      
      const lockTxData = await buildLockBuyOrderTransaction(provider, {
        tokenAmount,
        pricePerToken,
        tokenCategory,
        makerPublicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        musdUtxo,
        feeUtxo,
      });
      
      setLockStep('signing');
      const signResult = await wallet.signTransaction(lockTxData.wcTransaction);
      
      if (!signResult) {
        throw new Error('Transaction signing was rejected');
      }
      
      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      const result: BuyOrderLockResult = {
        lockTxid: signResult.signedTransactionHash,
        lockVout: lockTxData.covenantVout,
        covenantAddress: lockTxData.covenantAddress,
        musdLocked: lockTxData.musdToLock,
        covenantType: 'buy',
        covenantParams: lockTxData.covenantParams,
      };
      
      setLockStep('done');
      setLockResult(result);
      refreshMusdBalance();
      
      console.log(`[CovenantLocking] BuyOrder locked: ${result.lockTxid}`);
      return result;
    } catch (err: any) {
      console.error('[CovenantLocking] BuyOrder lock failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to lock MUSD in BuyOrder');
      return null;
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, formatMusd, refreshMusdBalance]);
  
  // ==========================================================================
  // Lock tokens in a SellOrder covenant (Active Markets)
  // ==========================================================================
  const lockSellOrder = useCallback(async (params: ActiveOrderLockParams): Promise<SellOrderLockResult | null> => {
    const { tokenAmount, pricePerToken, makerPublicKey, tokenCategory } = params;
    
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
      console.log(`[CovenantLocking] Locking ${formatTokens(tokenAmount)} tokens in SellOrder`);
      
      const [tokenUtxos, bchUtxos] = await Promise.all([
        getUserTokenUtxos(provider, tokenAddress, tokenCategory),
        getUserBchUtxos(provider, address),
      ]);
      
      const tokenUtxo = findBestTokenUtxo(tokenUtxos, tokenAmount);
      if (!tokenUtxo) {
        throw new Error(`Insufficient tokens: need ${formatTokens(tokenAmount)} tokens`);
      }
      
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }
      
      const lockTxData = await buildLockSellOrderTransaction(provider, {
        tokenAmount,
        pricePerToken,
        tokenCategory,
        makerPublicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        tokenUtxo,
        feeUtxo,
      });
      
      setLockStep('signing');
      const signResult = await wallet.signTransaction(lockTxData.wcTransaction);
      
      if (!signResult) {
        throw new Error('Transaction signing was rejected');
      }
      
      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      const result: SellOrderLockResult = {
        lockTxid: signResult.signedTransactionHash,
        lockVout: lockTxData.covenantVout,
        covenantAddress: lockTxData.covenantAddress,
        tokensLocked: lockTxData.tokensToLock,
        covenantType: 'sell',
        covenantParams: lockTxData.covenantParams,
      };
      
      setLockStep('done');
      setLockResult(result);
      
      console.log(`[CovenantLocking] SellOrder locked: ${result.lockTxid}`);
      return result;
    } catch (err: any) {
      console.error('[CovenantLocking] SellOrder lock failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to lock tokens in SellOrder');
      return null;
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, formatTokens, refreshMusdBalance]);
  
  // ==========================================================================
  // Cancel an active order (BuyOrder or SellOrder)
  // ==========================================================================
  const cancelActiveOrder = useCallback(async (result: BuyOrderLockResult | SellOrderLockResult): Promise<boolean> => {
    if (!wallet.isConnected || !wallet.addresses[0]) {
      setLockError('Wallet not connected');
      return false;
    }
    
    const address = wallet.addresses[0].address;
    const tokenAddress = wallet.addresses[0].tokenAddress || toTokenAddress(address);
    
    setIsLocking(true);
    setLockStep('building');
    setLockError(null);
    
    try {
      console.log(`[CovenantLocking] Cancelling ${result.covenantType} order: ${result.lockTxid}`);
      
      // Get the covenant UTXO
      const covenantUtxos = await provider.getUtxos(result.covenantAddress);
      const covenantUtxo = covenantUtxos.find(u => u.txid === result.lockTxid && u.vout === result.lockVout);
      
      if (!covenantUtxo) {
        throw new Error('Covenant UTXO not found - order may have been filled or already cancelled');
      }
      
      // Get fee UTXO
      const bchUtxos = await getUserBchUtxos(provider, address);
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }
      
      // Get maker's public key for signing
      // Note: This requires a fresh sign to get the public key
      const publicKey = wallet.addresses[0].publicKey;
      if (!publicKey) {
        throw new Error('Public key not available - please reconnect wallet');
      }
      
      const cancelTxData = await buildCancelActiveOrderTransaction(provider, {
        covenantUtxo,
        covenantType: result.covenantType,
        makerPublicKey: publicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        covenantParams: result.covenantParams,
        feeUtxo,
      });
      
      setLockStep('signing');
      const signResult = await wallet.signTransaction(cancelTxData.wcTransaction);
      
      if (!signResult) {
        throw new Error('Cancel transaction signing was rejected');
      }
      
      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      setLockStep('done');
      setLockResult(null); // Clear the result since order is cancelled
      refreshMusdBalance();
      
      console.log(`[CovenantLocking] Order cancelled: ${signResult.signedTransactionHash}`);
      return true;
    } catch (err: any) {
      console.error('[CovenantLocking] Cancel failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to cancel order');
      return false;
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, refreshMusdBalance]);
  
  return {
    isLocking,
    lockStep,
    lockError,
    lockResult,
    musdBalance,
    isLoadingBalance,
    lockMusd,
    lockBuyOrder,
    lockSellOrder,
    cancelActiveOrder,
    refreshMusdBalance,
    resetLockState,
    getMusdRequired,
    formatMusd,
    formatTokens,
    hasSufficientMusd,
    hasSufficientTokens,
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

