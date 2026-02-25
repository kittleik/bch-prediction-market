/**
 * BCH Prediction Market - Wallet Context
 * 
 * React context providing wallet connection state and methods.
 * Supports two connection methods:
 *   1. WalletConnect (Cashonize, etc.)
 *   2. Riften Connect (Cauldron Wallet)
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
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
import { RiftenConnect, type ConnectionStatus } from '@riftenlabs/riften-connect';
import { hexToBin, sha256, binToHex } from '@bitauth/libauth';

// =============================================================================
// Types
// =============================================================================

export type ConnectionMethod = 'walletconnect' | 'riften' | null;

export interface WalletState {
  // Connection state
  isConnecting: boolean;
  isConnected: boolean;
  error: string | null;
  connectionMethod: ConnectionMethod;
  
  // Wallet info
  address: string | null;
  tokenAddress: string | null;
  addresses: WcAddress[];
  displayAddress: string | null;
  walletName: string | null;
  
  // Balance info
  balance: BalanceResult | null;
  isLoadingBalance: boolean;
  
  // MUSD balance info
  musdBalance: bigint | null;
  musdUtxos: Utxo[];
  isLoadingMusdBalance: boolean;
  
  // QR Code URI for connection (WalletConnect or Riften)
  pairingUri: string | null;
  
  // Riften Connect status
  riftenStatus: ConnectionStatus;
  
  // Methods
  connect: () => Promise<void>;
  connectRiften: () => void;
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

function normalizeAddresses(addrs: any): WcAddress[] {
  if (!addrs) return [];
  if (Array.isArray(addrs)) {
    return addrs.map((addr) => {
      if (typeof addr === 'object' && addr.address) return addr;
      if (typeof addr === 'string') return { address: addr };
      return addr;
    });
  }
  if (typeof addrs === 'string') return [{ address: addrs }];
  if (typeof addrs === 'object' && addrs.address) return [addrs];
  return [];
}

// Riften Connect persistence
const RIFTEN_STORAGE_KEY = 'riften-connect-session';

function saveRiftenCredentials(creds: { privateKey: string; secret: string } | null) {
  if (creds) {
    localStorage.setItem(RIFTEN_STORAGE_KEY, JSON.stringify(creds));
  } else {
    localStorage.removeItem(RIFTEN_STORAGE_KEY);
  }
}

function loadRiftenCredentials(): { privateKey: string; secret: string } | null {
  try {
    const stored = localStorage.getItem(RIFTEN_STORAGE_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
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
  const [connectionMethod, setConnectionMethod] = useState<ConnectionMethod>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [riftenStatus, setRiftenStatus] = useState<ConnectionStatus>('disconnected');

  // Riften Connect instance ref
  const riftenRef = useRef<RiftenConnect | null>(null);

  // Derived state
  const address = addresses[0]?.address || null;
  const tokenAddress = address ? (() => { try { return toTokenAddress(address); } catch { return null; } })() : null;
  const displayAddress = address ? formatAddress(address) : null;

  // Initialize WalletConnect and check for existing sessions
  useEffect(() => {
    async function init() {
      try {
        await initWalletConnect();
        
        if (wcIsConnected()) {
          console.log('[Wallet] Existing WalletConnect session detected');
          setIsConnected(true);
          setConnectionMethod('walletconnect');
          
          const sessionAddrs = getAddressesFromSession();
          if (sessionAddrs.length > 0) setAddresses(sessionAddrs);
          
          try {
            const timeoutPromise = new Promise<never>((_, reject) => 
              setTimeout(() => reject(new Error('RPC timeout')), 3000)
            );
            const addrs = await Promise.race([wcGetAddresses(), timeoutPromise]);
            setAddresses(normalizeAddresses(addrs));
          } catch {
            // Using session addresses
          }
        }
      } catch (err) {
        console.error('[Wallet] Init error:', err);
      }
    }
    init();
  }, []);

  // Cleanup Riften on unmount
  useEffect(() => {
    return () => {
      riftenRef.current?.disconnect();
    };
  }, []);

  // =========================================================================
  // WalletConnect methods
  // =========================================================================

  const connect = useCallback(async () => {
    setIsConnecting(true);
    setError(null);
    setPairingUri(null);
    setConnectionMethod('walletconnect');

    try {
      const addrs = await wcConnect(DEFAULT_CHAIN, {
        onUri: (uri) => {
          console.log('[Wallet] Got WC pairing URI');
          setPairingUri(uri);
        },
        onConnected: (connectedAddrs) => {
          const normalizedAddrs = normalizeAddresses(connectedAddrs);
          setAddresses(normalizedAddrs);
          setIsConnected(true);
          setWalletName('Cashonize');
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
      
      if (addrs && addrs.length > 0) {
        setAddresses(normalizeAddresses(addrs));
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

  // =========================================================================
  // Riften Connect methods
  // =========================================================================

  const connectRiften = useCallback(() => {
    // Disconnect any existing connection first
    if (riftenRef.current) {
      riftenRef.current.disconnect();
      riftenRef.current.removeAllListeners();
    }
    if (isConnected && connectionMethod === 'walletconnect') {
      wcDisconnect().catch(() => {});
    }

    setIsConnecting(true);
    setError(null);
    setPairingUri(null);
    setConnectionMethod('riften');
    setRiftenStatus('connecting');

    const riften = new RiftenConnect({ network: 'chipnet' });
    riftenRef.current = riften;

    riften.on('statusChange', (status) => {
      setRiftenStatus(status);
      if (status === 'disconnected') {
        // Only clear connection if we were previously connected via riften
        // (avoid clearing when first connecting)
      }
    });

    riften.on('walletReady', (info) => {
      console.log('[Wallet] Riften wallet ready:', info.name);
      setWalletName(info.name);
      setIsConnected(true);
      setIsConnecting(false);
      setPairingUri(null);

      // Save credentials for session restore
      saveRiftenCredentials(riften.credentials);

      // Set addresses from wallet's pubkeys
      const tokenAddrs = riften.tokenAddresses;
      const regularAddrs = riften.regularAddresses;
      if (regularAddrs.length > 0) {
        setAddresses(regularAddrs.map(a => ({ address: a })));
      } else if (tokenAddrs.length > 0) {
        // Fallback: use token addresses
        setAddresses(tokenAddrs.map(a => ({ address: a })));
      }
    });

    riften.on('addressesUpdated' as any, () => {
      const regularAddrs = riften.regularAddresses;
      if (regularAddrs.length > 0) {
        setAddresses(regularAddrs.map(a => ({ address: a })));
      }
    });

    riften.on('error', (err) => {
      console.error('[Wallet] Riften error:', err);
      setError(err.message);
    });

    riften.on('disconnected', () => {
      if (connectionMethod === 'riften') {
        setIsConnected(false);
        setAddresses([]);
        setBalance(null);
        setWalletName(null);
        setConnectionMethod(null);
        saveRiftenCredentials(null);
      }
    });

    const uri = riften.connect();
    setPairingUri(uri);
    console.log('[Wallet] Riften connect URI generated');
  }, [isConnected, connectionMethod]);

  // =========================================================================
  // Shared methods
  // =========================================================================

  const disconnect = useCallback(async () => {
    try {
      if (connectionMethod === 'riften' && riftenRef.current) {
        riftenRef.current.disconnect();
        riftenRef.current.removeAllListeners();
        riftenRef.current = null;
        saveRiftenCredentials(null);
      } else {
        await wcDisconnect();
      }
    } catch (err) {
      console.error('[Wallet] Disconnect error:', err);
    } finally {
      setIsConnected(false);
      setAddresses([]);
      setBalance(null);
      setMusdBalance(null);
      setMusdUtxos([]);
      setError(null);
      setPairingUri(null);
      setConnectionMethod(null);
      setWalletName(null);
      setRiftenStatus('disconnected');
    }
  }, [connectionMethod]);

  const cancelConnect = useCallback(() => {
    console.log('[Wallet] Canceling pending connection');
    if (connectionMethod === 'riften' && riftenRef.current) {
      riftenRef.current.disconnect();
      riftenRef.current.removeAllListeners();
      riftenRef.current = null;
    } else {
      wcCancelPendingConnection();
    }
    setIsConnecting(false);
    setPairingUri(null);
    setError(null);
    setConnectionMethod(null);
    setRiftenStatus('disconnected');
  }, [connectionMethod]);

  // Fetch balance from Electrum
  const refreshBalance = useCallback(async () => {
    if (!address) return;
    setIsLoadingBalance(true);
    try {
      let queryAddress = address;
      try { queryAddress = toTokenAddress(address); } catch {}
      const result = await electrumFetchBalance(queryAddress);
      setBalance(result);
    } catch (err: any) {
      console.error('[Wallet] Balance fetch error:', err);
    } finally {
      setIsLoadingBalance(false);
    }
  }, [address]);

  // Fetch MUSD balance
  const refreshMusdBalance = useCallback(async () => {
    if (!address) return;
    setIsLoadingMusdBalance(true);
    try {
      const config = await getCoordinatorConfig();
      const musdCategory = config.musdCategory;
      let queryAddress = address;
      try { queryAddress = toTokenAddress(address); } catch {}
      const provider = getElectrumProvider();
      const utxos = await provider.getUtxos(queryAddress);
      const musdOnlyUtxos = utxos.filter((u: Utxo) => u.token?.category === musdCategory);
      const total = musdOnlyUtxos.reduce((sum: bigint, u: Utxo) => sum + (u.token?.amount ?? 0n), 0n);
      setMusdUtxos(musdOnlyUtxos);
      setMusdBalance(total);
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

  // Sign message
  const signMessage = useCallback(async (params: SignMessageParams): Promise<SignMessageResult> => {
    if (!isConnected || !address) throw new Error('Wallet not connected');

    if (connectionMethod === 'riften' && riftenRef.current) {
      const result = await riftenRef.current.signMessage(params.message, {
        address: params.address,
        userPrompt: 'Sign order for BCH Predict',
      });
      // Store public key on address
      if (result.publicKey && addresses.length > 0) {
        const updatedAddresses = [...addresses];
        updatedAddresses[0] = { ...updatedAddresses[0], publicKey: result.publicKey };
        setAddresses(updatedAddresses);
      }
      return result;
    }

    const result = await wcSignMessage(params);
    if (result.publicKey && addresses.length > 0) {
      const updatedAddresses = [...addresses];
      updatedAddresses[0] = { ...updatedAddresses[0], publicKey: result.publicKey };
      setAddresses(updatedAddresses);
    }
    return result;
  }, [isConnected, address, addresses, connectionMethod]);

  // Sign transaction
  const signTransaction = useCallback(async (
    wcTransactionObj: WcTransactionObject
  ): Promise<SignedTxObject | undefined> => {
    if (!isConnected) throw new Error('Wallet not connected');

    if (connectionMethod === 'riften' && riftenRef.current) {
      const result = await riftenRef.current.signTransaction(
        wcTransactionObj.transaction as any,
        wcTransactionObj.sourceOutputs as any,
        {
          userPrompt: wcTransactionObj.userPrompt,
          broadcast: wcTransactionObj.broadcast,
        },
      );
      // Compute txid: double-sha256 of raw tx bytes, reversed
      const txBytes = hexToBin(result.signedTransactionHex);
      const hash1 = sha256.hash(txBytes);
      const hash2 = sha256.hash(hash1);
      const txid = binToHex(hash2.reverse());
      return {
        signedTransaction: result.signedTransactionHex,
        signedTransactionHash: txid,
      };
    }

    return wcSignTransaction(wcTransactionObj);
  }, [isConnected, connectionMethod]);

  // Context value
  const value: WalletState = {
    isConnecting,
    isConnected,
    error,
    connectionMethod,
    address,
    tokenAddress,
    addresses,
    displayAddress,
    walletName,
    balance,
    isLoadingBalance,
    musdBalance,
    musdUtxos,
    isLoadingMusdBalance,
    pairingUri,
    riftenStatus,
    connect,
    connectRiften,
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
