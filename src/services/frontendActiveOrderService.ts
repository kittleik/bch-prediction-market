/**
 * Frontend Active Order Service
 * 
 * Builds unsigned transactions for BuyOrder and SellOrder covenant operations
 * on activated markets, designed to work with WalletConnect's bch_signTransaction.
 * 
 * BuyOrder: Locks MUSD, wants to buy outcome tokens
 * SellOrder: Locks outcome tokens, wants to sell for MUSD
 * 
 * This service does NOT sign or broadcast transactions - it only builds
 * the transaction structure that gets sent to the wallet for signing.
 */

import {
  binToHex,
  hexToBin,
  hash160,
  cashAddressToLockingBytecode,
} from '@bitauth/libauth';
import { ElectrumNetworkProvider, Utxo, Contract } from 'cashscript';
import BuyOrderArtifact from '../../artifacts/BuyOrder.json';
import SellOrderArtifact from '../../artifacts/SellOrder.json';
import { getMusdCategory } from './frontendMintingOrderService';
import type { WcTransactionObject } from '../wallet/walletconnect';

// =============================================================================
// Types
// =============================================================================

export interface LockBuyOrderParams {
  /** Amount of outcome tokens to buy (in raw units, e.g., 100000 = 1 share) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE units (e.g., 60000000 = $0.60) */
  pricePerToken: bigint;
  /** Outcome token category to buy (YES or NO token category) */
  tokenCategory: string;
  /** Maker's public key (33 bytes hex) */
  makerPublicKey: string;
  /** Maker's CashAddress (bchtest:qz...) */
  makerAddress: string;
  /** Maker's token-aware address (bchtest:zz...) */
  makerTokenAddress: string;
  /** MUSD UTXO to lock (must have sufficient balance) */
  musdUtxo: Utxo;
  /** Optional BCH UTXO for transaction fees */
  feeUtxo?: Utxo;
}

export interface LockBuyOrderResult {
  /** WalletConnect transaction object (send to wallet for signing) */
  wcTransaction: WcTransactionObject;
  /** Covenant token address (where MUSD will be locked) */
  covenantAddress: string;
  /** Amount of MUSD being locked */
  musdToLock: bigint;
  /** Contract parameters for order submission */
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
  /** Output index of the covenant in the transaction */
  covenantVout: number;
}

export interface LockSellOrderParams {
  /** Amount of outcome tokens to sell (in raw units) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE units */
  pricePerToken: bigint;
  /** Outcome token category being sold */
  tokenCategory: string;
  /** Maker's public key (33 bytes hex) */
  makerPublicKey: string;
  /** Maker's CashAddress (bchtest:qz...) */
  makerAddress: string;
  /** Maker's token-aware address (bchtest:zz...) */
  makerTokenAddress: string;
  /** Token UTXO to lock (must have sufficient tokens) */
  tokenUtxo: Utxo;
  /** Optional BCH UTXO for transaction fees */
  feeUtxo?: Utxo;
}

export interface LockSellOrderResult {
  /** WalletConnect transaction object */
  wcTransaction: WcTransactionObject;
  /** Covenant token address (where tokens will be locked) */
  covenantAddress: string;
  /** Amount of tokens being locked */
  tokensToLock: bigint;
  /** Contract parameters for order submission */
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerMusdPkh: string;
    musdCategory: string;
  };
  /** Output index of the covenant in the transaction */
  covenantVout: number;
}

export interface CancelActiveOrderParams {
  /** Covenant UTXO to cancel */
  covenantUtxo: Utxo;
  /** Type of covenant */
  covenantType: 'buy' | 'sell';
  /** Maker's public key (must match covenant) */
  makerPublicKey: string;
  /** Maker's address (where funds will be returned) */
  makerAddress: string;
  /** Maker's token address (for token returns) */
  makerTokenAddress: string;
  /** Contract parameters (from original lock) */
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh?: string;  // For BuyOrder
    makerMusdPkh?: string;   // For SellOrder
    musdCategory: string;
  };
  /** BCH UTXO for fees (required) */
  feeUtxo: Utxo;
}

export interface CancelActiveOrderResult {
  /** WalletConnect transaction object */
  wcTransaction: WcTransactionObject;
  /** Amount being returned (MUSD for BuyOrder, tokens for SellOrder) */
  amountReturned: bigint;
}

// =============================================================================
// Constants
// =============================================================================

