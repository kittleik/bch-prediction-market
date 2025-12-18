/**
 * BCH Prediction Market - Minting Order Covenant SDK
 * 
 * SDK for creating and managing MintingOrder covenants.
 * 
 * ARCHITECTURE:
 * - MintingOrder covenant: Locks MUSD for orders that will result in token minting
 * - Used for: pre-activation orders AND post-activation minting (YES+NO match)
 * - Only coordinator can fill (prevents griefing)
 * - User can cancel anytime before coordinator fills
 * 
 * This prevents "ghost orders" by requiring real MUSD to be locked on-chain
 * before an order appears in the orderbook.
 */

import {
  Contract,
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  Utxo,
} from 'cashscript';
import {
  binToHex,
  hexToBin,
  hash160,
  cashAddressToLockingBytecode,
  lockingBytecodeToCashAddress,
} from '@bitauth/libauth';

// Import contract artifact
import MintingOrderArtifact from '../../artifacts/MintingOrder.json' with { type: 'json' };

// Import MUSD config
import { MUSD_CATEGORY_TXID, getMusdCategoryBytes } from '../config/musd.js';

// =============================================================================
// Types
// =============================================================================

/**
 * Wallet interface for minting order operations
 */
export interface MintingOrderWallet {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;        // BCH P2PKH address
  tokenAddress: string;   // Token-aware P2PKH address
}

/**
 * Parameters for locking MUSD in a MintingOrder covenant
 */
export interface LockMusdParams {
  /** Amount of outcome tokens to buy (in base units, e.g., 100000 = 1 token) */
  tokenAmount: bigint;
  /** Price per token in MUSD base units (e.g., 600000 = $0.60) */
  pricePerToken: bigint;
  /** User's wallet for signing */
  wallet: MintingOrderWallet;
  /** Coordinator's public key hash (20 bytes) */
  coordinatorPkh: Uint8Array;
  /** UTXO containing MUSD tokens to lock */
  musdUtxo: Utxo;
  /** Optional: additional BCH UTXO for fees */
  feeUtxo?: Utxo;
}

/**
 * Parameters for cancelling a MintingOrder
 */
export interface CancelMintingOrderParams {
  /** Covenant UTXO to cancel */
  covenantUtxo: Utxo;
  /** Contract instance */
  contract: Contract;
  /** Maker's wallet (must match makerPkh in contract) */
  wallet: MintingOrderWallet;
}

/**
 * Parameters for coordinator to fill a MintingOrder
 * Used internally by MarketFactory during activation
 */
export interface CoordinatorFillParams {
  /** MintingOrder covenant UTXO */
  covenantUtxo: Utxo;
  /** Contract instance */
  contract: Contract;
  /** Coordinator's wallet */
  coordinatorWallet: MintingOrderWallet;
  /** Token category to deliver (YES or NO) */
  tokenCategory: Uint8Array;
  /** Amount of tokens to deliver */
  tokenAmount: bigint;
  /** Output index where tokens will be sent to maker */
  tokenOutputIndex: number;
  /** Output index where MUSD will be sent to coordinator */
  musdOutputIndex: number;
}

/**
 * Result of locking MUSD in a MintingOrder
 */
export interface LockMusdResult {
  /** Transaction ID of the lock transaction */
  lockTxid: string;
  /** Output index of the covenant UTXO */
  lockVout: number;
  /** Covenant contract address */
  covenantAddress: string;
  /** Token-aware covenant address (for receiving tokens) */
  covenantTokenAddress: string;
  /** Contract instance for cancel/inspection */
  contract: Contract;
  /** Amount of MUSD locked */
  musdLocked: bigint;
  /** Token amount this order is for */
  tokenAmount: bigint;
  /** Price per token */
  pricePerToken: bigint;
}

/**
 * Result of cancelling a MintingOrder
 */
export interface CancelMintingOrderResult {
  /** Transaction ID of the cancel transaction */
  txid: string;
  /** Amount of MUSD returned */
  musdReturned: bigint;
}

// =============================================================================
// MintingOrder Covenant SDK
// =============================================================================

