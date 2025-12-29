/**
 * Coordinator Configuration
 *
 * Provides the coordinator's public key hash for use in BuyOrder/SellOrder covenants.
 * The coordinator PKH is needed as a contract parameter for the coordinatorCancel function.
 *
 * For chipnet, this is derived from the hardcoded coordinator private key in scripts/common.ts
 * For mainnet, this should be set via COORDINATOR_PKH environment variable.
 */

import {
  secp256k1,
  sha256,
  ripemd160,
  hexToBin,
  binToHex,
} from '@bitauth/libauth';

// Chipnet coordinator private key (from scripts/common.ts)
// WARNING: For chipnet/testing only - never expose mainnet keys!
const CHIPNET_COORDINATOR_PRIVATE_KEY = 'e3a1e4f5c6b7d8a9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3';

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
 * Get the coordinator's public key hash
 */
function getCoordinatorPkh(): { pkh: Uint8Array; pkhHex: string } {
  // Check environment variable first (for mainnet deployment)
  const envPkh = process.env.COORDINATOR_PKH;

  if (envPkh && envPkh.length === 40) {
    // Environment variable should be 40 hex chars (20 bytes)
    return {
      pkh: hexToBin(envPkh),
      pkhHex: envPkh,
    };
  }

  // Fallback to chipnet coordinator
  const pkh = derivePublicKeyHash(CHIPNET_COORDINATOR_PRIVATE_KEY);
  return {
    pkh,
    pkhHex: binToHex(pkh),
  };
}

// Load configuration on module import
const coordinatorConfig = getCoordinatorPkh();

/**
 * Coordinator's public key hash as Uint8Array
 * Used for CashScript contract parameters
 */
export const COORDINATOR_PKH = coordinatorConfig.pkh;

/**
 * Coordinator's public key hash as hex string
 * Used for logging and debugging
 */
export const COORDINATOR_PKH_HEX = coordinatorConfig.pkhHex;

/**
 * Get coordinator PKH as bytes for contract instantiation
 * Returns a Uint8Array suitable for CashScript contract parameters
 */
export function getCoordinatorPkhBytes(): Uint8Array {
  return COORDINATOR_PKH;
}

// Log configuration on import (for debugging)
console.log(`[Coordinator Config] PKH: ${COORDINATOR_PKH_HEX}`);
