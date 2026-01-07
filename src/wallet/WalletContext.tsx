/**
 * BCH Prediction Market - Wallet Context
 * 
 * React context providing wallet connection state and methods.
 */

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import {
  connect as wcConnect,
  disconnect as wcDisconnect,
  isConnected as wcIsConnected,
  getAddresses as wcGetAddresses,
  getAddressesFromSession,
  signMessage as wcSignMessage,
  signTransaction as wcSignTransaction,
  formatAddress,
  initWalletConnect,
  cancelPendingConnection as wcCancelPendingConnection,
  DEFAULT_CHAIN,
  type WcAddress,
  type SignMessageParams,
  type SignMessageResult,
  type SignedTxObject,
  type WcTransactionObject,
} from './walletconnect';
import { fetchBalance as electrumFetchBalance, toTokenAddress, getElectrumProvider, type BalanceResult, type Utxo } from './electrum';
import { getCoordinatorConfig } from '../services/coordinatorApi';

// =============================================================================
// Types
// =============================================================================

export interface WalletState {
  // Connection state
  isConnecting: boolean;
  isConnected: boolean;
  error: string | null;
  
  // Wallet info
  address: string | null;
  tokenAddress: string | null;
  addresses: WcAddress[];
  displayAddress: string | null;
  
  // Balance info
  balance: BalanceResult | null;
  isLoadingBalance: boolean;
  
  // MUSD balance info
  musdBalance: bigint | null;
  musdUtxos: Utxo[];
  isLoadingMusdBalance: boolean;
  
  // QR Code URI for connection
  pairingUri: string | null;
  
  // Methods
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  cancelConnect: () => void;
  refreshBalance: () => Promise<void>;
  refreshMusdBalance: () => Promise<void>;
  signMessage: (params: SignMessageParams) => Promise<SignMessageResult>;
  signTransaction: (wcTransactionObj: WcTransactionObject) => Promise<SignedTxObject | undefined>;
}

// =============================================================================
// Context
// =============================================================================

const WalletContext = createContext<WalletState | undefined>(undefined);

// =============================================================================
// Helpers
// =============================================================================

/**
 * Normalize addresses to WcAddress[] format
 * Handles different wallet response formats
 */
function normalizeAddresses(addrs: any): WcAddress[] {
  if (!addrs) return [];
  
  // If it's already an array
  if (Array.isArray(addrs)) {
    return addrs.map((addr) => {
      // If it's already in {address: string} format
      if (typeof addr === 'object' && addr.address) {
        return addr;
      }
      // If it's just a string
      if (typeof addr === 'string') {
        return { address: addr };
      }
      return addr;
    });
  }
  
  // If it's a single string
  if (typeof addrs === 'string') {
    return [{ address: addrs }];
  }
  
  // If it's an object with address
  if (typeof addrs === 'object' && addrs.address) {
    return [addrs];
  }
  
  console.warn('[Wallet] Unknown address format:', addrs);
  return [];
}

// =============================================================================
// Provider
// =============================================================================

interface WalletProviderProps {
  children: ReactNode;
}

