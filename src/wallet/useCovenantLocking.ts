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
import { cashAddressToLockingBytecode, binToHex, hexToBin, hash160, decodeTransaction, sha256 } from '@bitauth/libauth';
import { useWallet } from './WalletContext';
import { getElectrumProvider, toTokenAddress } from './electrum';
import { recordCovenantCancel, type FillableOrder } from '../services/orderBookApi';
import type { PendingCovenant } from '../services/pendingCovenantStore';
import { cancelCovenantOrder, getCoordinatorConfig } from '../services/coordinatorApi';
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
  /** Market-specific coordinator PKH (for MarketManager architecture) */
  coordinatorPkh?: string;
  /** Fee type for BuyOrder: 'maker' (0.5%) or 'taker' (1.5%). Determined by pre-flight check. */
  feeType?: 'maker' | 'taker';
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
    coordinatorPkh: string;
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
    coordinatorPkh: string;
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
  /** Cancel an order from API data via coordinator */
  cancelOrderFromApi: (order: FillableOrder, tokenCategory: string, marketId?: string, marketCoordinatorPkh?: string) => Promise<{ success: boolean; txid?: string }>;
  /** Cancel an order using user signing - preferred, user pays BCH fee (~800 sats), no coordinator involvement */
  cancelOrderUserSigned: (order: FillableOrder, tokenCategory: string, marketCoordinatorPkh?: string) => Promise<{ success: boolean; txid?: string }>;
  /** Cancel an orphaned covenant (locked on-chain but never submitted to orderbook) */
  cancelOrphanedCovenant: (covenant: PendingCovenant) => Promise<{ success: boolean; txid?: string }>;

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
// Helpers
// =============================================================================

/**
 * Extract compressed public key from a P2PKH input in a raw transaction.
 * P2PKH unlocking bytecode: <push sig_len> <sig> <push 0x21> <33-byte compressed pubkey>
 * Verifies the extracted key hashes to the expected address.
 */
function extractPublicKeyFromP2PKH(rawTxHex: string, expectedAddress: string): string | null {
  const txBin = hexToBin(rawTxHex);
  const decoded = decodeTransaction(txBin);
  if (typeof decoded === 'string') {
    console.error('[extractPubKey] Failed to decode TX:', decoded);
    return null;
  }

  // Extract expected PKH from address
  const lockResult = cashAddressToLockingBytecode(expectedAddress);
  if (typeof lockResult === 'string') {
    console.error('[extractPubKey] Failed to parse address:', lockResult);
    return null;
  }
  const expectedPkh = binToHex(lockResult.bytecode.slice(3, 23));
  console.log(`[extractPubKey] Looking for PKH ${expectedPkh} in ${decoded.inputs.length} inputs`);

  for (let i = 0; i < decoded.inputs.length; i++) {
    const script = decoded.inputs[i].unlockingBytecode;
    console.log(`[extractPubKey] Input ${i}: unlockingBytecode length=${script.length}, hex=${binToHex(script).substring(0, 40)}...`);
    if (script.length < 34) { console.log(`[extractPubKey] Input ${i}: too short`); continue; }
    // Last 33 bytes should be the compressed pubkey, preceded by push opcode 0x21
    const pushByte = script[script.length - 33 - 1];
    if (pushByte !== 0x21) { console.log(`[extractPubKey] Input ${i}: push byte=${pushByte.toString(16)}, expected 0x21`); continue; }
    const pubkeyBytes = script.slice(script.length - 33);
    if (pubkeyBytes[0] !== 0x02 && pubkeyBytes[0] !== 0x03) { console.log(`[extractPubKey] Input ${i}: not a compressed pubkey (first byte ${pubkeyBytes[0].toString(16)})`); continue; }
    // Verify pubkey hashes to expected address
    const pkh = hash160(pubkeyBytes);
    const pkhHex = binToHex(pkh);
    console.log(`[extractPubKey] Input ${i}: found pubkey, PKH=${pkhHex}, expected=${expectedPkh}`);
    if (pkhHex === expectedPkh) {
      return binToHex(pubkeyBytes);
    }
  }
  return null;
}

