/**
 * Test Wallet Utilities
 *
 * Provides wallet operations for integration tests:
 * - Pre-funded test wallets (alice, bob, coordinator)
 * - Order signing
 * - Balance checking
 */

import {
  coordinator,
  alice,
  bob,
  oracle,
  walletFromHex,
  generateWallet,
  signData,
  binToHex,
  hexToBin,
  type Wallet,
} from '../../../scripts/common.js';
import { sha256, secp256k1 } from '@bitauth/libauth';
import { ElectrumNetworkProvider } from 'cashscript';

// Re-export test wallets
export { coordinator, alice, bob, oracle, walletFromHex, generateWallet };
export type { Wallet };

// Electrum provider for chipnet
let electrumProvider: ElectrumNetworkProvider | null = null;

export function getElectrumProvider(): ElectrumNetworkProvider {
  if (!electrumProvider) {
    electrumProvider = new ElectrumNetworkProvider('chipnet');
  }
  return electrumProvider;
}

/**
 * Order data for signing
 */
export interface OrderData {
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: bigint;
  price: bigint;
  nonce: string;
  expiry: number;
}

/**
 * Sign an order with a wallet's private key
 *
 * Creates a Schnorr signature over the order data hash.
 */
export function signOrder(wallet: Wallet, order: OrderData): string {
  // Create order message by concatenating fields
  const message = createOrderMessage(order);

  // Hash the message
  const messageHash = sha256.hash(message);

  // Sign with Schnorr
  const signature = secp256k1.signMessageHashSchnorr(wallet.privateKey, messageHash);
  if (typeof signature === 'string') {
    throw new Error(`Failed to sign order: ${signature}`);
  }

  return binToHex(signature);
}

/**
 * Create order message bytes for signing
 *
 * Format: marketId + side + tokenType + amount + price + nonce + expiry
 */
function createOrderMessage(order: OrderData): Uint8Array {
  const encoder = new TextEncoder();

  // Encode string fields
  const marketIdBytes = encoder.encode(order.marketId);
  const sideBytes = encoder.encode(order.side);
  const tokenTypeBytes = encoder.encode(order.tokenType);
  const nonceBytes = encoder.encode(order.nonce);

  // Encode bigint/number as 8-byte little-endian
  const amountBytes = bigintToBytes(order.amount, 8);
  const priceBytes = bigintToBytes(order.price, 8);
  const expiryBytes = numberToBytes(order.expiry, 4);

  // Concatenate all fields
  const totalLength =
    marketIdBytes.length +
    sideBytes.length +
    tokenTypeBytes.length +
    amountBytes.length +
    priceBytes.length +
    nonceBytes.length +
    expiryBytes.length;

  const message = new Uint8Array(totalLength);
  let offset = 0;

  message.set(marketIdBytes, offset);
  offset += marketIdBytes.length;
  message.set(sideBytes, offset);
  offset += sideBytes.length;
  message.set(tokenTypeBytes, offset);
  offset += tokenTypeBytes.length;
  message.set(amountBytes, offset);
  offset += amountBytes.length;
  message.set(priceBytes, offset);
  offset += priceBytes.length;
  message.set(nonceBytes, offset);
  offset += nonceBytes.length;
  message.set(expiryBytes, offset);

  return message;
}

/**
 * Convert bigint to little-endian bytes
 */
function bigintToBytes(value: bigint, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let remaining = value;
  for (let i = 0; i < length; i++) {
    bytes[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return bytes;
}

/**
 * Convert number to little-endian bytes
 */
function numberToBytes(value: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let remaining = value;
  for (let i = 0; i < length; i++) {
    bytes[i] = remaining & 0xff;
    remaining >>= 8;
  }
  return bytes;
}

/**
 * Generate a unique nonce for an order
 * Returns a numeric string (BigInt-compatible)
 */
export function generateNonce(): string {
  // Combine timestamp with random number to create unique BigInt-compatible nonce
  const timestamp = Date.now();
  const random = Math.floor(Math.random() * 1000000);
  // Concatenate as numbers, not with dash
  return `${timestamp}${random.toString().padStart(6, '0')}`;
}

/**
 * Get wallet balance from chipnet
 */
export async function getWalletBalance(wallet: Wallet): Promise<{
  bchSatoshis: bigint;
  tokens: Map<string, bigint>;
}> {
  const provider = getElectrumProvider();

  // Get regular UTXOs
  const utxos = await provider.getUtxos(wallet.address);

  // Get token UTXOs
  const tokenUtxos = await provider.getUtxos(wallet.tokenAddress);

  let bchSatoshis = 0n;
  const tokens = new Map<string, bigint>();

  // Sum BCH from regular address
  for (const utxo of utxos) {
    bchSatoshis += utxo.satoshis;
  }

  // Sum tokens from token address
  for (const utxo of tokenUtxos) {
    bchSatoshis += utxo.satoshis;
    if (utxo.token) {
      const category = utxo.token.category;
      const current = tokens.get(category) || 0n;
      tokens.set(category, current + utxo.token.amount);
    }
  }

  return { bchSatoshis, tokens };
}

/**
 * Check if a wallet has sufficient funds for testing
 */
export async function checkWalletFunding(
  wallet: Wallet,
  minBchSatoshis: bigint = 100000n
): Promise<{ funded: boolean; balance: bigint }> {
  const { bchSatoshis } = await getWalletBalance(wallet);
  return {
    funded: bchSatoshis >= minBchSatoshis,
    balance: bchSatoshis,
  };
}

/**
 * Format satoshis as BCH string
 */
export function formatBch(satoshis: bigint): string {
  const bch = Number(satoshis) / 100_000_000;
  return `${bch.toFixed(8)} BCH`;
}

/**
 * Format token amount (assumes 6 decimals)
 */
export function formatTokens(amount: bigint, decimals: number = 6): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = amount / divisor;
  const frac = amount % divisor;
  return `${whole}.${frac.toString().padStart(decimals, '0')}`;
}

/**
 * Price scale constants
 */
export const PRICE_SCALE = 100_000_000n; // $1.00
export const TOKEN_SCALE = 100_000n; // 1 token = 100,000 raw units
export const MUSD_SCALE = 1_000_000n; // 1 MUSD = 1,000,000 raw units

/**
 * Convert a decimal price (0.0-1.0) to price scale
 * E.g., 0.25 → 25_000_000n
 */
export function priceFromDecimal(decimal: number): bigint {
  return BigInt(Math.round(decimal * Number(PRICE_SCALE)));
}

/**
 * Convert a token count to raw amount
 * E.g., 5 tokens → 500_000n
 */
export function tokensToRaw(tokens: number): bigint {
  return BigInt(tokens) * TOKEN_SCALE;
}
