/**
 * Minting Order Service - Frontend MintingOrder covenant operations
 * 
 * Handles MintingOrder covenant creation for pending market orders.
 * Users must lock MUSD in a MintingOrder covenant before their order
 * can be accepted by the orderbook (prevents ghost orders).
 */

import { Contract, ElectrumNetworkProvider, Utxo, TransactionBuilder } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import MintingOrderArtifact from '../../artifacts/MintingOrder.json';
import { MUSD_CATEGORY_TXID, getMusdCategoryBytes } from '../config/musd.js';

// =============================================================================
// Types
// =============================================================================

export interface MintingOrderParams {
  /** Market ID (for reference) */
  marketId: string;
  /** Token type the user wants (YES or NO) */
  tokenType: 'yes' | 'no';
  /** Amount of outcome tokens to buy (in raw units, e.g., 100000 = 1 share) */
  tokenAmount: bigint;
  /** Price per token in PRICE_SCALE units (e.g., 60000000 = $0.60) */
  pricePerToken: bigint;
  /** Maker's address (P2PKH) */
  makerAddress: string;
  /** Maker's token address (where to receive outcome tokens) */
  makerTokenAddress: string;
  /** Maker's public key (33 bytes hex) */
  makerPublicKey: string;
  /** Coordinator's public key hash (20 bytes hex) */
  coordinatorPkh: string;
}

export interface MintingOrderCovenantInfo {
  /** Lock transaction ID */
  lockTxid: string;
  /** Lock output index */
  lockVout: number;
  /** Covenant contract address (token-aware) */
  covenantAddress: string;
  /** Amount of MUSD locked */
  musdLocked: bigint;
  /** Token amount this order is for */
  tokenAmount: bigint;
  /** Price per token */
  pricePerToken: bigint;
  /** Contract parameters for reconstruction */
  params: {
    makerPkh: string;        // hex
    coordinatorPkh: string;  // hex
    pricePerToken: string;   // bigint as string
    makerTokenPkh: string;   // hex
    musdCategory: string;    // hex
  };
}

// =============================================================================
// Scale Constants
// =============================================================================

/** TOKEN_SCALE: 100,000 raw units = 1 share */
export const TOKEN_SCALE = 100000n;

/** PRICE_SCALE: 100,000,000 = $1.00 USD (for frontend prices) */
export const PRICE_SCALE = 100000000n;

/** ONE_MUSD: 1,000,000 raw units = 1 MUSD (6 decimals) */
export const ONE_MUSD = 1000000n;

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Get public key hash from public key
 */
export function getPkhFromPubkey(publicKeyHex: string): Uint8Array {
  return hash160(hexToBin(publicKeyHex));
}

/**
 * Calculate MUSD amount needed for an order
 * 
 * @param tokenAmount - Amount of tokens in raw units
 * @param pricePerToken - Price in PRICE_SCALE (100M = $1.00)
 * @returns MUSD amount in raw units (6 decimals)
 */