/**
 * Search the user's address transaction history for their public key.
 * Falls back to this when order.lockTxid doesn't contain the user's key
 * (e.g., after partial fills where lockTxid points to a coordinator TX).
 */
async function extractPublicKeyFromHistory(
  provider: ElectrumNetworkProvider,
  address: string,
): Promise<string | null> {
  const lockResult = cashAddressToLockingBytecode(address);
  if (typeof lockResult === 'string') return null;
  // Electrum scripthash: sha256(lockingBytecode) reversed
  const scriptHash = sha256.hash(lockResult.bytecode);
  const scriptHashHex = binToHex(scriptHash.reverse());

  const history = await provider.performRequest(
    'blockchain.scripthash.get_history',
    scriptHashHex,
  ) as Array<{ tx_hash: string; height: number }>;

  if (!history || history.length === 0) return null;
  console.log(`[extractPubKey] Searching ${history.length} TXs in address history`);

  // Try most recent TXs first (more likely to succeed quickly)
  for (const entry of [...history].reverse().slice(0, 10)) {
    try {
      const rawTx = await provider.getRawTransaction(entry.tx_hash);
      const pubkey = extractPublicKeyFromP2PKH(rawTx, address);
      if (pubkey) return pubkey;
    } catch {
      continue;
    }
  }
  return null;
}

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
    const { tokenAmount, pricePerToken, makerPublicKey, tokenCategory, coordinatorPkh: marketCoordinatorPkh, feeType = 'taker' } = params;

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
      const musdRequired = calculateMusdForBuyOrder(tokenAmount, pricePerToken, feeType);
      console.log(`[CovenantLocking] Locking ${formatMusd(musdRequired)} MUSD in BuyOrder (fee type: ${feeType})`);

      // Fetch UTXOs (and coordinator config only if no market-specific PKH provided)
      const [musdUtxos, bchUtxos, coordConfig] = await Promise.all([
        getUserMusdUtxos(provider, tokenAddress),
        getUserBchUtxos(provider, address),
        marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
      ]);

      // Use market-specific PKH if provided, otherwise fall back to global config
      const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
      if (!effectiveCoordinatorPkh) {
        throw new Error('Could not determine coordinator PKH');
      }
      console.log(`[CovenantLocking] Using coordinatorPkh: ${effectiveCoordinatorPkh} (market-specific: ${!!marketCoordinatorPkh})`);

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
        coordinatorPkh: effectiveCoordinatorPkh,
        feeType,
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
    const { tokenAmount, pricePerToken, makerPublicKey, tokenCategory, coordinatorPkh: marketCoordinatorPkh } = params;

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

      // Fetch UTXOs (and coordinator config only if no market-specific PKH provided)
      const [tokenUtxos, bchUtxos, coordConfig] = await Promise.all([
        getUserTokenUtxos(provider, tokenAddress, tokenCategory),
        getUserBchUtxos(provider, address),
        marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
      ]);

      // Use market-specific PKH if provided, otherwise fall back to global config
      const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
      if (!effectiveCoordinatorPkh) {
        throw new Error('Could not determine coordinator PKH');
      }
      console.log(`[CovenantLocking] Using coordinatorPkh: ${effectiveCoordinatorPkh} (market-specific: ${!!marketCoordinatorPkh})`);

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
        coordinatorPkh: effectiveCoordinatorPkh,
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
      console.log('[CovenantLocking] Step 1: Getting wallet signature...');
      const signResult = await wallet.signTransaction(cancelTxData.wcTransaction);

      if (!signResult) {
        throw new Error('Cancel transaction signing was rejected');
      }

      // Signed TX already has correct unlocking bytecode — Cashonize replaced
      // sig/pubkey placeholders in-place, preserving function selector + redeemScript push
      setLockStep('broadcasting');
      console.log('[CovenantLocking] Step 2: Broadcasting signed transaction...');

      const txid = await provider.sendRawTransaction(signResult.signedTransaction);
      console.log('[CovenantLocking] Broadcast successful, txid:', txid);

      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));

      setLockStep('done');
      setLockResult(null); // Clear the result since order is cancelled
      refreshMusdBalance();

      console.log(`[CovenantLocking] Order cancelled: ${txid}`);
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

  // ==========================================================================
  // Cancel an order from API data (FillableOrder)
  // Uses the coordinator's coordinatorCancel() function
  // ==========================================================================
  const cancelOrderFromApi = useCallback(async (
    order: FillableOrder,
    tokenCategory: string,
    marketId?: string,
    marketCoordinatorPkh?: string,
  ): Promise<{ success: boolean; txid?: string }> => {
    if (!wallet.isConnected || !wallet.addresses[0]) {
      setLockError('Wallet not connected');
      return { success: false };
    }

    const address = wallet.addresses[0].address;

    setIsLocking(true);
    setLockStep('building');
    setLockError(null);

    try {
      console.log(`[CovenantLocking] Cancelling ${order.covenantType} order via coordinator: ${order.orderId}`);
      console.log(`[CovenantLocking] Order details:`, {
        maker: order.maker,
        covenantAddress: order.covenantAddress,
        lockTxid: order.lockTxid,
        lockVout: order.lockVout,
        tokenCategory,
      });

      // Verify the user is the maker
      if (order.maker !== address && order.maker !== toTokenAddress(address)) {
        throw new Error('You can only cancel your own orders');
      }

      // Derive makerPkh from the maker address
      const makerLockingResult = cashAddressToLockingBytecode(order.maker);
      if (typeof makerLockingResult === 'string') {
        throw new Error(`Invalid maker address: ${makerLockingResult}`);
      }
      // Extract PKH from locking bytecode (skip OP_DUP OP_HASH160 <push 20> prefix and OP_EQUALVERIFY OP_CHECKSIG suffix)
      const makerPkh = binToHex(makerLockingResult.bytecode.slice(3, 23));

      // Get MUSD category and coordinator config (skip config fetch if market-specific PKH provided)
      const [musdCategoryTxid, coordConfig] = await Promise.all([
        getMusdCategory(),
        marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
      ]);

      // Use market-specific PKH if provided, otherwise fall back to global config
      const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
      if (!effectiveCoordinatorPkh) {
        throw new Error('Could not determine coordinator PKH for cancel');
      }

      // Helper to convert category from txid (BE) to bytes (LE) format
      const reverseHex = (hex: string): string => hex.match(/../g)!.reverse().join('');

      // Convert categories from BE txid to LE bytes format
      const tokenCategoryLE = reverseHex(tokenCategory);
      const musdCategoryLE = reverseHex(musdCategoryTxid);

      console.log('[CovenantLocking] Category conversion:');
      console.log(`  tokenCategory (BE): ${tokenCategory}`);
      console.log(`  tokenCategory (LE): ${tokenCategoryLE}`);
      console.log(`  musdCategory (BE): ${musdCategoryTxid}`);
      console.log(`  musdCategory (LE): ${musdCategoryLE}`);
      console.log(`  coordinatorPkh: ${effectiveCoordinatorPkh} (market-specific: ${!!marketCoordinatorPkh})`);

      // Build covenant params with LE format categories and coordinator PKH
      const covenantParams = order.covenantType === 'buy'
        ? {
            makerPkh,
            tokenCategory: tokenCategoryLE,
            pricePerToken: order.price,
            makerTokenPkh: makerPkh,
            musdCategory: musdCategoryLE,
            coordinatorPkh: effectiveCoordinatorPkh,
          }
        : {
            makerPkh,
            tokenCategory: tokenCategoryLE,
            pricePerToken: order.price,
            makerMusdPkh: makerPkh,
            musdCategory: musdCategoryLE,
            coordinatorPkh: effectiveCoordinatorPkh,
          };

      console.log('[CovenantLocking] Sending cancel request to coordinator...');

      setLockStep('signing'); // Actually sending to coordinator

      // Call the coordinator's cancel endpoint
      const result = await cancelCovenantOrder({
        covenantType: order.covenantType,
        lockTxid: order.lockTxid,
        lockVout: order.lockVout,
        covenantParams,
        marketId,
      });

      if (!result.success) {
        throw new Error('Coordinator failed to cancel order');
      }

      const txid = result.txid;
      console.log('[CovenantLocking] Coordinator cancelled order, txid:', txid);

      setLockStep('confirming');

      // Report cancellation to the order book server
      try {
        await recordCovenantCancel(order.orderId, txid);
        console.log(`[CovenantLocking] Cancellation recorded on order book server`);
      } catch (reportErr) {
        console.warn('[CovenantLocking] Failed to record cancellation on server:', reportErr);
        // Don't fail - the on-chain TX succeeded
      }

      setLockStep('done');
      setLockResult(null);
      refreshMusdBalance();

      console.log(`[CovenantLocking] Order cancelled: ${txid}`);
      return { success: true, txid };
    } catch (err: any) {
      console.error('[CovenantLocking] Cancel via coordinator failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to cancel order');
      return { success: false };
    } finally {
      setIsLocking(false);
    }
  }, [wallet, refreshMusdBalance]);

  // ==========================================================================
  // Cancel an order from API data using USER signing (no coordinator fees)
  // This is the preferred method - user pays their own BCH tx fee (~800 sats)
  // ==========================================================================
  const cancelOrderUserSigned = useCallback(async (
    order: FillableOrder,
    tokenCategory: string,
    marketCoordinatorPkh?: string
  ): Promise<{ success: boolean; txid?: string }> => {
    if (!wallet.isConnected || !wallet.addresses[0]) {
      console.error('[CovenantLocking] cancelOrderUserSigned: wallet not connected');
      setLockError('Wallet not connected');
      return { success: false };
    }

    const address = wallet.addresses[0].address;
    const tokenAddress = wallet.addresses[0].tokenAddress || toTokenAddress(address);

    // Get public key — after page refresh it's lost since WalletConnect session
    // only restores addresses, not public keys. Extract from on-chain lock TX instead
    // of signMessage (which corrupts the WC session when followed by signTransaction).
    let publicKey = wallet.addresses[0].publicKey;
    if (!publicKey) {
      console.log('[CovenantLocking] Public key not cached, extracting from lock TX...');
      try {
        // First try the lock TX directly (works for non-partially-filled orders)
        const rawTxHex = await provider.getRawTransaction(order.lockTxid);
        publicKey = extractPublicKeyFromP2PKH(rawTxHex, address);
        // If not found (partial fill updated lockTxid to coordinator TX), search address history
        if (!publicKey) {
          console.log('[CovenantLocking] Not in lock TX (likely partial fill), searching address history...');
          publicKey = await extractPublicKeyFromHistory(provider, address);
        }
      } catch (extractErr: any) {
        console.error('[CovenantLocking] Failed to extract public key:', extractErr);
        setLockError('Could not recover public key from blockchain');
        return { success: false };
      }
      if (!publicKey) {
        console.error('[CovenantLocking] Could not find public key in lock TX or address history');
        setLockError('Could not find your public key in transaction history');
        return { success: false };
      }
      console.log('[CovenantLocking] Public key extracted from chain:', publicKey.substring(0, 16) + '...');
    }

    setIsLocking(true);
    setLockStep('building');
    setLockError(null);

    try {
      console.log(`[CovenantLocking] User-signed cancel for ${order.covenantType} order: ${order.orderId}`);

      // Verify the user is the maker
      if (order.maker !== address && order.maker !== toTokenAddress(address)) {
        throw new Error('You can only cancel your own orders');
      }

      // Derive makerPkh from the maker address
      const makerLockingResult = cashAddressToLockingBytecode(order.maker);
      if (typeof makerLockingResult === 'string') {
        throw new Error(`Invalid maker address: ${makerLockingResult}`);
      }
      const makerPkh = binToHex(makerLockingResult.bytecode.slice(3, 23));

      // Get MUSD category and coordinator config (skip config fetch if market-specific PKH provided)
      const [musdCategoryTxid, coordConfig] = await Promise.all([
        getMusdCategory(),
        marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
      ]);

      // Use market-specific PKH if provided, otherwise fall back to global config
      const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
      if (!effectiveCoordinatorPkh) {
        throw new Error('Could not determine coordinator PKH for cancel');
      }
      console.log(`[CovenantLocking] Using coordinatorPkh: ${effectiveCoordinatorPkh} (market-specific: ${!!marketCoordinatorPkh})`);

      // Helper to convert category from txid (BE) to bytes (LE) format
      const reverseHex = (hex: string): string => hex.match(/../g)!.reverse().join('');

      // Convert categories from BE txid to LE bytes format
      const tokenCategoryLE = reverseHex(tokenCategory);
      const musdCategoryLE = reverseHex(musdCategoryTxid);

      // Build covenant params
      const covenantParams = order.covenantType === 'buy'
        ? {
            makerPkh,
            tokenCategory: tokenCategoryLE,
            pricePerToken: order.price,
            makerTokenPkh: makerPkh,
            musdCategory: musdCategoryLE,
            coordinatorPkh: effectiveCoordinatorPkh,
          }
        : {
            makerPkh,
            tokenCategory: tokenCategoryLE,
            pricePerToken: order.price,
            makerMusdPkh: makerPkh,
            musdCategory: musdCategoryLE,
            coordinatorPkh: effectiveCoordinatorPkh,
          };

      // Get the covenant UTXO
      const covenantUtxos = await provider.getUtxos(order.covenantAddress);
      const covenantUtxo = covenantUtxos.find(u => u.txid === order.lockTxid && u.vout === order.lockVout);

      if (!covenantUtxo) {
        throw new Error('Covenant UTXO not found - order may have been filled or already cancelled');
      }

      // Get fee UTXO from user's wallet
      const bchUtxos = await getUserBchUtxos(provider, address);
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }

      console.log('[CovenantLocking] Building user-signed cancel transaction...');
      console.log('[CovenantLocking] Expected covenant address (from order):', order.covenantAddress);

      const cancelTxData = await buildCancelActiveOrderTransaction(provider, {
        covenantUtxo,
        covenantType: order.covenantType,
        makerPublicKey: publicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        covenantParams,
        feeUtxo,
      });

      setLockStep('signing');
      console.log('[CovenantLocking] Requesting wallet signature...');
      const signResult = await wallet.signTransaction(cancelTxData.wcTransaction);

      if (!signResult) {
        throw new Error('Cancel transaction signing was rejected');
      }

      // Signed TX already has correct unlocking bytecode — Cashonize replaced
      // sig/pubkey placeholders in-place, preserving function selector + redeemScript push
      setLockStep('broadcasting');
      console.log('[CovenantLocking] Broadcasting signed transaction...');

      const txid = await provider.sendRawTransaction(signResult.signedTransaction);
      console.log('[CovenantLocking] Broadcast successful, txid:', txid);

      setLockStep('confirming');

      // Report cancellation to the order book server
      try {
        await recordCovenantCancel(order.orderId, txid);
        console.log(`[CovenantLocking] Cancellation recorded on order book server`);
      } catch (reportErr) {
        console.warn('[CovenantLocking] Failed to record cancellation on server:', reportErr);
        // Don't fail - the on-chain TX succeeded
      }

      await new Promise(resolve => setTimeout(resolve, 2000));

      setLockStep('done');
      setLockResult(null);
      refreshMusdBalance();

      console.log(`[CovenantLocking] Order cancelled via user signing: ${txid}`);
      return { success: true, txid };
    } catch (err: any) {
      console.error('[CovenantLocking] User-signed cancel failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to cancel order');
      return { success: false };
    } finally {
      setIsLocking(false);
    }
  }, [wallet, provider, refreshMusdBalance]);

  // ==========================================================================
  // Cancel Orphaned Covenant (locked on-chain, never submitted to orderbook)
  // ==========================================================================
  const cancelOrphanedCovenant = useCallback(async (
    covenant: PendingCovenant
  ): Promise<{ success: boolean; txid?: string }> => {
    if (!wallet.isConnected || !wallet.addresses[0]) {
      setLockError('Wallet not connected');
      return { success: false };
    }

    const address = wallet.addresses[0].address;
    const tokenAddress = wallet.addresses[0].tokenAddress || toTokenAddress(address);

    // Recover public key from on-chain TX
    let publicKey = wallet.addresses[0].publicKey;
    if (!publicKey) {
      console.log('[CovenantLocking] Recovering public key for orphaned covenant cancel...');
      try {
        const rawTxHex = await provider.getRawTransaction(covenant.lockTxid);
        publicKey = extractPublicKeyFromP2PKH(rawTxHex, address);
        if (!publicKey) {
          publicKey = await extractPublicKeyFromHistory(provider, address);
        }
      } catch {
        setLockError('Could not recover public key from blockchain');
        return { success: false };
      }
      if (!publicKey) {
        setLockError('Could not find your public key in transaction history');
        return { success: false };
      }
    }

    setIsLocking(true);
    setLockStep('building');
    setLockError(null);

    try {
      console.log(`[CovenantLocking] Cancelling orphaned ${covenant.covenantType} covenant: ${covenant.lockTxid}:${covenant.lockVout}`);

      // Verify the covenant UTXO still exists on-chain
      const covenantUtxos = await provider.getUtxos(covenant.covenantAddress);
      const covenantUtxo = covenantUtxos.find(u => u.txid === covenant.lockTxid && u.vout === covenant.lockVout);
      if (!covenantUtxo) {
        throw new Error('Covenant UTXO not found — it may have been filled or already cancelled');
      }

      // Get fee UTXO from user's wallet
      const bchUtxos = await getUserBchUtxos(provider, address);
      const feeUtxo = findFeeUtxo(bchUtxos, MIN_FEE_BCH);
      if (!feeUtxo) {
        throw new Error(`Need BCH for transaction fees (at least ${MIN_FEE_BCH} sats)`);
      }

      // Build cancel TX using the params saved in localStorage
      const cancelTxData = await buildCancelActiveOrderTransaction(provider, {
        covenantUtxo,
        covenantType: covenant.covenantType,
        makerPublicKey: publicKey,
        makerAddress: address,
        makerTokenAddress: tokenAddress,
        covenantParams: covenant.covenantParams,
        feeUtxo,
      });

      setLockStep('signing');
      const signResult = await wallet.signTransaction(cancelTxData.wcTransaction);
      if (!signResult) {
        throw new Error('Cancel transaction signing was rejected');
      }

      setLockStep('broadcasting');
      const txid = await provider.sendRawTransaction(signResult.signedTransaction);
      console.log('[CovenantLocking] Orphaned covenant cancel broadcast successful, txid:', txid);

      setLockStep('confirming');
      await new Promise(resolve => setTimeout(resolve, 2000));

      setLockStep('done');
      setLockResult(null);
      refreshMusdBalance();

      return { success: true, txid };
    } catch (err: any) {
      console.error('[CovenantLocking] Orphaned covenant cancel failed:', err);
      setLockStep('error');
      setLockError(err.message || 'Failed to cancel orphaned covenant');
      return { success: false };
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
    cancelOrderFromApi,
    cancelOrderUserSigned,
    cancelOrphanedCovenant,  // Preferred: user pays BCH fee, no coordinator involvement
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

