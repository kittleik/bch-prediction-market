/**
 * Common utilities for key generation and wallet management
 * Uses libauth for cryptographic operations
 */

import {
  generatePrivateKey,
  secp256k1,
  sha256,
  ripemd160,
  encodeCashAddress,
  CashAddressNetworkPrefix,
  CashAddressType,
  hexToBin as libHexToBin,
  binToHex as libBinToHex,
} from '@bitauth/libauth';

// Re-export for use by SDK
export const hexToBin = libHexToBin;
export const binToHex = libBinToHex;

// Network configuration
export const NETWORK = 'chipnet' as const;
export const ADDRESS_PREFIX = CashAddressNetworkPrefix.testnet;

export interface Wallet {
  privateKey: Uint8Array;
  privateKeyHex: string;
  publicKey: Uint8Array;
  publicKeyHex: string;
  publicKeyHash: Uint8Array;
  publicKeyHashHex: string;
  address: string;
  tokenAddress: string;
}

/**
 * Generate a random wallet with all derived values
 */
export function generateWallet(): Wallet {
  const privateKey = generatePrivateKey(() => crypto.getRandomValues(new Uint8Array(32)));
  return walletFromPrivateKey(privateKey);
}

/**
 * Create a wallet from an existing private key
 */
export function walletFromPrivateKey(privateKey: Uint8Array): Wallet {
  // Derive public key (compressed)
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey);
  if (typeof publicKey === 'string') {
    throw new Error(`Failed to derive public key: ${publicKey}`);
  }

  // Hash public key to get PKH (hash160 = ripemd160(sha256(pk)))
  const sha256Hash = sha256.hash(publicKey);
  const publicKeyHash = ripemd160.hash(sha256Hash);

  // Generate addresses
  const addressResult = encodeCashAddress({
    prefix: ADDRESS_PREFIX,
    type: CashAddressType.p2pkh,
    payload: publicKeyHash,
  });
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to encode address: ${addressResult}`);
  }

  // Token address has different type
  const tokenAddressResult = encodeCashAddress({
    prefix: ADDRESS_PREFIX,
    type: CashAddressType.p2pkhWithTokens,
    payload: publicKeyHash,
  });
  if (typeof tokenAddressResult === 'string') {
    throw new Error(`Failed to encode token address: ${tokenAddressResult}`);
  }

  return {
    privateKey,
    privateKeyHex: libBinToHex(privateKey),
    publicKey,
    publicKeyHex: libBinToHex(publicKey),
    publicKeyHash,
    publicKeyHashHex: libBinToHex(publicKeyHash),
    address: addressResult.address,
    tokenAddress: tokenAddressResult.address,
  };
}

/**
 * Create a wallet from a hex-encoded private key
 */
export function walletFromHex(privateKeyHex: string): Wallet {
  const privateKey = libHexToBin(privateKeyHex);
  return walletFromPrivateKey(privateKey);
}

// Pre-generated test wallets for consistent testing
// These are for CHIPNET ONLY - never use on mainnet!

// Coordinator's wallet (market creator, holds token supply)
const COORDINATOR_PRIVATE_KEY = 'e3a1e4f5c6b7d8a9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3';

// Alice's wallet (regular trader - buys from market, sells to Bob)
const ALICE_PRIVATE_KEY = 'f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2';

// Bob's wallet (regular trader - buys from Alice)
const BOB_PRIVATE_KEY = 'b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2';

// Oracle's wallet (price/outcome signer)
const ORACLE_PRIVATE_KEY = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2';

export const coordinator = walletFromHex(COORDINATOR_PRIVATE_KEY);
export const alice = walletFromHex(ALICE_PRIVATE_KEY);
export const bob = walletFromHex(BOB_PRIVATE_KEY);
export const oracle = walletFromHex(ORACLE_PRIVATE_KEY);

/**
 * Sign arbitrary data with a private key (for oracle signatures)
 * Returns a Schnorr signature
 */
export function signData(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
  const messageHash = sha256.hash(message);
  const signature = secp256k1.signMessageHashSchnorr(privateKey, messageHash);
  if (typeof signature === 'string') {
    throw new Error(`Failed to sign message: ${signature}`);
  }
  return signature;
}

/**
 * Create an oracle message in the format: blockHeight (4 bytes) + price (4 bytes) + outcome (1 byte)
 */
export function createOracleMessage(blockHeight: number, price: number, outcome: 0 | 1): Uint8Array {
  const buffer = new ArrayBuffer(9);
  const view = new DataView(buffer);
  
  // Write as little-endian (Bitcoin standard)
  view.setUint32(0, blockHeight, true);
  view.setUint32(4, price, true);
  view.setUint8(8, outcome);
  
  return new Uint8Array(buffer);
}

/**
 * Parse an oracle message
 */
export function parseOracleMessage(message: Uint8Array): { blockHeight: number; price: number; outcome: 0 | 1 } {
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  
  return {
    blockHeight: view.getUint32(0, true),
    price: view.getUint32(4, true),
    outcome: view.getUint8(8) as 0 | 1,
  };
}

/**
 * Reverse bytes of a hex string (for tokenCategory conversion)
 * Wallets/explorers use reversed byte order for txid/category
 */
export function reverseHex(hex: string): string {
  const bytes = libHexToBin(hex);
  const reversed = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    reversed[i] = bytes[bytes.length - 1 - i];
  }
  return libBinToHex(reversed);
}

// Log wallet info for debugging
export function logWallet(name: string, wallet: Wallet): void {
  console.log(`\n=== ${name} Wallet ===`);
  console.log(`Address: ${wallet.address}`);
  console.log(`Token Address: ${wallet.tokenAddress}`);
  console.log(`Public Key: ${wallet.publicKeyHex}`);
  console.log(`PKH: ${wallet.publicKeyHashHex}`);
  console.log(`Private Key: ${wallet.privateKeyHex}`);
}

/**
 * Token genesis result type
 */
export interface TokenGenesisResult {
  /** Transaction ID of genesis tx (human-readable, reversed) */
  txid: string;
  /** Token category as bytes (little-endian, used in contracts) */
  categoryBytes: Uint8Array;
  /** Token category as hex string */
  categoryHex: string;
}

/**
 * Create a token genesis transaction
 * 
 * This creates a new CashToken category by spending a UTXO and creating
 * a minting NFT. The txid of this transaction becomes the token category.
 * 
 * @param provider - Network provider (chipnet)
 * @param wallet - Wallet to fund the genesis
 * @param recipientAddress - Where to send the minting NFT (usually a contract)
 * @returns Genesis result with txid and category info
 */
export async function createTokenGenesis(
  provider: any, // ElectrumNetworkProvider
  wallet: Wallet,
  recipientAddress: string,
): Promise<TokenGenesisResult> {
  // Import TransactionBuilder dynamically to avoid circular deps
  const { TransactionBuilder, SignatureTemplate } = await import('cashscript');
  
  // Get wallet UTXOs
  const utxos = await provider.getUtxos(wallet.address);
  if (utxos.length === 0) {
    throw new Error(`No UTXOs found for wallet ${wallet.address}`);
  }
  
  // Find a suitable UTXO (needs enough for fee + dust)
  const minValue = 2000n; // 1000 dust + 1000 fee
  const fundingUtxo = utxos.find((u: any) => u.satoshis >= minValue);
  if (!fundingUtxo) {
    throw new Error(`No UTXO with sufficient balance (need ${minValue} sats)`);
  }
  
  // The token category will be this UTXO's txid (reversed)
  // We need to create a transaction that spends this UTXO and creates tokens
  const sigTemplate = new SignatureTemplate(wallet.privateKey);
  
  // Build genesis transaction
  const tx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: recipientAddress,
      amount: 1000n,
      token: {
        category: fundingUtxo.txid, // Category = input txid
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), // Initial state
        },
      },
    });
  
  // Add change output if needed
  const change = BigInt(fundingUtxo.satoshis) - 1000n - 500n; // dust + fee
  if (change > 546n) {
    tx.addOutput({
      to: wallet.address,
      amount: change,
    });
  }
  
  // Send the transaction
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  // Category bytes are the genesis txid in little-endian (reversed)
  const categoryBytes = libHexToBin(reverseHex(fundingUtxo.txid));
  
  return {
    txid,
    categoryBytes,
    categoryHex: libBinToHex(categoryBytes),
  };
}

/**
 * Create oracle resolution message
 * Format: blockHeight (4 bytes LE) + outcome (1 byte)
 * Note: This is a simplified format for the MVP (no price data)
 */
export function createResolutionMessage(blockHeight: number, outcome: 0 | 1): Uint8Array {
  const buffer = new ArrayBuffer(5);
  const view = new DataView(buffer);
  
  view.setUint32(0, blockHeight, true); // little-endian
  view.setUint8(4, outcome);
  
  return new Uint8Array(buffer);
}

/**
 * Sign a resolution message with oracle key
 */
export function signResolution(
  privateKey: Uint8Array,
  blockHeight: number,
  outcome: 0 | 1
): { message: Uint8Array; signature: Uint8Array } {
  const message = createResolutionMessage(blockHeight, outcome);
  const signature = signData(privateKey, message);
  return { message, signature };
}

// Main function to display test wallets
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('=== Chipnet Test Wallets ===');
  console.log('Network:', NETWORK);
  
  logWallet('Alice', alice);
  logWallet('Bob', bob);
  logWallet('Oracle', oracle);
  
  console.log('\n=== Faucet ===');
  console.log('Get chipnet BCH from: https://tbch.googol.cash/');
  console.log('Or: https://faucet.fullstack.cash/');
}