/** TOKEN_SCALE: 100,000 raw units = 1 share */
export const TOKEN_SCALE = 100000n;

/** PRICE_SCALE: 100,000,000 = $1.00 USD */
export const PRICE_SCALE = 100000000n;

/** ONE_MUSD: 1,000,000 raw units = 1 MUSD (6 decimals) */
export const ONE_MUSD = 1000000n;

/**
 * Convert price from PRICE_SCALE format to contract format
 * 
 * Contract expects: fillAmount * pricePerToken = musdAmount
 * Where:
 * - fillAmount is in TOKEN_SCALE units (e.g., 1,000,000 for 10 tokens)
 * - musdAmount is in raw MUSD (e.g., 6,000,000 for 6 MUSD)
 * - pricePerToken is raw MUSD per TOKEN_SCALE unit
 * 
 * Example for $0.60 per token:
 * - priceInPriceScale = 60,000,000 ($0.60 in PRICE_SCALE)
 * - For 10 tokens: fillAmount = 1,000,000, musdAmount = 6,000,000
 * - pricePerToken = 6,000,000 / 1,000,000 = 6
 * 
 * Formula: (priceInPriceScale * ONE_MUSD) / (PRICE_SCALE * TOKEN_SCALE)
 *        = (60M * 1M) / (100M * 100K) = 60T / 10T = 6 ✓
 */
export function priceToContractFormat(priceInPriceScale: bigint): bigint {
  return (priceInPriceScale * ONE_MUSD) / (PRICE_SCALE * TOKEN_SCALE);
}

/** Minimum sats for covenant output */
const COVENANT_DUST = 1000n;

/** Fee per transaction (conservative estimate for covenant TXs) */
const TX_FEE = 3000n;

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Calculate MUSD required for a buy order
 */
export function calculateMusdForBuyOrder(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE)
  return (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
}

/**
 * Calculate MUSD received from a sell order
 */
export function calculateMusdFromSellOrder(tokenAmount: bigint, pricePerToken: bigint): bigint {
  return (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
}

/**
 * Reverse hex string byte order (for category conversion)
 */
function reverseHex(hex: string): string {
  return hex.match(/../g)!.reverse().join('');
}

/**
 * Convert category from txid format (BE) to contract format (LE)
 */
function categoryTxidToBytes(categoryTxid: string): Uint8Array {
  return hexToBin(reverseHex(categoryTxid));
}

/**
 * Format bytecode as stringified Uint8Array (Cashonize format)
 * Format: <Uint8Array: 0x...hex...>
 */
function formatBytecode(bytes: Uint8Array): string {
  return `<Uint8Array: 0x${binToHex(bytes)}>`;
}

/**
 * Get P2PKH locking bytecode from public key hash
 */
function createP2PKHLockingBytecode(pkh: Uint8Array): Uint8Array {
  return new Uint8Array([
    0x76, // OP_DUP
    0xa9, // OP_HASH160
    0x14, // Push 20 bytes
    ...pkh,
    0x88, // OP_EQUALVERIFY
    0xac, // OP_CHECKSIG
  ]);
}

/**
 * Create BuyOrder covenant
 */
function createBuyOrderCovenant(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerTokenPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
): { address: string; tokenAddress: string; lockingBytecode: Uint8Array } {
  const contract = new Contract(
    BuyOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerTokenPkh, musdCategoryBytes],
    { provider },
  );
  
  const addressResult = cashAddressToLockingBytecode(contract.tokenAddress);
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to parse BuyOrder covenant address: ${addressResult}`);
  }
  
  return {
    address: contract.address,
    tokenAddress: contract.tokenAddress,
    lockingBytecode: addressResult.bytecode,
  };
}

/**
 * Create SellOrder covenant
 */
function createSellOrderCovenant(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerMusdPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
): { address: string; tokenAddress: string; lockingBytecode: Uint8Array } {
  const contract = new Contract(
    SellOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerMusdPkh, musdCategoryBytes],
    { provider },
  );
  
  const addressResult = cashAddressToLockingBytecode(contract.tokenAddress);
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to parse SellOrder covenant address: ${addressResult}`);
  }
  
  return {
    address: contract.address,
    tokenAddress: contract.tokenAddress,
    lockingBytecode: addressResult.bytecode,
  };
}

// =============================================================================
// BuyOrder Lock Transaction
// =============================================================================

/**
 * Build unsigned transaction to lock MUSD in a BuyOrder covenant
 * 
 * BuyOrder: User locks MUSD, wants to buy outcome tokens
 */