export function WalletProvider({ children }: WalletProviderProps) {
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addresses, setAddresses] = useState<WcAddress[]>([]);
  const [pairingUri, setPairingUri] = useState<string | null>(null);
  const [balance, setBalance] = useState<BalanceResult | null>(null);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);
  const [musdBalance, setMusdBalance] = useState<bigint | null>(null);
  const [musdUtxos, setMusdUtxos] = useState<Utxo[]>([]);
  const [isLoadingMusdBalance, setIsLoadingMusdBalance] = useState(false);

  // Derived state
  const address = addresses[0]?.address || null;
  const tokenAddress = address ? (() => { try { return toTokenAddress(address); } catch { return null; } })() : null;
  const displayAddress = address ? formatAddress(address) : null;

  // Initialize and check for existing session
  useEffect(() => {
    async function init() {
      try {
        await initWalletConnect();
        
        // Check if already connected
        if (wcIsConnected()) {
          console.log('[Wallet] Existing session detected');
          setIsConnected(true);
          
          // First, try to get addresses from session (instant, no RPC)
          const sessionAddrs = getAddressesFromSession();
          if (sessionAddrs.length > 0) {
            console.log('[Wallet] Addresses from session:', sessionAddrs);
            setAddresses(sessionAddrs);
          }
          
          // Then try RPC with timeout (wallet might not respond if not open)
          try {
            const timeoutPromise = new Promise<never>((_, reject) => 
              setTimeout(() => reject(new Error('RPC timeout')), 3000)
            );
            const addrs = await Promise.race([wcGetAddresses(), timeoutPromise]);
            console.log('[Wallet] Got addresses via RPC:', JSON.stringify(addrs));
            const normalizedAddrs = normalizeAddresses(addrs);
            setAddresses(normalizedAddrs);
          } catch (addrErr) {
            console.warn('[Wallet] RPC failed or timed out, using session addresses:', addrErr);
            // Already set from session above, so no action needed
          }
        }
      } catch (err) {
        console.error('[Wallet] Init error:', err);
      }
    }
    
    init();
  }, []);

  // Connect to wallet
  const connect = useCallback(async () => {
    setIsConnecting(true);
    setError(null);
    setPairingUri(null);

    try {
      const addrs = await wcConnect(DEFAULT_CHAIN, {
        onUri: (uri) => {
          console.log('[Wallet] Got pairing URI');
          setPairingUri(uri);
        },
        onConnected: (connectedAddrs) => {
          console.log('[Wallet] Connected with addresses (raw):', connectedAddrs);
          const normalizedAddrs = normalizeAddresses(connectedAddrs);
          console.log('[Wallet] Connected with addresses (normalized):', normalizedAddrs);
          setAddresses(normalizedAddrs);
          setIsConnected(true);
          setPairingUri(null);
          setIsConnecting(false);
        },
        onError: (err) => {
          console.error('[Wallet] Connection error:', err);
          setError(err.message || 'Failed to connect wallet');
          setPairingUri(null);
          setIsConnecting(false);
        },
      });
      
      // In case callbacks weren't triggered
      if (addrs && addrs.length > 0) {
        const normalizedAddrs = normalizeAddresses(addrs);
        setAddresses(normalizedAddrs);
        setIsConnected(true);
      }
    } catch (err: any) {
      console.error('[Wallet] Connect error:', err);
      setError(err.message || 'Failed to connect wallet');
      setIsConnected(false);
      setAddresses([]);
    } finally {
      setIsConnecting(false);
      setPairingUri(null);
    }
  }, []);

  // Disconnect wallet
  const disconnect = useCallback(async () => {
    try {
      await wcDisconnect();
    } catch (err) {
      console.error('[Wallet] Disconnect error:', err);
    } finally {
      setIsConnected(false);
      setAddresses([]);
      setBalance(null);
      setError(null);
      setPairingUri(null);
    }
  }, []);

  // Cancel a pending connection (before wallet approves)
  const cancelConnect = useCallback(() => {
    console.log('[Wallet] Canceling pending connection');
    wcCancelPendingConnection();
    setIsConnecting(false);
    setPairingUri(null);
    setError(null);
  }, []);

  // Fetch balance from Electrum
  // We use the token-aware address format to ensure we get all UTXOs including tokens
  const refreshBalance = useCallback(async () => {
    if (!address) {
      console.warn('[Wallet] Cannot refresh balance: no address');
      return;
    }

    setIsLoadingBalance(true);
    try {
      // Convert to token-aware address format for querying
      // This ensures we get all UTXOs (BCH + tokens) in one query
      let queryAddress = address;
      try {
        queryAddress = toTokenAddress(address);
        console.log('[Wallet] Fetching balance for token address:', queryAddress);
      } catch {
        console.log('[Wallet] Fetching balance for:', address);
      }
      
      const result = await electrumFetchBalance(queryAddress);
      setBalance(result);
      
      console.log('[Wallet] Balance updated:', 
        result.satoshis.toString(), 'sats,', 
        result.tokens.size, 'token categories');
        
      // Log token details for debugging
      if (result.tokens.size > 0) {
        for (const [category, info] of result.tokens.entries()) {
          console.log(`[Wallet] Token ${category.slice(0, 8)}...: ${info.fungible} FT, ${info.nfts} NFTs`);
        }
      }
    } catch (err: any) {
      console.error('[Wallet] Balance fetch error:', err);
      // Don't set error state - balance fetch failures shouldn't block the UI
    } finally {
      setIsLoadingBalance(false);
    }
  }, [address]);

  // Fetch MUSD balance
  const refreshMusdBalance = useCallback(async () => {
    if (!address) {
      console.warn('[Wallet] Cannot refresh MUSD balance: no address');
      return;
    }

    setIsLoadingMusdBalance(true);
    try {
      // Get MUSD category from coordinator
      const config = await getCoordinatorConfig();
      const musdCategory = config.musdCategory;
      
      // Get token address
      let queryAddress = address;
      try {
        queryAddress = toTokenAddress(address);
      } catch {
        // Use regular address if conversion fails
      }
      
      // Fetch all UTXOs
      const provider = getElectrumProvider();
      const utxos = await provider.getUtxos(queryAddress);
      
      // Filter for MUSD
      const musdOnlyUtxos = utxos.filter(
        (u: Utxo) => u.token?.category === musdCategory
      );
      
      // Sum MUSD balance
      const total = musdOnlyUtxos.reduce(
        (sum: bigint, u: Utxo) => sum + (u.token?.amount ?? 0n),
        0n
      );
      
      setMusdUtxos(musdOnlyUtxos);
      setMusdBalance(total);
      
      console.log(`[Wallet] MUSD balance: ${Number(total) / 1_000_000} MUSD (${musdOnlyUtxos.length} UTXOs)`);
    } catch (err: any) {
      console.error('[Wallet] MUSD balance fetch error:', err);
    } finally {
      setIsLoadingMusdBalance(false);
    }
  }, [address]);

  // Auto-fetch balance when address changes
  useEffect(() => {
    if (address && isConnected) {
      refreshBalance();
      refreshMusdBalance();
    }
  }, [address, isConnected, refreshBalance, refreshMusdBalance]);

  // Sign message (for order signing)
  // Also stores the recovered public key on the address for future use
  const signMessage = useCallback(async (params: SignMessageParams): Promise<SignMessageResult> => {
    if (!isConnected || !address) {
      throw new Error('Wallet not connected');
    }

    const result = await wcSignMessage(params);

    // Store the public key on the address if we got one
    if (result.publicKey && addresses.length > 0) {
      const updatedAddresses = [...addresses];
      updatedAddresses[0] = { ...updatedAddresses[0], publicKey: result.publicKey };
      setAddresses(updatedAddresses);
      console.log('[Wallet] Stored public key from signMessage:', result.publicKey.substring(0, 20) + '...');
    }

    return result;
  }, [isConnected, address, addresses]);

  // Sign transaction (for settlement)
  const signTransaction = useCallback(async (
    wcTransactionObj: WcTransactionObject
  ): Promise<SignedTxObject | undefined> => {
    if (!isConnected) {
      throw new Error('Wallet not connected');
    }

    return wcSignTransaction(wcTransactionObj);
  }, [isConnected]);

  // Context value
  const value: WalletState = {
    isConnecting,
    isConnected,
    error,
    address,
    tokenAddress,
    addresses,
    displayAddress,
    balance,
    isLoadingBalance,
    musdBalance,
    musdUtxos,
    isLoadingMusdBalance,
    pairingUri,
    connect,
    disconnect,
    cancelConnect,
    refreshBalance,
    refreshMusdBalance,
    signMessage,
    signTransaction,
  };

  return (
    <WalletContext.Provider value={value}>
      {children}
    </WalletContext.Provider>
  );
}

// =============================================================================
// Hook
// =============================================================================

/**
 * Hook to access wallet state and methods
 */
export function useWallet(): WalletState {
  const context = useContext(WalletContext);
  
  if (context === undefined) {
    throw new Error('useWallet must be used within a WalletProvider');
  }
  
  return context;
}

// =============================================================================
// Export types
// =============================================================================

export type {
  WcAddress,
  SignMessageParams,
  SignMessageResult,
  SignedTxObject,
  WcTransactionObject,
};