export function calculateMusdRequired(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // tokenAmount is in TOKEN_SCALE (100k = 1 share)
  // pricePerToken is in PRICE_SCALE (100M = $1.00)
  // Result should be in MUSD units (1M = $1.00)
  // 
  // Formula: (amount × price × ONE_MUSD) / (TOKEN_SCALE × PRICE_SCALE)
  // 
  // For 1 share @ $0.60:
  //   tokenAmount = 100,000
  //   pricePerToken = 60,000,000
  //   MUSD = (100,000 * 60,000,000 * 1,000,000) / (100,000 * 100,000,000)
  //        = (100,000 * 60,000,000) / 10,000,000
  //        = 6,000,000,000,000 / 10,000,000
  //        = 600,000 raw MUSD = 0.6 MUSD = $0.60 ✓
  return (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
}

// =============================================================================
// Contract Creation
// =============================================================================

/**
 * Create a MintingOrder contract instance
 */
export function createMintingOrderContract(
  provider: ElectrumNetworkProvider,
  makerPkh: Uint8Array,
  coordinatorPkh: Uint8Array,
  pricePerToken: bigint,
  makerTokenPkh: Uint8Array,
): Contract {
  const musdCategoryBytes = getMusdCategoryBytes();
  
  return new Contract(
    MintingOrderArtifact,
    [makerPkh, coordinatorPkh, pricePerToken, makerTokenPkh, musdCategoryBytes],
    { provider },
  );
}

/**
 * Build MintingOrder covenant info (for the orderbook)
 * 
 * This calculates the covenant address and parameters needed,
 * but doesn't actually lock MUSD (user does that via WalletConnect).
 */
export async function buildMintingOrderInfo(
  provider: ElectrumNetworkProvider,
  params: MintingOrderParams,
): Promise<{
  covenantAddress: string;
  tokenCovenantAddress: string;
  musdToLock: bigint;
  params: MintingOrderCovenantInfo['params'];
}> {
  // Calculate MUSD to lock
  const musdToLock = calculateMusdRequired(params.tokenAmount, params.pricePerToken);
  
  // Get maker's PKH
  const makerPkh = getPkhFromPubkey(params.makerPublicKey);
  const makerPkhHex = binToHex(makerPkh);
  
  // Get coordinator's PKH
  const coordinatorPkh = hexToBin(params.coordinatorPkh);
  const coordinatorPkhHex = params.coordinatorPkh;
  
  // Get MUSD category
  const musdCategoryBytes = getMusdCategoryBytes();
  const musdCategoryHex = binToHex(musdCategoryBytes);
  
  // Create contract
  const contract = createMintingOrderContract(
    provider,
    makerPkh,
    coordinatorPkh,
    params.pricePerToken,
    makerPkh, // Same PKH for token receipt
  );
  
  return {
    covenantAddress: contract.address,
    tokenCovenantAddress: contract.tokenAddress,
    musdToLock,
    params: {
      makerPkh: makerPkhHex,
      coordinatorPkh: coordinatorPkhHex,
      pricePerToken: params.pricePerToken.toString(),
      makerTokenPkh: makerPkhHex,
      musdCategory: musdCategoryHex,
    },
  };
}

/**
 * Get MintingOrder covenant UTXO
 */
export async function getMintingOrderUtxo(
  provider: ElectrumNetworkProvider,
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
): Promise<Utxo | null> {
  const utxos = await provider.getUtxos(covenantAddress);
  return utxos.find(u => u.txid === lockTxid && u.vout === lockVout) || null;
}

/**
 * Verify MintingOrder covenant has sufficient MUSD locked
 */
export async function verifyMintingOrderCovenant(
  provider: ElectrumNetworkProvider,
  covenantAddress: string,
  lockTxid: string,
  lockVout: number,
  expectedMusdAmount: bigint,
): Promise<{ valid: boolean; error?: string; actualMusd?: bigint }> {
  try {
    const utxo = await getMintingOrderUtxo(provider, covenantAddress, lockTxid, lockVout);
    
    if (!utxo) {
      return { valid: false, error: 'MintingOrder UTXO not found. Has the lock transaction confirmed?' };
    }
    
    if (!utxo.token) {
      return { valid: false, error: 'MintingOrder covenant has no tokens. Expected MUSD.' };
    }
    
    if (utxo.token.category !== MUSD_CATEGORY_TXID) {
      return { valid: false, error: `Wrong token category. Expected MUSD (${MUSD_CATEGORY_TXID}).` };
    }
    
    if (utxo.token.amount < expectedMusdAmount) {
      return { 
        valid: false, 
        error: `Insufficient MUSD locked. Expected ${expectedMusdAmount}, got ${utxo.token.amount}.`,
        actualMusd: utxo.token.amount,
      };
    }
    
    return { valid: true, actualMusd: utxo.token.amount };
  } catch (err: any) {
    return { valid: false, error: `Verification failed: ${err.message}` };
  }
}

// =============================================================================
// Coordinator Config
// =============================================================================

/**
 * Get the coordinator's public key hash
 * 
 * This should match the coordinator that will fill MintingOrder covenants.
 * In production, this would be fetched from a config endpoint.
 */
export async function getCoordinatorPkh(): Promise<string> {
  // Hardcoded for now - should match the alice wallet used by coordinator
  // This is the PKH of the coordinator's signing key
  // TODO: Fetch from coordinator API
  const COORDINATOR_PKH = '0000000000000000000000000000000000000000'; // Placeholder
  
  // Try to fetch from coordinator
  try {
    const response = await fetch('http://localhost:3002/config');
    if (response.ok) {
      const config = await response.json();
      if (config.coordinatorPkh) {
        return config.coordinatorPkh;
      }
    }
  } catch {
    // Fall through to default
  }
  
  console.warn('[MintingOrder] Using default coordinator PKH - ensure coordinator is configured correctly');
  return COORDINATOR_PKH;
}

// =============================================================================
// Exports
// =============================================================================

export { MintingOrderArtifact };