/**
 * SDK for MintingOrder covenants
 */
export class MintingOrderCovenant {
  private provider: ElectrumNetworkProvider;
  
  constructor(provider: ElectrumNetworkProvider) {
    this.provider = provider;
  }
  
  // ===========================================================================
  // LOCK MUSD
  // ===========================================================================
  
  /**
   * Lock MUSD in a MintingOrder covenant
   * 
   * This creates an on-chain order that:
   * - Proves the user has real MUSD
   * - Can only be filled by the coordinator
   * - Can be cancelled by the user anytime before fill
   * 
   * @param params - Lock parameters
   * @returns Lock result with covenant details
   */
  async lockMusd(params: LockMusdParams): Promise<LockMusdResult> {
    const {
      tokenAmount,
      pricePerToken,
      wallet,
      coordinatorPkh,
      musdUtxo,
      feeUtxo,
    } = params;
    
    // Calculate MUSD amount to lock
    const musdAmount = tokenAmount * pricePerToken;
    
    console.log('\n=== Locking MUSD in MintingOrder Covenant ===');
    console.log(`Token amount: ${tokenAmount}`);
    console.log(`Price per token: ${pricePerToken}`);
    console.log(`MUSD to lock: ${musdAmount}`);
    
    // Verify MUSD UTXO
    if (!musdUtxo.token) {
      throw new Error('MUSD UTXO has no token');
    }
    if (musdUtxo.token.category !== MUSD_CATEGORY_TXID) {
      throw new Error(`Wrong token category. Expected MUSD (${MUSD_CATEGORY_TXID}), got ${musdUtxo.token.category}`);
    }
    if (musdUtxo.token.amount < musdAmount) {
      throw new Error(`Insufficient MUSD: ${musdUtxo.token.amount} < ${musdAmount}`);
    }
    
    // Derive maker's pubkey hash
    const makerPkh = hash160(wallet.publicKey);
    const makerTokenPkh = makerPkh; // Same key for receiving tokens
    
    // Get MUSD category bytes
    const musdCategoryBytes = getMusdCategoryBytes();
    
    // Create the MintingOrder contract
    const contract = new Contract(
      MintingOrderArtifact,
      [makerPkh, coordinatorPkh, pricePerToken, makerTokenPkh, musdCategoryBytes],
      { provider: this.provider },
    );
    
    console.log(`Covenant address: ${contract.address}`);
    console.log(`Covenant token address: ${contract.tokenAddress}`);
    
    // Build lock transaction
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    const txBuilder = new TransactionBuilder({ provider: this.provider })
      .addInput(musdUtxo, sigTemplate.unlockP2PKH());
    
    // Add fee UTXO if provided
    if (feeUtxo) {
      txBuilder.addInput(feeUtxo, sigTemplate.unlockP2PKH());
    }
    
    // Output 0: MUSD to covenant
    txBuilder.addOutput({
      to: contract.tokenAddress,
      amount: 1000n, // Dust for token UTXO
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: musdAmount,
      },
    });
    
