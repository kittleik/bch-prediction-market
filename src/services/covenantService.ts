/**
 * Covenant Service - Frontend covenant operations
 * 
 * Handles covenant creation, fill, and cancel operations using WalletConnect.
 * This bridges the frontend with the OrderCovenant SDK.
 */

import { Contract, ElectrumNetworkProvider, Utxo, TransactionBuilder } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import BuyOrderArtifact from '../../artifacts/BuyOrder.json';
import SellOrderArtifact from '../../artifacts/SellOrder.json';
import { getMusdCategoryBytes } from '../config/musd.js';
import { getCoordinatorPkhBytes } from '../config/coordinator.js';
import { getFeeWalletPkhBytes } from '../config/feeWallet.js';
import { TRADING_FEES } from '../config/fees.js';

// =============================================================================
// Types
// =============================================================================

export interface CovenantOrderParams {
  /** Market ID */
  marketId: string;
  /** Token type (YES or NO) */
  tokenType: 'yes' | 'no';
  /** Token category (hex string - txid format) */
  tokenCategory: string;
  /** Amount of tokens (in TOKEN_SCALE units) */
  amount: bigint;
  /** Price per token in satoshis */
  pricePerToken: bigint;
  /** Maker's address (P2PKH) */
  makerAddress: string;
  /** Maker's token address (token-aware P2PKH) */
  makerTokenAddress: string;
  /** Maker's public key (33 bytes hex) */
  makerPublicKey: string;
  /** Market-specific coordinator PKH (hex string) - for MarketManager architecture */
  coordinatorPkh?: string;
}

export interface CovenantInfo {
  /** Lock transaction ID */
  lockTxid: string;
  /** Lock output index */
  lockVout: number;
  /** Covenant contract address */
  covenantAddress: string;
  /** Type of covenant */
  covenantType: 'buy' | 'sell';
  /** Order parameters (for reconstruction) */
  params: {
    makerPkh: string;      // hex
    tokenCategory: string; // hex (byte order for contract)
    pricePerToken: string; // bigint as string
    makerTokenPkh: string; // hex (for buy) or makerBchPkh (for sell)
  };
}

