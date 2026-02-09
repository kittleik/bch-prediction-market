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
import { getFeeWalletPkhBytes } from '../config/feeWallet';
import { TRADING_FEES, calculateMakerFee, calculateTakerFee } from '../config/fees';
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
  /** Coordinator's public key hash (20 bytes hex) for coordinatorCancel */
  coordinatorPkh: string;
  /** Fee type determined by pre-flight check ('maker' = 0.5%, 'taker' = 1.5%). Defaults to 'taker'. */
  feeType?: 'maker' | 'taker';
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
    coordinatorPkh: string;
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
  /** Coordinator's public key hash (20 bytes hex) for coordinatorCancel */
  coordinatorPkh: string;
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
    coordinatorPkh: string;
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
    coordinatorPkh: string;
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
 * Contract now uses: musdAmount = (fillAmount * pricePerShare) / 10,000,000
 * Where pricePerShare is stored in PRICE_SCALE format directly.
 *
 * This preserves full precision for decimal prices like $0.55:
 * - priceInPriceScale = 55,000,000 ($0.55 in PRICE_SCALE)
 * - For 10 tokens: fillAmount = 1,000,000
 * - musdAmount = (1,000,000 * 55,000,000) / 10,000,000 = 5,500,000 ✓
 *
 * No conversion needed - just pass through the PRICE_SCALE value.
 */
export function priceToContractFormat(priceInPriceScale: bigint): bigint {
  // Return price as-is in PRICE_SCALE format
  // The contract handles the division: (fillAmount * pricePerShare) / 10,000,000
  return priceInPriceScale;
}

/** Minimum sats for covenant output */
const COVENANT_DUST = 1000n;

/** Fee per transaction (conservative estimate for covenant TXs) */
const TX_FEE = 3000n;

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Calculate MUSD required for a buy order (including fee)
 *
 * The contract requires: tradeValue + fee to be locked.
 * The feeType is determined by a pre-flight check to the orderbook:
 * - 'maker' (0.5%): Order will wait on the book (no immediate match)
 * - 'taker' (1.5%): Order will match immediately with an existing order
 *
 * @param tokenAmount - Amount of tokens to buy
 * @param pricePerToken - Price per token in PRICE_SCALE
 * @param feeType - 'maker' or 'taker' (determined by pre-flight check, defaults to 'taker' for safety)
 */
