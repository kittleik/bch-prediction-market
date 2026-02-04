/**
 * Fee Wallet Configuration
 *
 * Provides the global fee wallet's public key hash for use in BuyOrder/SellOrder covenants.
 * The fee wallet PKH is needed as a contract parameter for fee output validation.
 *
 * All trading fees (maker + taker) are sent to this single global fee wallet as MUSD.
 * This enables efficient batch swaps from MUSD to BCH for market manager funding.
 *
 * For chipnet, this is derived from a hardcoded private key.
 * For mainnet, this should be set via FEE_WALLET_PKH environment variable.
 */

import {
  secp256k1,
  sha256,
  ripemd160,
  hexToBin,
  binToHex,
  encodeCashAddress,
} from '@bitauth/libauth';

// Chipnet fee wallet private key
// WARNING: For chipnet/testing only - never expose mainnet keys!
// This is a distinct key from the coordinator to separate concerns
const CHIPNET_FEE_WALLET_PRIVATE_KEY = 'f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e';

/**
 * Derive public key hash from private key
 */
function derivePublicKeyHash(privateKeyHex: string): Uint8Array {
  const privateKey = hexToBin(privateKeyHex);
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey);
  if (typeof publicKey === 'string') {
    throw new Error(`Failed to derive public key: ${publicKey}`);
  }
  const sha256Hash = sha256.hash(publicKey);
  return ripemd160.hash(sha256Hash);
}

/**
 * Get the fee wallet's public key hash
 */
function getFeeWalletPkh(): { pkh: Uint8Array; pkhHex: string } {
  // Check environment variable first (for mainnet deployment)
  const envPkh = process.env.FEE_WALLET_PKH;

  if (envPkh && envPkh.length === 40) {
    // Environment variable should be 40 hex chars (20 bytes)
    return {
      pkh: hexToBin(envPkh),
      pkhHex: envPkh,
    };
  }

  // Fallback to chipnet fee wallet
  const pkh = derivePublicKeyHash(CHIPNET_FEE_WALLET_PRIVATE_KEY);
  return {
    pkh,
    pkhHex: binToHex(pkh),
  };
}

/**
 * Get the fee wallet address from PKH
 */
function getFeeWalletAddressFromPkh(pkh: Uint8Array): string {
  // Determine prefix based on network
  const isMainnet = process.env.NETWORK === 'mainnet';
  const prefix = isMainnet ? 'bitcoincash' : 'bchtest';

  const result = encodeCashAddress({
    prefix,
    type: 'p2pkh',
    payload: pkh,
  });

  if (typeof result === 'string') {
    throw new Error(`Failed to encode address: ${result}`);
  }

  return result.address;
}

// Load configuration on module import
const feeWalletConfig = getFeeWalletPkh();

/**
 * Fee wallet's public key hash as Uint8Array
 * Used for CashScript contract parameters
 */
export const FEE_WALLET_PKH = feeWalletConfig.pkh;

/**
 * Fee wallet's public key hash as hex string
 * Used for logging and debugging
 */
export const FEE_WALLET_PKH_HEX = feeWalletConfig.pkhHex;

/**
 * Get fee wallet PKH as bytes for contract instantiation
 * Returns a Uint8Array suitable for CashScript contract parameters
 */
export function getFeeWalletPkhBytes(): Uint8Array {
  return FEE_WALLET_PKH;
}

/**
 * Get the fee wallet's CashToken-aware address
 * This is where trading fees (MUSD tokens) are sent
 */
export function getFeeWalletAddress(): string {
  return getFeeWalletAddressFromPkh(FEE_WALLET_PKH);
}

/**
 * Get the fee wallet's token address (for CashTokens)
 * Properly encodes with p2pkhWithTokens type (not just string replace)
 */
export function getFeeWalletTokenAddress(): string {
  const isMainnet = process.env.NETWORK === 'mainnet';
  const prefix = isMainnet ? 'bitcoincash' : 'bchtest';

  const result = encodeCashAddress({
    prefix,
    type: 'p2pkhWithTokens',
    payload: FEE_WALLET_PKH,
  });

  if (typeof result === 'string') {
    throw new Error(`Failed to encode token address: ${result}`);
  }

  return result.address;
}

// Log configuration on import (for debugging)
console.log(`[Fee Wallet Config] PKH: ${FEE_WALLET_PKH_HEX}`);
console.log(`[Fee Wallet Config] Address: ${getFeeWalletAddress()}`);