export interface FillableOrder {
  orderId: string;
  marketId: string;
  tokenType: 'yes' | 'no';
  side: 'buy' | 'sell';
  amount: string;          // Remaining amount (bigint as string)
  price: string;           // Price (bigint as string)
  maker: string;           // Maker address
  covenantAddress: string;
  lockTxid: string;
  lockVout: number;
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Reverse hex string byte order
 * Used for converting between UTXO display format and contract byte order
 */
export function reverseHex(hex: string): string {
  return hex.match(/../g)!.reverse().join('');
}

/**
 * Get public key hash from public key
 */
export function getPkhFromPubkey(publicKeyHex: string): Uint8Array {
  return hash160(hexToBin(publicKeyHex));
}

/**
 * Convert token category from txid format to contract byte format
 * UTXOs return categories in reversed byte order (display format)
 */
export function categoryToContractFormat(categoryTxid: string): Uint8Array {
  // Token categories are 32 bytes, displayed as hex (64 chars)
  // Need to reverse byte order for contract
  return hexToBin(reverseHex(categoryTxid));
}

// =============================================================================
// Contract Creation
// =============================================================================

/**
 * Create a BuyOrder contract instance
 * BuyOrder contract has 9 parameters including fee configuration
 * @param coordinatorPkhOverride Optional market-specific coordinator PKH (for MarketManager architecture)
 */
export function createBuyOrderContract(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerTokenPkh: Uint8Array,
  coordinatorPkhOverride?: Uint8Array,
): Contract {
  const musdCategory = getMusdCategoryBytes();
  const coordinatorPkh = coordinatorPkhOverride ?? getCoordinatorPkhBytes();
  const feeRecipientPkh = getFeeWalletPkhBytes();
  return new Contract(
    BuyOrderArtifact,
    [
      makerPkh,
      tokenCategory,
      pricePerToken,
      makerTokenPkh,
      musdCategory,
      coordinatorPkh,
      feeRecipientPkh,
      BigInt(TRADING_FEES.makerFeeBps),
      BigInt(TRADING_FEES.takerFeeBps),
    ],
    { provider },
  );
}

/**
 * Create a SellOrder contract instance
 * SellOrder contract has 9 parameters including fee configuration
 * @param coordinatorPkhOverride Optional market-specific coordinator PKH (for MarketManager architecture)
 */
export function createSellOrderContract(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  tokenCategory: Uint8Array,
  pricePerToken: bigint,
  makerMusdPkh: Uint8Array,
  coordinatorPkhOverride?: Uint8Array,
): Contract {
  const musdCategory = getMusdCategoryBytes();
  const coordinatorPkh = coordinatorPkhOverride ?? getCoordinatorPkhBytes();
  const feeRecipientPkh = getFeeWalletPkhBytes();
  return new Contract(
    SellOrderArtifact,
    [
      makerPkh,
      tokenCategory,
      pricePerToken,
      makerMusdPkh,
      musdCategory,
      coordinatorPkh,
      feeRecipientPkh,
      BigInt(TRADING_FEES.makerFeeBps),
      BigInt(TRADING_FEES.takerFeeBps),
    ],
    { provider },
  );
}

/**
 * Reconstruct a contract from stored covenant info
 */
export function reconstructContract(
  provider: ElectrumNetworkProvider,
  info: CovenantInfo,
): Contract {
  const makerPkh = hexToBin(info.params.makerPkh);
  const tokenCategory = hexToBin(info.params.tokenCategory);
  const pricePerToken = BigInt(info.params.pricePerToken);
  const recipientPkh = hexToBin(info.params.makerTokenPkh);
  
  if (info.covenantType === 'buy') {
    return createBuyOrderContract(provider, makerPkh, tokenCategory, pricePerToken, recipientPkh);
  } else {
    return createSellOrderContract(provider, makerPkh, tokenCategory, pricePerToken, recipientPkh);
  }
}

// =============================================================================
// Transaction Building (Unsigned)
// =============================================================================

/**
 * Build an unsigned BuyOrder lock transaction
 * Returns the unsigned tx and covenant info for the order book
 */
export async function buildBuyOrderLockTx(
  provider: ElectrumNetworkProvider,
  params: CovenantOrderParams,
): Promise<{
  covenantAddress: string;
  tokenCovenantAddress: string;
  totalBchToLock: bigint;
  params: CovenantInfo['params'];
}> {
  // Calculate total BCH to lock
  const totalBch = params.amount * params.pricePerToken;

  // Get maker's PKH
  const makerPkh = getPkhFromPubkey(params.makerPublicKey);
  const makerPkhHex = binToHex(makerPkh);

  // Convert token category to contract format
  const tokenCategoryBytes = categoryToContractFormat(params.tokenCategory);
  const tokenCategoryHex = binToHex(tokenCategoryBytes);

  // Get coordinator PKH (use market-specific if provided, otherwise global)
  const coordinatorPkhBytes = params.coordinatorPkh
    ? hexToBin(params.coordinatorPkh)
    : undefined;

  // Create contract
  const contract = createBuyOrderContract(
    provider,
    makerPkh,
    tokenCategoryBytes,
    params.pricePerToken,
    makerPkh, // Same PKH for token receipt
    coordinatorPkhBytes,
  );

  return {
    covenantAddress: contract.address,
    tokenCovenantAddress: contract.tokenAddress,
    totalBchToLock: totalBch,
    params: {
      makerPkh: makerPkhHex,
      tokenCategory: tokenCategoryHex,
      pricePerToken: params.pricePerToken.toString(),
      makerTokenPkh: makerPkhHex,
    },
  };
}

/**
 * Build an unsigned SellOrder lock transaction info
 */
export async function buildSellOrderLockTx(
  provider: ElectrumNetworkProvider,
  params: CovenantOrderParams,
): Promise<{
  covenantAddress: string;
  tokenCovenantAddress: string;
  dustAmount: bigint;
  params: CovenantInfo['params'];
}> {
  // Get maker's PKH
  const makerPkh = getPkhFromPubkey(params.makerPublicKey);
  const makerPkhHex = binToHex(makerPkh);

  // Convert token category to contract format
  const tokenCategoryBytes = categoryToContractFormat(params.tokenCategory);
  const tokenCategoryHex = binToHex(tokenCategoryBytes);

  // Get coordinator PKH (use market-specific if provided, otherwise global)
  const coordinatorPkhBytes = params.coordinatorPkh
    ? hexToBin(params.coordinatorPkh)
    : undefined;

  // Create contract
  const contract = createSellOrderContract(
    provider,
    makerPkh,
    tokenCategoryBytes,
    params.pricePerToken,
    makerPkh, // Same PKH for BCH receipt
    coordinatorPkhBytes,
  );
  
  return {
    covenantAddress: contract.address,
    tokenCovenantAddress: contract.tokenAddress,
    dustAmount: 2000n, // Enough for dust + fees
    params: {
      makerPkh: makerPkhHex,
      tokenCategory: tokenCategoryHex,
      pricePerToken: params.pricePerToken.toString(),
      makerTokenPkh: makerPkhHex,
    },
  };
}

// =============================================================================
// Fill Operations
// =============================================================================

/**
 * Get covenant UTXO from the order book server
 */
export async function getCovenantUtxo(
  provider: ElectrumNetworkProvider,
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
): Promise<Utxo | null> {
  const utxos = await provider.getUtxos(covenantAddress);
  return utxos.find(u => u.txid === lockTxid && u.vout === lockVout) || null;
}

/**
 * Check if a covenant UTXO still exists (hasn't been filled or cancelled)
 */
export async function isCovenantActive(
  provider: ElectrumNetworkProvider,
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
): Promise<boolean> {
  const utxo = await getCovenantUtxo(provider, covenantAddress, lockTxid, lockVout);
  return utxo !== null;
}

// =============================================================================
// Price Helpers
// =============================================================================

/** 
 * Scale constants matching the system
 * TOKEN_SCALE: 100,000 raw units = 1 share
 * PRICE_SCALE: 100,000,000 = $1.00 USD
 * For covenant math, we simplify to sats per raw token unit
 */
export const TOKEN_SCALE = 100000n;
export const PRICE_SCALE = 100000000n;

/**
 * Convert USD price to sats per token (for BuyOrder covenant)
 * 
 * For the covenant, pricePerToken is sats per raw token unit.
 * If we want $0.50 per share and 1 BCH = $500:
 *   $0.50 = 0.001 BCH = 100,000 sats per share
 *   Per raw unit: 100,000 sats / 100,000 units = 1 sat/unit
 * 
 * @param usdPrice Price in USD (e.g., 0.50 for $0.50)
 * @param bchPriceUsd BCH price in USD (e.g., 500)
 * @returns Price in sats per raw token unit
 */
export function usdPriceToSatsPerToken(usdPrice: number, bchPriceUsd: number = 500): bigint {
  // Sats per share = (usdPrice / bchPriceUsd) * 100,000,000
  const satsPerShare = Math.floor((usdPrice / bchPriceUsd) * 100_000_000);
  // Sats per raw unit = satsPerShare / TOKEN_SCALE
  const satsPerRawUnit = BigInt(Math.floor(satsPerShare / 100_000));
  return satsPerRawUnit > 0n ? satsPerRawUnit : 1n;
}

/**
 * Convert sats per raw unit back to USD price
 */
export function satsPerTokenToUsdPrice(satsPerRawUnit: bigint, bchPriceUsd: number = 500): number {
  const satsPerShare = Number(satsPerRawUnit) * 100_000;
  return (satsPerShare / 100_000_000) * bchPriceUsd;
}

// =============================================================================
// Exports
// =============================================================================

export {
  BuyOrderArtifact,
  SellOrderArtifact,
};