export async function buildLockBuyOrderTransaction(
  provider: ElectrumNetworkProvider,
  params: LockBuyOrderParams,
): Promise<LockBuyOrderResult> {
  const {
    tokenAmount,
    pricePerToken,
    tokenCategory,
    makerPublicKey,
    makerAddress,
    makerTokenAddress,
    musdUtxo,
    feeUtxo,
  } = params;
  
  // Calculate MUSD to lock
  const musdToLock = calculateMusdForBuyOrder(tokenAmount, pricePerToken);
  
  console.log('[FrontendActiveOrder] Building BuyOrder lock transaction:');
  console.log(`  Token amount: ${tokenAmount}`);
  console.log(`  Price per token: ${pricePerToken}`);
  console.log(`  MUSD to lock: ${musdToLock}`);
  console.log(`  Token category: ${tokenCategory}`);
  
  // Validate MUSD UTXO
  if (!musdUtxo.token) {
    throw new Error('MUSD UTXO has no token');
  }
  if (musdUtxo.token.amount < musdToLock) {
    throw new Error(`Insufficient MUSD: have ${musdUtxo.token.amount}, need ${musdToLock}`);
  }
  
  // Get MUSD category
  const musdCategory = await getMusdCategory();
  
  // Derive maker's PKH
  const makerPkhBytes = hash160(hexToBin(makerPublicKey));
  const makerPkhHex = binToHex(makerPkhBytes);
  const tokenCategoryBytes = categoryTxidToBytes(tokenCategory);
  const musdCategoryBytes = categoryTxidToBytes(musdCategory);
  
  // Convert price to contract format
  // Contract expects: fillAmount * pricePerToken = musdAmount
  const pricePerTokenContract = priceToContractFormat(pricePerToken);
  console.log(`  Price (PRICE_SCALE): ${pricePerToken}`);
  console.log(`  Price (contract format): ${pricePerTokenContract}`);
  
  // Create covenant with contract-compatible price
  const covenant = createBuyOrderCovenant(
    provider,
    makerPkhBytes,
    tokenCategoryBytes,
    pricePerTokenContract,
    makerPkhBytes, // Same PKH for receiving tokens
    musdCategoryBytes,
  );
  
  console.log(`  Covenant address: ${covenant.tokenAddress}`);
  
  // Get locking bytecodes
  const musdInputLockingBytecode = cashAddressToLockingBytecode(makerTokenAddress);
  if (typeof musdInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker token address: ${musdInputLockingBytecode}`);
  }
  
  const feeInputLockingBytecode = cashAddressToLockingBytecode(makerAddress);
  if (typeof feeInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker address: ${feeInputLockingBytecode}`);
  }
  
  // Build sourceOutputs (Cashonize format)
  const sourceOutputs: any[] = [];
  
  // Source output 0: MUSD UTXO
  sourceOutputs.push({
    outpointIndex: musdUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(musdUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>',
    lockingBytecode: formatBytecode(musdInputLockingBytecode.bytecode),
    valueSatoshis: musdUtxo.satoshis,
    token: {
      category: formatBytecode(hexToBin(musdUtxo.token.category)),
      amount: musdUtxo.token.amount,
    },
  });
  
  // Source output 1: BCH for fees (if provided)
  if (feeUtxo) {
    sourceOutputs.push({
      outpointIndex: feeUtxo.vout,
      outpointTransactionHash: formatBytecode(hexToBin(feeUtxo.txid)),
      sequenceNumber: 0xfffffffe,
      unlockingBytecode: '<Uint8Array: 0x>',
      lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
      valueSatoshis: feeUtxo.satoshis,
    });
  }
  
  // Build transaction inputs
  const inputs = sourceOutputs.map(so => ({
    outpointIndex: so.outpointIndex,
    outpointTransactionHash: so.outpointTransactionHash,
    sequenceNumber: so.sequenceNumber,
    unlockingBytecode: so.unlockingBytecode,
  }));
  
  // Build outputs
  const outputs: any[] = [];
  
  // Output 0: MUSD to covenant
  outputs.push({
    lockingBytecode: formatBytecode(covenant.lockingBytecode),
    valueSatoshis: COVENANT_DUST,
    token: {
      category: formatBytecode(hexToBin(musdCategory)),
      amount: musdToLock,
    },
  });
  
  // Output 1: Excess MUSD back to maker (if any)
  const excessMusd = musdUtxo.token.amount - musdToLock;
  if (excessMusd > 0n) {
    outputs.push({
      lockingBytecode: formatBytecode(musdInputLockingBytecode.bytecode),
      valueSatoshis: 800n,
      token: {
        category: formatBytecode(hexToBin(musdCategory)),
        amount: excessMusd,
      },
    });
  }
  
  // Output 2: BCH change (if any)
  const totalBchIn = musdUtxo.satoshis + (feeUtxo?.satoshis ?? 0n);
  const bchUsed = COVENANT_DUST + (excessMusd > 0n ? 800n : 0n) + TX_FEE;
  const bchChange = totalBchIn - bchUsed;
  
  if (bchChange > 546n) {
    outputs.push({
      lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
      valueSatoshis: bchChange,
    });
  }
  
  // Build WalletConnect transaction object
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: true,
    userPrompt: `Lock ${Number(musdToLock) / 1000000} MUSD to buy ${Number(tokenAmount) / 100000} outcome tokens`,
  };
  
  return {
    wcTransaction,
    covenantAddress: covenant.tokenAddress,
    musdToLock,
    covenantParams: {
      makerPkh: makerPkhHex,
      tokenCategory: binToHex(tokenCategoryBytes),
      // Store contract-format price (used to reconstruct covenant in coordinator)
      pricePerToken: pricePerTokenContract.toString(),
      makerTokenPkh: makerPkhHex,
      musdCategory: binToHex(musdCategoryBytes),
    },
    covenantVout: 0,
  };
}

