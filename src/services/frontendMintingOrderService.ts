/**
 * Frontend MintingOrder Service
 * 
 * Builds unsigned transactions for MintingOrder covenant operations,
 * designed to work with WalletConnect's bch_signTransaction method.
 * 
 * This service does NOT sign or broadcast transactions - it only builds
 * the transaction structure that gets sent to the wallet for signing.
 */

import {
  binToHex,
  hexToBin,
  hash160,
  encodeTransaction,
  decodeTransaction,
  cashAddressToLockingBytecode,
  addressContentsToLockingBytecode,
  lockingBytecodeToCashAddress,
  encodeCashAddress,
  CashAddressNetworkPrefix,
  CashAddressType,
} from '@bitauth/libauth';
import { ElectrumNetworkProvider, Utxo, Contract } from 'cashscript';
import MintingOrderArtifact from '../../artifacts/MintingOrder.json';
import { getCoordinatorConfig, CoordinatorConfig } from './coordinatorApi';
import type { WcTransactionObject } from '../wallet/walletconnect';

// =============================================================================
// Types
// =============================================================================

export interface LockMusdParams {
  /** Amount of outcome tokens to buy (in raw units, e.g., 100000 = 1 share) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE units (e.g., 60000000 = $0.60) */
  pricePerToken: bigint;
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

export interface LockMusdResult {
  /** WalletConnect transaction object (send to wallet for signing) */
  wcTransaction: WcTransactionObject;
  /** Covenant token address (where MUSD will be locked) */
  covenantAddress: string;
  /** Amount of MUSD being locked */
  musdToLock: bigint;
  /** Contract parameters for order submission */
  covenantParams: {
    makerPkh: string;
    coordinatorPkh: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
  /** Output index of the covenant in the transaction */
  covenantVout: number;
}

export interface CancelMintingOrderParams {
  /** Covenant UTXO to cancel */
  covenantUtxo: Utxo;
  /** Maker's public key (must match covenant) */
  makerPublicKey: string;
  /** Maker's token address (where MUSD will be returned) */
  makerTokenAddress: string;
  /** Contract parameters (from original lock) */
  covenantParams: {
    makerPkh: string;
    coordinatorPkh: string;
    pricePerToken: string;
    makerTokenPkh: string;
    musdCategory: string;
  };
  /** Optional BCH UTXO for fees */
  feeUtxo?: Utxo;
}

export interface CancelMintingOrderResult {
  /** WalletConnect transaction object */
  wcTransaction: WcTransactionObject;
  /** Amount of MUSD being returned */
  musdReturned: bigint;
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

/** Minimum sats for covenant output */
const COVENANT_DUST = 1000n;

/** Fee per transaction (conservative estimate for covenant TXs) */
const TX_FEE = 3000n;

// Cached coordinator config
let cachedCoordinatorConfig: CoordinatorConfig | null = null;

// =============================================================================
// Coordinator Config
// =============================================================================

/**
 * Get coordinator config (cached)
 */
export async function getCoordinatorPkh(): Promise<string> {
  if (!cachedCoordinatorConfig) {
    cachedCoordinatorConfig = await getCoordinatorConfig();
  }
  return cachedCoordinatorConfig.coordinatorPkh;
}

/**
 * Get MUSD category from coordinator (cached)
 */
export async function getMusdCategory(): Promise<string> {
  if (!cachedCoordinatorConfig) {
    cachedCoordinatorConfig = await getCoordinatorConfig();
  }
  return cachedCoordinatorConfig.musdCategory;
}

/**
 * Clear cached coordinator config (call if coordinator restarts)
 */
export function clearCoordinatorConfigCache(): void {
  cachedCoordinatorConfig = null;
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Calculate MUSD amount needed for an order
 */
/**
 * Calculate MUSD required for an order.
 * 
 * Formula: shares × pricePerShare = MUSD cost
 * 
 * Where:
 * - tokenAmount is in raw units (TOKEN_SCALE = 100,000 per share)
 * - pricePerToken is in PRICE_SCALE units (100,000,000 = $1.00)
 * - Result is in raw MUSD units (ONE_MUSD = 1,000,000 per 1 MUSD)
 */
export function calculateMusdRequired(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // tokenAmount * pricePerToken gives us (shares * TOKEN_SCALE) * (USD * PRICE_SCALE)
  // We need to convert to raw MUSD: shares * USD * ONE_MUSD
  // So: (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE)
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
 * Get P2PKH locking bytecode from public key hash
 */
function createP2PKHLockingBytecode(pkh: Uint8Array): Uint8Array {
  // OP_DUP OP_HASH160 <20 bytes> OP_EQUALVERIFY OP_CHECKSIG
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
 * Extract PKH from a CashAddress
 */
function addressToPkh(address: string): Uint8Array {
  const result = cashAddressToLockingBytecode(address);
  if (typeof result === 'string') {
    throw new Error(`Invalid address: ${result}`);
  }
  // Locking bytecode is: 76 a9 14 <20 bytes PKH> 88 ac
  // PKH starts at byte 3
  return result.bytecode.slice(3, 23);
}

/**
 * Create covenant locking bytecode
 * 
 * Uses CashScript's Contract class to get the correct bytecode.
 */
function createCovenantLockingBytecode(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  coordinatorPkh: Uint8Array,
  pricePerToken: bigint,
  makerTokenPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
): { address: string; tokenAddress: string; lockingBytecode: Uint8Array } {
  const contract = new Contract(
    MintingOrderArtifact,
    [makerPkh, coordinatorPkh, pricePerToken, makerTokenPkh, musdCategoryBytes],
    { provider },
  );
  
  // Get the redeemScript from the contract
  // CashScript contract addresses are P2SH, so we need to get the underlying script
  const addressResult = cashAddressToLockingBytecode(contract.tokenAddress);
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to parse covenant address: ${addressResult}`);
  }
  
  return {
    address: contract.address,
    tokenAddress: contract.tokenAddress,
    lockingBytecode: addressResult.bytecode,
  };
}

// =============================================================================
// Transaction Building
// =============================================================================

/**
 * Build unsigned transaction to lock MUSD in a MintingOrder covenant
 * 
 * Returns a WalletConnect-compatible transaction object that the wallet
 * will sign and broadcast.
 */
export async function buildLockMusdTransaction(
  provider: ElectrumNetworkProvider,
  params: LockMusdParams,
): Promise<LockMusdResult> {
  const {
    tokenAmount,
    pricePerToken,
    makerPublicKey,
    makerAddress,
    makerTokenAddress,
    musdUtxo,
    feeUtxo,
  } = params;
  
  // Calculate MUSD to lock
  const musdToLock = calculateMusdRequired(tokenAmount, pricePerToken);
  
  console.log('[FrontendMintingOrder] Building lock transaction:');
  console.log(`  Token amount: ${tokenAmount}`);
  console.log(`  Price per token: ${pricePerToken}`);
  console.log(`  MUSD to lock: ${musdToLock}`);
  
  // Validate MUSD UTXO
  if (!musdUtxo.token) {
    throw new Error('MUSD UTXO has no token');
  }
  if (musdUtxo.token.amount < musdToLock) {
    throw new Error(`Insufficient MUSD: have ${musdUtxo.token.amount}, need ${musdToLock}`);
  }
  
  // Get coordinator config
  const coordinatorPkh = await getCoordinatorPkh();
  const musdCategory = await getMusdCategory();
  
  // Derive maker's PKH
  const makerPkhBytes = hash160(hexToBin(makerPublicKey));
  const makerPkhHex = binToHex(makerPkhBytes);
  const coordinatorPkhBytes = hexToBin(coordinatorPkh);
  const musdCategoryBytes = categoryTxidToBytes(musdCategory);
  
  // Create covenant
  const covenant = createCovenantLockingBytecode(
    provider,
    makerPkhBytes,
    coordinatorPkhBytes,
    pricePerToken,
    makerPkhBytes, // Same PKH for receiving tokens
    musdCategoryBytes,
  );
  
  console.log(`  Covenant address: ${covenant.tokenAddress}`);
  
  // Helper to format bytecode as stringified Uint8Array (Cashonize format)
  // Format: <Uint8Array: 0x...hex...>
  const formatBytecode = (bytes: Uint8Array): string => {
    return `<Uint8Array: 0x${binToHex(bytes)}>`;
  };
  
  // Get locking bytecodes
  const musdInputLockingBytecode = cashAddressToLockingBytecode(makerTokenAddress);
  if (typeof musdInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker token address: ${musdInputLockingBytecode}`);
  }
  
  const feeInputLockingBytecode = cashAddressToLockingBytecode(makerAddress);
  if (typeof feeInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker address: ${feeInputLockingBytecode}`);
  }
  
  // Build sourceOutputs with merged input+output info (Cashonize format)
  // Each sourceOutput needs: input reference + previous output info
  // Bytecode values must be in stringified Uint8Array format: <Uint8Array: 0x...>
  const sourceOutputs: any[] = [];
  
  // Source output 0: MUSD UTXO
  sourceOutputs.push({
    // Input reference info
    outpointIndex: musdUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(musdUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>', // Empty, wallet fills this
    // Previous output info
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
  
  // Build transaction inputs (same structure)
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
  
  // Build WalletConnect transaction object (Cashonize format)
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: true,
    userPrompt: `Lock ${Number(musdToLock) / 1000000} MUSD in prediction market order covenant`,
  };
  
  return {
    wcTransaction,
    covenantAddress: covenant.tokenAddress,
    musdToLock,
    covenantParams: {
      makerPkh: makerPkhHex,
      coordinatorPkh,
      pricePerToken: pricePerToken.toString(),
      makerTokenPkh: makerPkhHex,
      musdCategory: binToHex(musdCategoryBytes),
    },
    covenantVout: 0,
  };
}

/**
 * Build unsigned transaction to cancel a MintingOrder and reclaim MUSD
 * 
 * NOTE: This is complex because it requires spending from a covenant,
 * which requires the unlock script to be built with contract awareness.
 * For now, this returns the basic structure - the actual implementation
 * will need to use CashScript's contract.unlock functionality.
 * 
 * TODO: This needs more work to properly build covenant unlock scripts
 */
export async function buildCancelTransaction(
  provider: ElectrumNetworkProvider,
  params: CancelMintingOrderParams,
): Promise<CancelMintingOrderResult> {
  const {
    covenantUtxo,
    makerPublicKey,
    makerTokenAddress,
    covenantParams,
    feeUtxo,
  } = params;
  
  if (!covenantUtxo.token) {
    throw new Error('Covenant UTXO has no token');
  }
  
  const musdReturned = covenantUtxo.token.amount;
  const musdCategory = await getMusdCategory();
  
  console.log('[FrontendMintingOrder] Building cancel transaction:');
  console.log(`  MUSD to return: ${musdReturned}`);
  
  // Get maker's locking bytecode
  const makerLockingResult = cashAddressToLockingBytecode(makerTokenAddress);
  if (typeof makerLockingResult === 'string') {
    throw new Error(`Invalid maker address: ${makerLockingResult}`);
  }
  
  // Recreate covenant contract for unlock script generation
  const makerPkhBytes = hexToBin(covenantParams.makerPkh);
  const coordinatorPkhBytes = hexToBin(covenantParams.coordinatorPkh);
  const musdCategoryBytes = hexToBin(covenantParams.musdCategory);
  const pricePerToken = BigInt(covenantParams.pricePerToken);
  
  // Build inputs
  const inputs: any[] = [];
  const sourceOutputs: any[] = [];
  
  // Input 0: Covenant UTXO
  // Note: The wallet needs to know this is a covenant spend
  // The actual unlocking bytecode will be built differently for covenants
  inputs.push({
    outpointIndex: covenantUtxo.vout,
    outpointTransactionHash: hexToBin(covenantUtxo.txid),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: new Uint8Array(), // Will be filled by specialized covenant signing
  });
  
  // Get covenant locking bytecode
  const covenant = createCovenantLockingBytecode(
    provider,
    makerPkhBytes,
    coordinatorPkhBytes,
    pricePerToken,
    makerPkhBytes,
    musdCategoryBytes,
  );
  
  sourceOutputs.push({
    lockingBytecode: covenant.lockingBytecode,
    valueSatoshis: covenantUtxo.satoshis,
    token: {
      category: hexToBin(covenantUtxo.token.category),
      amount: covenantUtxo.token.amount,
    },
  });
  
  // Input 1: Fee UTXO (required for cancel)
  if (!feeUtxo) {
    throw new Error('Fee UTXO required for cancel transaction');
  }
  
  inputs.push({
    outpointIndex: feeUtxo.vout,
    outpointTransactionHash: hexToBin(feeUtxo.txid),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: new Uint8Array(),
  });
  
  // Derive fee address from pubkey
  const makerPkh = hash160(hexToBin(makerPublicKey));
  const makerP2PKH = createP2PKHLockingBytecode(makerPkh);
  
  sourceOutputs.push({
    lockingBytecode: makerP2PKH,
    valueSatoshis: feeUtxo.satoshis,
  });
  
  // Build outputs - MintingOrder.cancel() requires exactly 1 output
  const totalBchIn = covenantUtxo.satoshis + feeUtxo.satoshis;
  const outputSats = totalBchIn - TX_FEE;
  
  const outputs = [{
    lockingBytecode: makerLockingResult.bytecode,
    valueSatoshis: outputSats,
    token: {
      category: hexToBin(musdCategory),
      amount: musdReturned,
    },
  }];
  
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: true,
    userPrompt: `Cancel order and return ${Number(musdReturned) / 1000000} MUSD`,
  };
  
  return {
    wcTransaction,
    musdReturned,
  };
}

// =============================================================================
// Helper Functions for Frontend
// =============================================================================

/**
 * Get user's MUSD UTXOs
 */
export async function getUserMusdUtxos(
  provider: ElectrumNetworkProvider,
  tokenAddress: string,
): Promise<Utxo[]> {
  const musdCategory = await getMusdCategory();
  const utxos = await provider.getUtxos(tokenAddress);
  return utxos.filter(u => u.token?.category === musdCategory);
}

/**
 * Get user's BCH UTXOs (for fees)
 */
export async function getUserBchUtxos(
  provider: ElectrumNetworkProvider,
  address: string,
): Promise<Utxo[]> {
  const utxos = await provider.getUtxos(address);
  return utxos.filter(u => !u.token && u.satoshis > 546n);
}

/**
 * Find the best MUSD UTXO for a given amount
 */
export function findBestMusdUtxo(
  utxos: Utxo[],
  requiredAmount: bigint,
): Utxo | null {
  // Sort by amount (smallest first that's >= required)
  const sorted = utxos
    .filter(u => u.token && u.token.amount >= requiredAmount)
    .sort((a, b) => Number(a.token!.amount - b.token!.amount));
  
  return sorted[0] || null;
}

/**
 * Find a BCH UTXO for fees
 */
export function findFeeUtxo(
  utxos: Utxo[],
  minAmount: bigint = TX_FEE + 1000n,
): Utxo | null {
  return utxos.find(u => u.satoshis >= minAmount) || null;
}

