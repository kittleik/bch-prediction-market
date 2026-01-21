/**
 * HD Wallet Derivation for Market Managers
 *
 * Provides deterministic wallet generation using BIP-44 HD derivation paths.
 * Each market (binary or linked submarket) gets its own isolated wallet.
 *
 * Derivation paths:
 * - Binary markets: m/44'/145'/0'/0/{index}
 * - Linked submarkets: m/44'/145'/1'/0/{index}
 *
 * Where 145' is the BCH coin type.
 */

import {
  deriveHdPrivateNodeFromSeed,
  deriveHdPath,
  secp256k1,
  sha256,
  ripemd160,
  encodeCashAddress,
  CashAddressNetworkPrefix,
  CashAddressType,
  hexToBin,
  binToHex,
} from '@bitauth/libauth';
import type { Wallet } from '../../scripts/common.js';

// Environment variable for master seed
const MASTER_SEED_ENV = 'COORDINATOR_MASTER_SEED';

// BIP-44 accounts for different market types
const BINARY_ACCOUNT = 0; // m/44'/145'/0'/0/{index}
const LINKED_ACCOUNT = 1; // m/44'/145'/1'/0/{index}

// Network prefix for addresses
const ADDRESS_PREFIX = CashAddressNetworkPrefix.testnet;

/**
 * Derive a wallet from the master seed for a specific market type and index.
 *
 * @param type - 'binary' for standalone markets, 'linked' for linked market submarkets
 * @param index - Sequential index for this market type
 * @returns Full wallet object with keys and addresses
 */
export function deriveWallet(type: 'binary' | 'linked', index: number): Wallet {
  const masterSeed = process.env[MASTER_SEED_ENV];
  if (!masterSeed) {
    throw new Error(
      `${MASTER_SEED_ENV} environment variable not set. ` +
        `Generate one with: openssl rand -hex 32`
    );
  }

  // Validate seed format (64 hex chars = 32 bytes = 256 bits)
  if (!/^[0-9a-fA-F]{64}$/.test(masterSeed)) {
    throw new Error(
      `${MASTER_SEED_ENV} must be a 64-character hex string (256 bits). ` +
        `Got ${masterSeed.length} characters.`
    );
  }

  // Convert hex seed to binary
  const seedBytes = hexToBin(masterSeed);

  // Create root HD node from seed
  const rootNode = deriveHdPrivateNodeFromSeed(seedBytes);
  if (typeof rootNode === 'string') {
    throw new Error(`Failed to create HD root node: ${rootNode}`);
  }

  // Build derivation path based on market type
  const account = type === 'binary' ? BINARY_ACCOUNT : LINKED_ACCOUNT;
  const path = `m/44'/145'/${account}'/0/${index}`;

  // Derive child node at path
  const childNode = deriveHdPath(rootNode, path);
  if (typeof childNode === 'string') {
    throw new Error(`Failed to derive HD path ${path}: ${childNode}`);
  }

  // Derive public key (compressed)
  const publicKey = secp256k1.derivePublicKeyCompressed(childNode.privateKey);
  if (typeof publicKey === 'string') {
    throw new Error(`Failed to derive public key: ${publicKey}`);
  }

  // Hash public key to get PKH (hash160 = ripemd160(sha256(pk)))
  const sha256Hash = sha256.hash(publicKey);
  const publicKeyHash = ripemd160.hash(sha256Hash);

  // Generate standard P2PKH address
  const addressResult = encodeCashAddress({
    prefix: ADDRESS_PREFIX,
    type: CashAddressType.p2pkh,
    payload: publicKeyHash,
  });
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to encode address: ${addressResult}`);
  }

  // Generate token-aware address (P2PKH with tokens)
  const tokenAddressResult = encodeCashAddress({
    prefix: ADDRESS_PREFIX,
    type: CashAddressType.p2pkhWithTokens,
    payload: publicKeyHash,
  });
  if (typeof tokenAddressResult === 'string') {
    throw new Error(`Failed to encode token address: ${tokenAddressResult}`);
  }

  return {
    privateKey: childNode.privateKey,
    privateKeyHex: binToHex(childNode.privateKey),
    publicKey,
    publicKeyHex: binToHex(publicKey),
    publicKeyHash,
    publicKeyHashHex: binToHex(publicKeyHash),
    address: addressResult.address,
    tokenAddress: tokenAddressResult.address,
  };
}

/**
 * Get the derivation path for a specific market type and index.
 * Useful for logging and debugging.
 *
 * @param type - 'binary' or 'linked'
 * @param index - Sequential index
 * @returns BIP-44 derivation path string
 */
export function getDerivationPath(type: 'binary' | 'linked', index: number): string {
  const account = type === 'binary' ? BINARY_ACCOUNT : LINKED_ACCOUNT;
  return `m/44'/145'/${account}'/0/${index}`;
}

/**
 * Check if the master seed environment variable is set.
 * Useful for startup validation.
 */
export function isMasterSeedConfigured(): boolean {
  const seed = process.env[MASTER_SEED_ENV];
  return !!seed && /^[0-9a-fA-F]{64}$/.test(seed);
}

/**
 * Get the environment variable name for the master seed.
 * Useful for error messages and documentation.
 */
export function getMasterSeedEnvName(): string {
  return MASTER_SEED_ENV;
}