export function calculateMusdForBuyOrder(
  tokenAmount: bigint,
  pricePerToken: bigint,
  feeType: 'maker' | 'taker' = 'taker'
): bigint {
  // Calculate base trade value
  const tradeValue = (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
  // Add appropriate fee based on maker/taker status
  const fee = feeType === 'maker'
    ? calculateMakerFee(tradeValue)
    : calculateTakerFee(tradeValue);
  return tradeValue + fee;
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
 *
 * Returns both the P2SH32 locking bytecode (for outputs) and the redeemScript
 * (for sighash computation when signing).
 *
 * BuyOrder contract has 9 parameters including fee configuration.
 */
function createBuyOrderCovenant(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerTokenPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
  coordinatorPkh: Uint8Array,
): { address: string; tokenAddress: string; lockingBytecode: Uint8Array; redeemScript: Uint8Array } {
  const feeRecipientPkh = getFeeWalletPkhBytes();
  console.log('[createBuyOrderCovenant] All 9 params:');
  console.log('  coordinatorPkh:', binToHex(coordinatorPkh));
  console.log('  feeRecipientPkh:', binToHex(feeRecipientPkh));
  console.log('  makerFeeBps:', TRADING_FEES.makerFeeBps, 'takerFeeBps:', TRADING_FEES.takerFeeBps);
  const contract = new Contract(
    BuyOrderArtifact,
    [
      makerPkh,
      tokenCategory,
      pricePerToken,
      makerTokenPkh,
      musdCategoryBytes,
      coordinatorPkh,
      feeRecipientPkh,
      BigInt(TRADING_FEES.makerFeeBps),
      BigInt(TRADING_FEES.takerFeeBps),
    ],
    { provider },
  );

  const addressResult = cashAddressToLockingBytecode(contract.tokenAddress);
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to parse BuyOrder covenant address: ${addressResult}`);
  }

  // The redeemScript is the raw contract bytecode - needed for sighash computation
  // when signing covenant inputs (Cashonize uses this as coveredBytecode for sighash).
  // IMPORTANT: contract.redeemScript is a Script ops array (opcodes + Uint8Array data pushes),
  // NOT raw bytecode. Uint8Array.from() silently corrupts it. Use contract.bytecode instead.
  const redeemScript = hexToBin(contract.bytecode);

  return {
    address: contract.address,
    tokenAddress: contract.tokenAddress,
    lockingBytecode: addressResult.bytecode,
    redeemScript,
  };
}

/**
 * Create SellOrder covenant
 *
 * Returns both the P2SH32 locking bytecode (for outputs) and the redeemScript
 * (for sighash computation when signing).
 *
 * SellOrder contract has 9 parameters including fee configuration.
 */
function createSellOrderCovenant(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerMusdPkh: Uint8Array,
  musdCategoryBytes: Uint8Array,
  coordinatorPkh: Uint8Array,
): { address: string; tokenAddress: string; lockingBytecode: Uint8Array; redeemScript: Uint8Array } {
  const feeRecipientPkh = getFeeWalletPkhBytes();
  console.log('[createSellOrderCovenant] All 9 params:');
  console.log('  coordinatorPkh:', binToHex(coordinatorPkh));
  console.log('  feeRecipientPkh:', binToHex(feeRecipientPkh));
  console.log('  makerFeeBps:', TRADING_FEES.makerFeeBps, 'takerFeeBps:', TRADING_FEES.takerFeeBps);
  const contract = new Contract(
    SellOrderArtifact,
    [
      makerPkh,
      tokenCategory,
      pricePerToken,
      makerMusdPkh,
      musdCategoryBytes,
      coordinatorPkh,
      feeRecipientPkh,
      BigInt(TRADING_FEES.makerFeeBps),
      BigInt(TRADING_FEES.takerFeeBps),
    ],
    { provider },
  );

  const addressResult = cashAddressToLockingBytecode(contract.tokenAddress);
  if (typeof addressResult === 'string') {
    throw new Error(`Failed to parse SellOrder covenant address: ${addressResult}`);
  }

  // The redeemScript is the raw contract bytecode (see createBuyOrderCovenant comment for details)
  const redeemScript = hexToBin(contract.bytecode);

  return {
    address: contract.address,
    tokenAddress: contract.tokenAddress,
    lockingBytecode: addressResult.bytecode,
    redeemScript,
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
    coordinatorPkh,
    feeType = 'taker',
  } = params;

  // Calculate MUSD to lock (using correct fee type from pre-flight check or intent)
  const musdToLock = calculateMusdForBuyOrder(tokenAmount, pricePerToken, feeType);

  console.log('[FrontendActiveOrder] Building BuyOrder lock transaction:');
  console.log(`  Token amount: ${tokenAmount}`);
  console.log(`  Price per token: ${pricePerToken}`);
  console.log(`  Fee type: ${feeType}`);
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
  const coordinatorPkhBytes = hexToBin(coordinatorPkh);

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
    coordinatorPkhBytes,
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
      coordinatorPkh,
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
    coordinatorPkh,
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
  const coordinatorPkhBytes = hexToBin(coordinatorPkh);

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
    coordinatorPkhBytes,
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
      coordinatorPkh,
    },
    covenantVout: 0,
  };
}

// =============================================================================
// Cancel Transaction (Both BuyOrder and SellOrder)
// =============================================================================

/**
 * Parse a signed transaction and extract the signature and pubkey from a P2PKH-style input
 *
 * Cashonize signs covenant inputs as if they were P2PKH, producing:
 * unlockingBytecode = <sig_length> <sig> <pubkey_length> <pubkey>
 *
 * We extract these to rebuild with the function selector.
 */
export function extractSignatureFromSignedTx(
  signedTxHex: string,
  inputIndex: number = 0
): { signature: Uint8Array; publicKey: Uint8Array } | null {
  try {
    const txBytes = hexToBin(signedTxHex);

    // Simple transaction parsing
    // Skip version (4 bytes)
    let offset = 4;

    // Read input count (varint)
    const { value: inputCount, bytesRead: inputCountBytes } = readVarInt(txBytes, offset);
    offset += inputCountBytes;

    // Navigate to the target input
    for (let i = 0; i < inputCount; i++) {
      // Skip txid (32 bytes)
      offset += 32;
      // Skip vout (4 bytes)
      offset += 4;

      // Read script length (varint)
      const { value: scriptLen, bytesRead: scriptLenBytes } = readVarInt(txBytes, offset);
      offset += scriptLenBytes;

      if (i === inputIndex) {
        // This is the input we want - extract the unlocking script
        const unlockingScript = txBytes.slice(offset, offset + Number(scriptLen));

        // Parse P2PKH-style unlocking script: <sig_length> <sig> <pubkey_length> <pubkey>
        if (unlockingScript.length < 2) {
          console.error('[extractSignature] Unlocking script too short');
          return null;
        }

        let scriptOffset = 0;

        // Read signature push op (should be 0x47-0x49 for 71-73 byte sigs, or direct length)
        const sigLen = unlockingScript[scriptOffset];
        scriptOffset += 1;

        if (sigLen < 0x47 || sigLen > 0x49) {
          console.warn('[extractSignature] Unexpected signature length:', sigLen);
        }

        const signature = unlockingScript.slice(scriptOffset, scriptOffset + sigLen);
        scriptOffset += sigLen;

        // Read pubkey push op (should be 0x21 for 33-byte compressed pubkey)
        const pubkeyLen = unlockingScript[scriptOffset];
        scriptOffset += 1;

        if (pubkeyLen !== 0x21) {
          console.warn('[extractSignature] Unexpected pubkey length:', pubkeyLen);
        }

        const publicKey = unlockingScript.slice(scriptOffset, scriptOffset + pubkeyLen);

        console.log('[extractSignature] Extracted signature length:', signature.length);
        console.log('[extractSignature] Extracted pubkey length:', publicKey.length);

        return { signature, publicKey };
      }

      // Skip this input's script
      offset += Number(scriptLen);
      // Skip sequence (4 bytes)
      offset += 4;
    }

    console.error('[extractSignature] Input index out of bounds');
    return null;
  } catch (err) {
    console.error('[extractSignature] Failed to parse transaction:', err);
    return null;
  }
}

/**
 * Read a Bitcoin varint from bytes
 */
function readVarInt(bytes: Uint8Array, offset: number): { value: bigint; bytesRead: number } {
  const first = bytes[offset];
  if (first < 0xfd) {
    return { value: BigInt(first), bytesRead: 1 };
  } else if (first === 0xfd) {
    const value = bytes[offset + 1] | (bytes[offset + 2] << 8);
    return { value: BigInt(value), bytesRead: 3 };
  } else if (first === 0xfe) {
    const value = bytes[offset + 1] | (bytes[offset + 2] << 8) |
                  (bytes[offset + 3] << 16) | (bytes[offset + 4] << 24);
    return { value: BigInt(value >>> 0), bytesRead: 5 };
  } else {
    // 0xff - 8 byte value (unlikely for script lengths)
    throw new Error('8-byte varint not supported');
  }
}

/**
 * Encode a number as a Bitcoin varint
 */
function encodeVarInt(n: number): Uint8Array {
  if (n < 0xfd) {
    return new Uint8Array([n]);
  } else if (n <= 0xffff) {
    return new Uint8Array([0xfd, n & 0xff, (n >> 8) & 0xff]);
  } else if (n <= 0xffffffff) {
    return new Uint8Array([0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]);
  }
  throw new Error('Value too large for varint');
}

/**
 * Rebuild a signed transaction with a modified unlocking script for input 0
 *
 * This takes a transaction that was signed with P2PKH-style unlocking (<sig> <pubkey>)
 * and rebuilds it with CashScript function selector (<sig> <pubkey> <OP_N>)
 */
export function rebuildTxWithFunctionSelector(
  signedTxHex: string,
  functionIndex: number = 2 // cancel() is function 2
): string {
  const extracted = extractSignatureFromSignedTx(signedTxHex, 0);
  if (!extracted) {
    throw new Error('Failed to extract signature from signed transaction');
  }

  const { signature, publicKey } = extracted;

  // Build new unlocking script: <sig_len> <sig> <pubkey_len> <pubkey> <OP_N>
  // OP_0 to OP_16 are opcodes 0x00 and 0x51-0x60
  // OP_2 = 0x52
  const opN = functionIndex === 0 ? 0x00 : 0x50 + functionIndex;

  const newUnlockingScript = new Uint8Array(1 + signature.length + 1 + publicKey.length + 1);
  let offset = 0;

  // Push signature
  newUnlockingScript[offset] = signature.length;
  offset += 1;
  newUnlockingScript.set(signature, offset);
  offset += signature.length;

  // Push pubkey
  newUnlockingScript[offset] = publicKey.length;
  offset += 1;
  newUnlockingScript.set(publicKey, offset);
  offset += publicKey.length;

  // Push function selector (OP_2 for cancel)
  newUnlockingScript[offset] = opN;

  console.log('[rebuildTx] New unlocking script length:', newUnlockingScript.length);
  console.log('[rebuildTx] Function selector: OP_' + functionIndex + ' (0x' + opN.toString(16) + ')');

  // Now rebuild the full transaction
  const txBytes = hexToBin(signedTxHex);

  // Parse the original transaction
  let readOffset = 4; // Skip version
  const { value: inputCount, bytesRead: inputCountBytes } = readVarInt(txBytes, readOffset);
  readOffset += inputCountBytes;

  // Calculate size difference
  const { value: originalScriptLen, bytesRead: scriptLenBytes } = (() => {
    let tempOffset = readOffset + 32 + 4; // Skip first input's txid and vout
    return readVarInt(txBytes, tempOffset);
  })();

  const sizeDiff = newUnlockingScript.length - Number(originalScriptLen);

  // Build new transaction
  const newTxBytes = new Uint8Array(txBytes.length + sizeDiff);
  let writeOffset = 0;

  // Copy version
  newTxBytes.set(txBytes.slice(0, 4), writeOffset);
  writeOffset += 4;
  readOffset = 4;

  // Copy input count
  newTxBytes.set(txBytes.slice(readOffset, readOffset + inputCountBytes), writeOffset);
  writeOffset += inputCountBytes;
  readOffset += inputCountBytes;

  // Process each input
  for (let i = 0; i < Number(inputCount); i++) {
    // Copy txid (32 bytes)
    newTxBytes.set(txBytes.slice(readOffset, readOffset + 32), writeOffset);
    writeOffset += 32;
    readOffset += 32;

    // Copy vout (4 bytes)
    newTxBytes.set(txBytes.slice(readOffset, readOffset + 4), writeOffset);
    writeOffset += 4;
    readOffset += 4;

    // Read original script length
    const { value: scriptLen, bytesRead: sLenBytes } = readVarInt(txBytes, readOffset);
    readOffset += sLenBytes;

    if (i === 0) {
      // Replace input 0's unlocking script
      const newScriptLenBytes = encodeVarInt(newUnlockingScript.length);
      newTxBytes.set(newScriptLenBytes, writeOffset);
      writeOffset += newScriptLenBytes.length;

      newTxBytes.set(newUnlockingScript, writeOffset);
      writeOffset += newUnlockingScript.length;

      // Skip original script
      readOffset += Number(scriptLen);
    } else {
      // Copy other inputs as-is
      const scriptLenBytes = encodeVarInt(Number(scriptLen));
      newTxBytes.set(scriptLenBytes, writeOffset);
      writeOffset += scriptLenBytes.length;

      newTxBytes.set(txBytes.slice(readOffset, readOffset + Number(scriptLen)), writeOffset);
      writeOffset += Number(scriptLen);
      readOffset += Number(scriptLen);
    }

    // Copy sequence (4 bytes)
    newTxBytes.set(txBytes.slice(readOffset, readOffset + 4), writeOffset);
    writeOffset += 4;
    readOffset += 4;
  }

  // Copy rest of transaction (outputs and locktime)
  newTxBytes.set(txBytes.slice(readOffset), writeOffset);

  const newTxHex = binToHex(newTxBytes);
  console.log('[rebuildTx] Original tx length:', txBytes.length);
  console.log('[rebuildTx] New tx length:', newTxBytes.length);

  return newTxHex;
}

/**
 * Build unsigned transaction to cancel a BuyOrder or SellOrder
 *
 * IMPORTANT: Covenant cancellation requires a two-step process:
 * 1. Get wallet to sign (produces <sig> <pubkey>)
 * 2. Extract signature, add function selector, rebroadcast
 *
 * Set broadcast=false and use rebuildTxWithFunctionSelector() after signing.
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
  const coordinatorPkhBytes = hexToBin(covenantParams.coordinatorPkh);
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
      coordinatorPkhBytes,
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
      coordinatorPkhBytes,
    );
  }

  console.log(`[FrontendActiveOrder] Covenant reconstruction for cancel:`);
  console.log(`  Type: ${covenantType}`);
  console.log(`  makerPkh: ${covenantParams.makerPkh}`);
  console.log(`  tokenCategory: ${covenantParams.tokenCategory}`);
  console.log(`  pricePerToken: ${pricePerToken}`);
  console.log(`  musdCategory: ${covenantParams.musdCategory}`);
  console.log(`  Computed address: ${covenant.tokenAddress}`);
  console.log(`  Input UTXO address: ${covenantUtxo.txid}:${covenantUtxo.vout}`);
  
  // Get fee input locking bytecode
  const feeInputLockingBytecode = cashAddressToLockingBytecode(makerAddress);
  if (typeof feeInputLockingBytecode === 'string') {
    throw new Error(`Invalid maker address: ${feeInputLockingBytecode}`);
  }
  
  // Build sourceOutputs (Cashonize format)
  const sourceOutputs: any[] = [];

  // Cashonize's wcSigning.ts handles covenant inputs via the "contract" signing path:
  // 1. Checks sourceOutput.contract?.artifact.contractName to enter contract path
  // 2. Scans unlockingBytecode for sig/pubkey placeholders and replaces them
  // 3. Uses contract.redeemScript as coveredBytecode for sighash computation
  //
  // We must provide:
  // - lockingBytecode: P2SH32 hash (on-chain script), NOT the redeemScript
  // - unlockingBytecode: Complete template with sig/pubkey placeholders + function selector + redeemScript push
  // - contract: { artifact: { contractName }, redeemScript } for Cashonize to identify as covenant
  const makerPubKeyBytes = hexToBin(makerPublicKey);

  console.log(`[FrontendActiveOrder] Covenant cancel - makerPublicKey:`, makerPublicKey);
  console.log(`[FrontendActiveOrder] P2SH32 lockingBytecode length: ${covenant.lockingBytecode.length} bytes`);
  console.log(`[FrontendActiveOrder] RedeemScript length: ${covenant.redeemScript.length} bytes`);

  // Build the unlocking bytecode template for cancel(pubkey makerPk, sig makerSig)
  // CashScript pushes function args in reverse order: <makerSig> <makerPk> <selector>
  // Cashonize replaces the sig/pubkey placeholders with actual values during signing.
  //
  // Format: <sig_placeholder> <pubkey_placeholder> <OP_2> <OP_PUSHDATA2 redeemScript>
  const sigPlaceholder = new Uint8Array(66);   // 0x41 (push 65 bytes) + 65 zero bytes
  sigPlaceholder[0] = 0x41;
  const pubkeyPlaceholder = new Uint8Array(34); // 0x21 (push 33 bytes) + 33 zero bytes
  pubkeyPlaceholder[0] = 0x21;
  const functionSelector = new Uint8Array([0x52]); // OP_2 = cancel (ABI index: fill=0, atomicFill=1, cancel=2)

  // Push redeemScript with OP_PUSHDATA2 (for scripts > 255 bytes)
  const rsLen = covenant.redeemScript.length;
  const redeemScriptPush = new Uint8Array(3 + rsLen);
  redeemScriptPush[0] = 0x4d; // OP_PUSHDATA2
  redeemScriptPush[1] = rsLen & 0xff;         // length low byte (LE)
  redeemScriptPush[2] = (rsLen >> 8) & 0xff;  // length high byte (LE)
  redeemScriptPush.set(covenant.redeemScript, 3);

  // Concatenate into complete unlocking bytecode template
  const covenantUnlockingBytecode = new Uint8Array(
    sigPlaceholder.length + pubkeyPlaceholder.length + functionSelector.length + redeemScriptPush.length
  );
  let offset = 0;
  covenantUnlockingBytecode.set(sigPlaceholder, offset); offset += sigPlaceholder.length;
  covenantUnlockingBytecode.set(pubkeyPlaceholder, offset); offset += pubkeyPlaceholder.length;
  covenantUnlockingBytecode.set(functionSelector, offset); offset += functionSelector.length;
  covenantUnlockingBytecode.set(redeemScriptPush, offset);

  console.log(`[FrontendActiveOrder] Unlocking bytecode template length: ${covenantUnlockingBytecode.length} bytes`);

  // Source output 0: Covenant UTXO
  sourceOutputs.push({
    outpointIndex: covenantUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(covenantUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: formatBytecode(covenantUnlockingBytecode),
    lockingBytecode: formatBytecode(covenant.lockingBytecode), // P2SH32 hash (35 bytes)
    valueSatoshis: BigInt(covenantUtxo.satoshis),
    token: {
      category: formatBytecode(hexToBin(covenantUtxo.token.category)),
      amount: BigInt(covenantUtxo.token.amount),
    },
    contract: {
      artifact: {
        contractName: covenantType === 'buy' ? 'BuyOrder' : 'SellOrder',
      },
      redeemScript: formatBytecode(covenant.redeemScript),
      abiFunction: {
        name: 'cancel',
        inputs: [
          { name: 'makerPk', type: 'pubkey' },
          { name: 'makerSig', type: 'sig' },
        ],
      },
    },
  });

  // Source output 1: Fee UTXO (standard P2PKH — Cashonize signs via compiler directive)
  sourceOutputs.push({
    outpointIndex: feeUtxo.vout,
    outpointTransactionHash: formatBytecode(hexToBin(feeUtxo.txid)),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: '<Uint8Array: 0x>',
    lockingBytecode: formatBytecode(feeInputLockingBytecode.bytecode),
    valueSatoshis: BigInt(feeUtxo.satoshis),
  });

  // Build transaction inputs (unlockingBytecode matches sourceOutputs)
  const inputs = sourceOutputs.map(so => ({
    outpointIndex: so.outpointIndex,
    outpointTransactionHash: so.outpointTransactionHash,
    sequenceNumber: so.sequenceNumber,
    unlockingBytecode: so.unlockingBytecode,
  }));

  // Build outputs - cancel() requires exactly 1 output
  const totalBchIn = BigInt(covenantUtxo.satoshis) + BigInt(feeUtxo.satoshis);
  const outputSats = totalBchIn - TX_FEE;

  // Use the covenant UTXO's token category for the return output
  const returnCategory = covenantUtxo.token.category;

  const outputs = [{
    lockingBytecode: formatBytecode(returnLockingResult.bytecode),
    valueSatoshis: outputSats,
    token: {
      category: formatBytecode(hexToBin(returnCategory)),
      amount: BigInt(amountReturned),
    },
  }];

  // Build WalletConnect transaction object
  // broadcast=false: we receive the signed TX and broadcast ourselves for error handling
  const wcTransaction: WcTransactionObject = {
    transaction: {
      version: 2,
      locktime: 0,
      inputs,
      outputs,
    },
    sourceOutputs,
    broadcast: false,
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