// =============================================================================
// SellOrder Lock Transaction
// =============================================================================

/**
 * Build unsigned transaction to lock tokens in a SellOrder covenant
 * 
 * SellOrder: User locks outcome tokens, wants to sell for MUSD
 */
export async function buildLockSellOrderTransaction(
  provider: ElectrumNetworkProvider,
  params: LockSellOrderParams,
): Promise<LockSellOrderResult> {
  const {
    tokenAmount,
    pricePerToken,
    tokenCategory,
    makerPublicKey,
    makerAddress,
    makerTokenAddress,
    tokenUtxo,
    feeUtxo,
  } = params;
  
  console.log('[FrontendActiveOrder] Building SellOrder lock transaction:');
  console.log(`  Token amount: ${tokenAmount}`);
  console.log(`  Price per token: ${pricePerToken}`);
  console.log(`  Token category: ${tokenCategory}`);
  
  // Validate token UTXO
  if (!tokenUtxo.token) {
    throw new Error('Token UTXO has no token');
  }
  if (tokenUtxo.token.category !== tokenCategory) {
    throw new Error(`Wrong token category: have ${tokenUtxo.token.category}, need ${tokenCategory}`);
  }
  if (tokenUtxo.token.amount < tokenAmount) {
    throw new Error(`Insufficient tokens: have ${tokenUtxo.token.amount}, need ${tokenAmount}`);
  }
  
  // Get MUSD category
  const musdCategory = await getMusdCategory();
  
  // Derive maker's PKH
  const makerPkhBytes = hash160(hexToBin(makerPublicKey));
  const makerPkhHex = binToHex(makerPkhBytes);
  const tokenCategoryBytes = categoryTxidToBytes(tokenCategory);
  const musdCategoryBytes = categoryTxidToBytes(musdCategory);
  
  // Convert price to contract format
  const pricePerTokenContract = priceToContractFormat(pricePerToken);
  console.log(`  Price (PRICE_SCALE): ${pricePerToken}`);
  console.log(`  Price (contract format): ${pricePerTokenContract}`);
  
  // Create covenant with contract-compatible price
  const covenant = createSellOrderCovenant(
    provider,
    makerPkhBytes,
    tokenCategoryBytes,
    pricePerTokenContract,
    makerPkhBytes, // Same PKH for receiving MUSD
    musdCategoryBytes,
  );
  
  console.log(`  Covenant address: ${covenant.tokenAddress}`);
  
  // Get locking bytecodes
  const tokenInputLockingBytecode = cashAddressToLockingBytecode(makerTokenAddress);
  if (typeof tokenInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker token address: ${tokenInputLockingBytecode}`);
  }
  
  const feeInputLockingBytecode = cashAddressToLockingBytecode(makerAddress);
  if (typeof feeInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker address: ${feeInputLockingBytecode}`);
  }
  
  // Build sourceOutputs (Cashonize format)
  const sourceOutputs: any[] = [];
  
  // Source output 0: Token UTXO
  sourceOutputs.push({
    outpointIndex: tokenUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(tokenUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>',
    lockingBytecode: formatBytecode(tokenInputLockingBytecode.bytecode),
    valueSatoshis: tokenUtxo.satoshis,
    token: {
      category: formatBytecode(hexToBin(tokenUtxo.token.category)),
      amount: tokenUtxo.token.amount,
    },
  });
  
  // Source output 1: BCH for fees (if provided)
  if (feeUtxo) {
    sourceOutputs.push({
      outpointIndex: feeUtxo.vout,
      outpointTransactionHash: formatBytecode(hexToBin(feeUtxo.txid)),
      sequenceNumber: 0xfffffffe,
      unlockingBytecode: '<Uint8Array: 0x>',
      lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
      valueSatoshis: feeUtxo.satoshis,
    });
  }
  
  // Build transaction inputs
  const inputs = sourceOutputs.map(so => ({
    outpointIndex: so.outpointIndex,
    outpointTransactionHash: so.outpointTransactionHash,
    sequenceNumber: so.sequenceNumber,
    unlockingBytecode: so.unlockingBytecode,
  }));
  
  // Build outputs
  const outputs: any[] = [];
  
  // Output 0: Tokens to covenant
  outputs.push({
    lockingBytecode: formatBytecode(covenant.lockingBytecode),
    valueSatoshis: COVENANT_DUST,
    token: {
      category: formatBytecode(hexToBin(tokenCategory)),
      amount: tokenAmount,
    },
  });
  
  // Output 1: Excess tokens back to maker (if any)
  const excessTokens = tokenUtxo.token.amount - tokenAmount;
  if (excessTokens > 0n) {
    outputs.push({
      lockingBytecode: formatBytecode(tokenInputLockingBytecode.bytecode),
      valueSatoshis: 800n,
      token: {
        category: formatBytecode(hexToBin(tokenCategory)),
        amount: excessTokens,
      },
    });
  }
  
  // Output 2: BCH change (if any)
  const totalBchIn = tokenUtxo.satoshis + (feeUtxo?.satoshis ?? 0n);
  const bchUsed = COVENANT_DUST + (excessTokens > 0n ? 800n : 0n) + TX_FEE;
  const bchChange = totalBchIn - bchUsed;
  
  if (bchChange > 546n) {
    outputs.push({
      lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
      valueSatoshis: bchChange,
    });
  }
  
  // Build WalletConnect transaction object
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: true,
    userPrompt: `Lock ${Number(tokenAmount) / 100000} outcome tokens to sell for MUSD`,
  };
  
  return {
    wcTransaction,
    covenantAddress: covenant.tokenAddress,
    tokensToLock: tokenAmount,
    covenantParams: {
      makerPkh: makerPkhHex,
      tokenCategory: binToHex(tokenCategoryBytes),
      // Store contract-format price (used to reconstruct covenant in coordinator)
      pricePerToken: pricePerTokenContract.toString(),
      makerMusdPkh: makerPkhHex,
      musdCategory: binToHex(musdCategoryBytes),
    },
    covenantVout: 0,
  };
}