    // Return excess MUSD to user if any
    const excessMusd = musdUtxo.token.amount - musdAmount;
    if (excessMusd > 0n) {
      txBuilder.addOutput({
        to: wallet.tokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: excessMusd,
        },
      });
    }
    
    // BCH change
    const totalBchInput = musdUtxo.satoshis + (feeUtxo?.satoshis ?? 0n);
    const bchUsed = 1000n + (excessMusd > 0n ? 800n : 0n) + 500n; // outputs + fee
    const bchChange = totalBchInput - bchUsed;
    if (bchChange > 546n) {
      txBuilder.addOutput({
        to: wallet.address,
        amount: bchChange,
      });
    }
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Lock TX: ${txid}`);
    console.log('=== MUSD Locked in MintingOrder ===\n');
    
    return {
      lockTxid: txid,
      lockVout: 0,
      covenantAddress: contract.address,
      covenantTokenAddress: contract.tokenAddress,
      contract,
      musdLocked: musdAmount,
      tokenAmount,
      pricePerToken,
    };
  }
  
  // ===========================================================================
  // CANCEL ORDER
  // ===========================================================================
  
  /**
   * Cancel a MintingOrder and reclaim MUSD
   * 
   * Can be called anytime before the coordinator fills the order.
   * Only the original maker can cancel.
   * 
   * @param params - Cancel parameters
   * @returns Cancel result with returned MUSD amount
   */
  async cancel(params: CancelMintingOrderParams): Promise<CancelMintingOrderResult> {
    const { covenantUtxo, contract, wallet } = params;
    
    console.log('\n=== Cancelling MintingOrder ===');
    
    // Verify covenant has MUSD
    if (!covenantUtxo.token) {
      throw new Error('Covenant UTXO has no MUSD');
    }
    if (covenantUtxo.token.category !== MUSD_CATEGORY_TXID) {
      throw new Error(`Wrong token category in covenant. Expected MUSD.`);
    }
    
    const musdAmount = covenantUtxo.token.amount;
    console.log(`MUSD to return: ${musdAmount}`);
    
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    // Build cancel transaction
    const txBuilder = contract.functions
      .cancel(wallet.publicKey, sigTemplate)
      .from(covenantUtxo)
      .to(wallet.tokenAddress, 800n, {
        category: MUSD_CATEGORY_TXID,
        amount: musdAmount,
      });
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Cancel TX: ${txid}`);
    console.log('=== MintingOrder Cancelled ===\n');
    
    return {
      txid,
      musdReturned: musdAmount,
    };
  }
  
  // ===========================================================================
  // CONTRACT HELPERS
  // ===========================================================================
  
  /**
   * Create a MintingOrder contract instance from parameters
   * 
   * Useful for reconstructing contract from stored order data.
   */
  createContract(
    makerPkh: Uint8Array,
    coordinatorPkh: Uint8Array,
    pricePerToken: bigint,
    makerTokenPkh: Uint8Array,
  ): Contract {
    const musdCategoryBytes = getMusdCategoryBytes();
    
    return new Contract(
      MintingOrderArtifact,
      [makerPkh, coordinatorPkh, pricePerToken, makerTokenPkh, musdCategoryBytes],
      { provider: this.provider },
    );
  }
  
  /**
   * Get the unlock script for coordinator fill
   * 
   * Used by MarketFactory when building activation transaction.
   */
  getCoordinatorFillUnlock(
    contract: Contract,
    coordinatorWallet: MintingOrderWallet,
    tokenCategory: Uint8Array,
    tokenAmount: bigint,
    tokenOutputIndex: number,
    musdOutputIndex: number,
  ) {
    const sigTemplate = new SignatureTemplate(coordinatorWallet.privateKey);
    
    return contract.unlock.coordinatorFill(
      coordinatorWallet.publicKey,
      sigTemplate,
      tokenCategory,
      tokenAmount,
      BigInt(tokenOutputIndex),
      BigInt(musdOutputIndex),
    );
  }
  
  /**
   * Verify a MintingOrder covenant UTXO on-chain
   * 
   * Checks that the UTXO exists and contains expected MUSD amount.
   */
  async verifyCovenantUtxo(
    covenantAddress: string,
    expectedMusdAmount: bigint,
  ): Promise<Utxo | null> {
    const utxos = await this.provider.getUtxos(covenantAddress);
    
    for (const utxo of utxos) {
      if (
        utxo.token &&
        utxo.token.category === MUSD_CATEGORY_TXID &&
        utxo.token.amount >= expectedMusdAmount
      ) {
        return utxo;
      }
    }
    
    return null;
  }
  
  /**
   * Get all MintingOrder UTXOs at a covenant address
   */
  async getCovenantUtxos(covenantAddress: string): Promise<Utxo[]> {
    return this.provider.getUtxos(covenantAddress);
  }
}

// =============================================================================
// Factory Function
// =============================================================================

/**
 * Create a MintingOrderCovenant SDK instance
 */
export function createMintingOrderCovenant(
  provider: ElectrumNetworkProvider,
): MintingOrderCovenant {
  return new MintingOrderCovenant(provider);
}

