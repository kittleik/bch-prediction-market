/**
 * Electrum provider for balance fetching
 * 
 * Uses CashScript's ElectrumNetworkProvider to query chipnet.
 */

import { ElectrumNetworkProvider } from 'cashscript';
import {
  decodeCashAddress,
  encodeCashAddress,
  CashAddressType,
  CashAddressNetworkPrefix,
} from '@bitauth/libauth';

// Singleton provider instance
let provider: ElectrumNetworkProvider | null = null;

/**
 * Get or create the Electrum provider
 */
export function getElectrumProvider(): ElectrumNetworkProvider {
  if (!provider) {
    provider = new ElectrumNetworkProvider('chipnet');
  }
  return provider;
}

/**
 * UTXO type returned by Electrum
 */
export interface Utxo {
  txid: string;
  vout: number;
  satoshis: bigint;
  token?: {
    category: string;
    amount: bigint;
    nft?: {
      capability: 'none' | 'mutable' | 'minting';
      commitment: string;
    };
  };
}

/**
 * Balance result type
 */
export interface BalanceResult {
  /** Total BCH balance in satoshis */
  satoshis: bigint;
  /** Number of UTXOs */
  utxoCount: number;
  /** Token balances by category */
  tokens: Map<string, { fungible: bigint; nfts: number }>;
  /** Raw UTXOs for advanced usage */
  utxos: Utxo[];
}

/**
 * Fetch balance for an address
 * 
 * @param address - BCH address (bchtest: or bitcoincash:)
 * @returns Balance information including BCH and tokens
 */
export async function fetchBalance(address: string): Promise<BalanceResult> {
  const electrum = getElectrumProvider();
  
  // Convert address if needed (remove prefix for some wallets)
  const normalizedAddress = address.includes(':') ? address : `bchtest:${address}`;
  
  console.log('[Electrum] Fetching UTXOs for:', normalizedAddress);
  
  const utxos = await electrum.getUtxos(normalizedAddress);
  
  // Calculate BCH balance
  const satoshis = utxos.reduce((sum: bigint, u: any) => sum + BigInt(u.satoshis), 0n);
  
  // Aggregate token balances
  const tokens = new Map<string, { fungible: bigint; nfts: number }>();
  
  for (const utxo of utxos) {
    if (utxo.token) {
      const category = utxo.token.category;
      const existing = tokens.get(category) || { fungible: 0n, nfts: 0 };
      
      existing.fungible += BigInt(utxo.token.amount || 0);
      if (utxo.token.nft) {
        existing.nfts += 1;
      }
      
      tokens.set(category, existing);
    }
  }
  
  console.log('[Electrum] Balance:', {
    satoshis: satoshis.toString(),
    utxoCount: utxos.length,
    tokenCategories: tokens.size,
  });
  
  return {
    satoshis,
    utxoCount: utxos.length,
    tokens,
    utxos: utxos as Utxo[],
  };
}

/**
 * Get current block height
 */
export async function getBlockHeight(): Promise<number> {
  const electrum = getElectrumProvider();
  return electrum.getBlockHeight();
}

/**
 * Check if Electrum connection is healthy
 */
export async function checkConnection(): Promise<boolean> {
  try {
    const electrum = getElectrumProvider();
    const height = await electrum.getBlockHeight();
    return height > 0;
  } catch (error) {
    console.error('[Electrum] Connection check failed:', error);
    return false;
  }
}

/**
 * Convert a regular BCH address to a token-aware address
 * 
 * @param address - Regular address (bchtest:q... or bitcoincash:q...)
 * @returns Token-aware address (bchtest:z... or bitcoincash:z...)
 */
export function toTokenAddress(address: string): string {
  // Decode the address
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string') {
    throw new Error(`Invalid address: ${decoded}`);
  }

  // Determine the network prefix
  let prefix: 'bchtest' | 'bitcoincash';
  if (address.startsWith('bchtest:')) {
    prefix = 'bchtest';
  } else if (address.startsWith('bitcoincash:')) {
    prefix = 'bitcoincash';
  } else {
    throw new Error('Unknown address prefix');
  }

  // Re-encode with token-aware type
  const tokenType = decoded.type === CashAddressType.p2pkh 
    ? CashAddressType.p2pkhWithTokens 
    : CashAddressType.p2shWithTokens;

  const result = encodeCashAddress({
    prefix,
    type: tokenType,
    payload: decoded.payload,
  });

  if (typeof result === 'string') {
    throw new Error(`Failed to encode token address: ${result}`);
  }

  return result.address;
}

/**
 * Check if an address is token-aware
 */
export function isTokenAddress(address: string): boolean {
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string') {
    return false;
  }
  return decoded.type === CashAddressType.p2pkhWithTokens || 
         decoded.type === CashAddressType.p2shWithTokens;
}