// =============================================================================
// Cancel Transaction (Both BuyOrder and SellOrder)
// =============================================================================

/**
 * Build unsigned transaction to cancel a BuyOrder or SellOrder
 * 
 * NOTE: Covenant cancellation requires specialized unlock scripts.
 * This builds the basic transaction structure - the actual signing
 * will need wallet support for covenant transactions.
 */
export async function buildCancelActiveOrderTransaction(
  provider: ElectrumNetworkProvider,
  params: CancelActiveOrderParams,
): Promise<CancelActiveOrderResult> {
  const {
    covenantUtxo,
    covenantType,
    makerPublicKey,
    makerAddress,
    makerTokenAddress,
    covenantParams,
    feeUtxo,
  } = params;
  
  if (!covenantUtxo.token) {
    throw new Error('Covenant UTXO has no token');
  }
  
  const amountReturned = covenantUtxo.token.amount;
  const musdCategory = await getMusdCategory();
  
  console.log(`[FrontendActiveOrder] Building ${covenantType} cancel transaction:`);
  console.log(`  Amount to return: ${amountReturned}`);
  
  // Determine return address based on covenant type
  // BuyOrder returns MUSD to token address, SellOrder returns tokens to token address
  const returnAddress = makerTokenAddress;
  const returnLockingResult = cashAddressToLockingBytecode(returnAddress);
  if (typeof returnLockingResult === 'string') {
    throw new Error(`Invalid return address: ${returnLockingResult}`);
  }
  
  // Recreate covenant contract
  const makerPkhBytes = hexToBin(covenantParams.makerPkh);
  const tokenCategoryBytes = hexToBin(covenantParams.tokenCategory);
  const musdCategoryBytes = hexToBin(covenantParams.musdCategory);
  const pricePerToken = BigInt(covenantParams.pricePerToken);
  
  let covenant;
  if (covenantType === 'buy') {
    const makerTokenPkhBytes = hexToBin(covenantParams.makerTokenPkh!);
    covenant = createBuyOrderCovenant(
      provider,
      makerPkhBytes,
      tokenCategoryBytes,
      pricePerToken,
      makerTokenPkhBytes,
      musdCategoryBytes,
    );
  } else {
    const makerMusdPkhBytes = hexToBin(covenantParams.makerMusdPkh!);
    covenant = createSellOrderCovenant(
      provider,
      makerPkhBytes,
      tokenCategoryBytes,
      pricePerToken,
      makerMusdPkhBytes,
      musdCategoryBytes,
    );
  }
  
  // Get fee input locking bytecode
  const feeInputLockingBytecode = cashAddressToLockingBytecode(makerAddress);
  if (typeof feeInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker address: ${feeInputLockingBytecode}`);
  }
  
  // Build sourceOutputs (Cashonize format)
  const sourceOutputs: any[] = [];
  
  // Source output 0: Covenant UTXO
  sourceOutputs.push({
    outpointIndex: covenantUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(covenantUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>', // Will need covenant unlock script
    lockingBytecode: formatBytecode(covenant.lockingBytecode),
    valueSatoshis: covenantUtxo.satoshis,
    token: {
      category: formatBytecode(hexToBin(covenantUtxo.token.category)),
      amount: covenantUtxo.token.amount,
    },
  });
  
  // Source output 1: Fee UTXO
  sourceOutputs.push({
    outpointIndex: feeUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(feeUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>',
    lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
    valueSatoshis: feeUtxo.satoshis,
  });
  
  // Build transaction inputs
  const inputs = sourceOutputs.map(so => ({
    outpointIndex: so.outpointIndex,
    outpointTransactionHash: so.outpointTransactionHash,
    sequenceNumber: so.sequenceNumber,
    unlockingBytecode: so.unlockingBytecode,
  }));
  
  // Build outputs - cancel() requires exactly 1 output
  const totalBchIn = covenantUtxo.satoshis + feeUtxo.satoshis;
  const outputSats = totalBchIn - TX_FEE;
  
  // Determine the return token category based on covenant type
  const returnCategory = covenantType === 'buy' ? musdCategory : covenantParams.tokenCategory;
  
  const outputs = [{
    lockingBytecode: formatBytecode(returnLockingResult.bytecode),
    valueSatoshis: outputSats,
    token: {
      category: formatBytecode(hexToBin(returnCategory)),
      amount: amountReturned,
    },
  }];
  
  // Build WalletConnect transaction object
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: true,
    userPrompt: covenantType === 'buy'
      ? `Cancel buy order and return ${Number(amountReturned) / 1000000} MUSD`
      : `Cancel sell order and return ${Number(amountReturned) / 100000} tokens`,
  };
  
  return {
    wcTransaction,
    amountReturned,
  };
}

// =============================================================================
// Helper Functions for Frontend
// =============================================================================

/**
 * Get user's token UTXOs for a specific category
 */
export async function getUserTokenUtxos(
  provider: ElectrumNetworkProvider,
  tokenAddress: string,
  tokenCategory: string,
): Promise<Utxo[]> {
  const utxos = await provider.getUtxos(tokenAddress);
  return utxos.filter(u => u.token?.category === tokenCategory);
}

/**
 * Find the best token UTXO for a given amount
 */
export function findBestTokenUtxo(
  utxos: Utxo[],
  requiredAmount: bigint,
): Utxo | null {
  const sorted = utxos
    .filter(u => u.token && u.token.amount >= requiredAmount)
    .sort((a, b) => Number(a.token!.amount - b.token!.amount));
  
  return sorted[0] || null;
}

