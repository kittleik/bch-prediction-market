/**
 * BCH Prediction Market - Order Covenant SDK
 * 
 * SDK for creating, filling, and cancelling covenant-locked orders.
 * 
 * ARCHITECTURE:
 * - BuyOrder covenant: Locks BCH, accepts tokens to fill
 * - SellOrder covenant: Locks tokens, accepts BCH to fill
 * - Orders can be partially filled (covenant recreates with remainder)
 * - Only maker can cancel and reclaim funds
 * 
 * This enables trustless order books where orders are backed by
 * actual locked funds, not just signatures.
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
} from '@bitauth/libauth';
import { OrderSide, OrderTokenType, ActiveMarket } from './types.js';
import { getMusdCategoryBytes } from '../config/musd.js';
import { getCoordinatorPkhBytes } from '../config/coordinator.js';
import { getFeeWalletPkhBytes, getFeeWalletTokenAddress } from '../config/feeWallet.js';
import { TRADING_FEES, calculateMakerFee, calculateTakerFee } from '../config/fees.js';

// Import contract artifacts
import BuyOrderArtifact from '../../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../../artifacts/SellOrder.json' with { type: 'json' };

// =============================================================================
// Types
// =============================================================================

/**
 * Wallet interface for order operations
 */
export interface OrderWallet {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;        // BCH P2PKH address
  tokenAddress: string;   // Token-aware P2PKH address
}

/**
 * Parameters for creating a buy order covenant
 */
export interface CreateBuyOrderParams {
  /** Active market with token categories */
  market: ActiveMarket;
  /** Token type to buy (YES or NO) */
  tokenType: OrderTokenType;
  /** Amount of tokens to buy */
  amount: bigint;
  /** Price per token in satoshis */
  pricePerToken: bigint;
  /** Wallet for signing and receiving tokens */
  wallet: OrderWallet;
}

/**
 * Parameters for creating a sell order covenant
 */
export interface CreateSellOrderParams {
  /** Active market with token categories */
  market: ActiveMarket;
  /** Token type to sell (YES or NO) */
  tokenType: OrderTokenType;
  /** Amount of tokens to sell */
  amount: bigint;
  /** Price per token in satoshis */
  pricePerToken: bigint;
  /** Wallet for signing and receiving BCH */
  wallet: OrderWallet;
  /** UTXO containing the tokens to lock */
  tokenUtxo: Utxo;
}

/**
 * Parameters for filling a buy order
 */
export interface FillBuyOrderParams {
  /** Covenant UTXO (contains locked BCH) */
  covenantUtxo: Utxo;
  /** Buy order contract instance */
  contract: Contract;
  /** Amount of tokens to provide */
  fillAmount: bigint;
  /** UTXO containing filler's tokens */
  tokenUtxo: Utxo;
  /** Filler's wallet (for signing and receiving BCH) */
  fillerWallet: OrderWallet;
  /** Order maker's token address (where tokens go) */
  makerTokenAddress: string;
  /** Effective price per token (optional, defaults to limit price) */
  effectivePrice?: bigint;
}

/**
 * Parameters for filling a sell order
 */
export interface FillSellOrderParams {
  /** Covenant UTXO (contains locked tokens) */
  covenantUtxo: Utxo;
  /** Sell order contract instance */
  contract: Contract;
  /** Amount of tokens to buy */
  fillAmount: bigint;
  /** UTXO containing filler's BCH */
  bchUtxo: Utxo;
  /** Filler's wallet (for signing and receiving tokens) */
  fillerWallet: OrderWallet;
  /** Order maker's BCH address (where BCH goes) */
  makerBchAddress: string;
}

/**
 * Parameters for cancelling an order
 */
export interface CancelOrderParams {
  /** Covenant UTXO */
  covenantUtxo: Utxo;
  /** Order contract instance */
  contract: Contract;
  /** Order type (buy or sell) */
  orderType: 'buy' | 'sell';
  /** Maker's wallet (must match covenant's makerPkh) */
  wallet: OrderWallet;
}

/**
 * Parameters for executing an atomic swap between SellOrder and BuyOrder covenants
 */
export interface AtomicSwapParams {
  /** SellOrder covenant UTXO (has tokens) */
  sellCovenantUtxo: Utxo;
  /** SellOrder contract instance */
  sellContract: Contract;
  /** BuyOrder covenant UTXO (has BCH) */
  buyCovenantUtxo: Utxo;
  /** BuyOrder contract instance */
  buyContract: Contract;
  /** Amount of tokens to swap (must match both orders) */
  fillAmount: bigint;
  /** Seller's BCH address (P2PKH, where BCH goes) */
  sellerBchAddress: string;
  /** Buyer's token address (P2PKH, where tokens go) */
  buyerTokenAddress: string;
  /** Price per token in satoshis (limit price) */
  pricePerToken: bigint;
  /** Token category hex string */
  tokenCategory: string;
  /** Effective price for buyer (optional, for price improvement) */
  buyerEffectivePrice?: bigint;
  /** Effective price for seller (optional, for price improvement) */
  sellerEffectivePrice?: bigint;
}

/**
 * Result of an atomic swap
 */
export interface AtomicSwapResult {
  /** Transaction ID */
  txid: string;
  /** Amount of tokens swapped */
  tokenAmount: bigint;
  /** Amount of BCH exchanged */
  bchAmount: bigint;
}

/**
 * Result of creating an order covenant
 */
export interface CreateOrderResult {
  /** Transaction ID of the lock transaction */
  lockTxid: string;
  /** Output index of the covenant UTXO */
  lockVout: number;
  /** Covenant contract address */
  covenantAddress: string;
  /** Contract instance for filling/cancelling */
  contract: Contract;
}

/**
 * Result of filling an order
 */
export interface FillOrderResult {
  /** Transaction ID */
  txid: string;
  /** Amount filled */
  fillAmount: bigint;
  /** BCH exchanged */
  bchAmount: bigint;
  /** Whether the order was fully filled */
  fullyFilled: boolean;
}

/**
 * Result of cancelling an order
 */
export interface CancelOrderResult {
  /** Transaction ID */
  txid: string;
}

// =============================================================================
// Order Covenant SDK
// =============================================================================

/**
 * SDK for covenant-locked orders
 */
export class OrderCovenant {
  private provider: ElectrumNetworkProvider;
  
  constructor(provider: ElectrumNetworkProvider) {
    this.provider = provider;
  }
  
  // ===========================================================================
  // CREATE ORDERS
  // ===========================================================================
  
  /**
   * Create a buy order by locking BCH in a covenant
   * 
   * The covenant will accept tokens at the specified price.
   * Only the maker can cancel and reclaim the BCH.
   */
  async createBuyOrder(params: CreateBuyOrderParams): Promise<CreateOrderResult> {
    const { market, tokenType, amount, pricePerToken, wallet } = params;
    
    console.log('\n=== Creating Buy Order Covenant ===');
    console.log(`Token: ${tokenType}`);
    console.log(`Amount: ${amount}`);
    console.log(`Price: ${pricePerToken} sats/token`);
    
    // Calculate total BCH to lock
    const totalBch = amount * pricePerToken;
    console.log(`Total BCH to lock: ${totalBch} sats`);
    
    // Get token category
    const tokenCategory = tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryId
      : market.noCategory.categoryId;
    
    // Derive maker's pubkey hash
    const makerPkh = hash160(wallet.publicKey);
    
    // Derive maker's token address pubkey hash (same key, different format)
    // For simplicity, we'll use the same pkh since the locking bytecode is identical
    const makerTokenPkh = makerPkh;
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();

    // Get fee configuration
    const feeRecipientPkh = getFeeWalletPkhBytes();

    // Create the BuyOrder contract (9 parameters with fees)
    const contract = new Contract(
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
      { provider: this.provider },
    );
    
    console.log(`Covenant address: ${contract.address}`);
    
    // Find a suitable UTXO for locking
    const utxos = await this.provider.getUtxos(wallet.address);
    const fundingUtxo = utxos.find(u => u.satoshis >= totalBch + 1000n && !u.token);
    
    if (!fundingUtxo) {
      throw new Error(`Insufficient BCH. Need ${totalBch + 1000n} sats, available: ${utxos.filter(u => !u.token).reduce((a, u) => a + u.satoshis, 0n)}`);
    }
    
    // Build lock transaction
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      // Output 0: BCH to covenant
      .addOutput({
        to: contract.address,
        amount: totalBch,
      });
    
    // Change output
    const change = fundingUtxo.satoshis - totalBch - 500n;
    if (change > 546n) {
      tx.addOutput({
        to: wallet.address,
        amount: change,
      });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Lock TX: ${txid}`);
    console.log('=== Buy Order Created ===\n');
    
    return {
      lockTxid: txid,
      lockVout: 0,
      covenantAddress: contract.address,
      contract,
    };
  }
  
  /**
   * Create a sell order by locking tokens in a covenant
   * 
   * The covenant will accept BCH at the specified price.
   * Only the maker can cancel and reclaim the tokens.
   */
  async createSellOrder(params: CreateSellOrderParams): Promise<CreateOrderResult> {
    const { market, tokenType, amount, pricePerToken, wallet, tokenUtxo } = params;
    
    console.log('\n=== Creating Sell Order Covenant ===');
    console.log(`Token: ${tokenType}`);
    console.log(`Amount: ${amount}`);
    console.log(`Price: ${pricePerToken} sats/token`);
    
    // Calculate expected BCH when filled
    const expectedBch = amount * pricePerToken;
    console.log(`Expected BCH on fill: ${expectedBch} sats`);
    
    // Verify token UTXO
    if (!tokenUtxo.token) {
      throw new Error('Token UTXO has no token');
    }
    if (tokenUtxo.token.amount < amount) {
      throw new Error(`Token UTXO has insufficient tokens: ${tokenUtxo.token.amount} < ${amount}`);
    }
    
    // Get token category
    const tokenCategory = tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryId
      : market.noCategory.categoryId;
    
    // Verify token category matches
    const utxoCategoryHex = tokenUtxo.token.category;
    const expectedCategoryHex = tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryHex
      : market.noCategory.categoryHex;
    
    if (utxoCategoryHex !== expectedCategoryHex) {
      throw new Error(`Token category mismatch: ${utxoCategoryHex} !== ${expectedCategoryHex}`);
    }
    
    // Derive maker's pubkey hash
    const makerPkh = hash160(wallet.publicKey);
    const makerMusdPkh = makerPkh; // Maker receives MUSD at same address
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();

    // Get fee configuration
    const feeRecipientPkh = getFeeWalletPkhBytes();

    // Create the SellOrder contract (9 parameters with fees)
    const contract = new Contract(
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
      { provider: this.provider },
    );
    
    console.log(`Covenant address: ${contract.address}`);
    
    // Build lock transaction (send tokens to covenant)
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    // Need a small BCH UTXO for fees
    const utxos = await this.provider.getUtxos(wallet.address);
    const feeUtxo = utxos.find(u => u.satoshis >= 1000n && !u.token);
    
    const txBuilder = new TransactionBuilder({ provider: this.provider })
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH());
    
    if (feeUtxo) {
      txBuilder.addInput(feeUtxo, sigTemplate.unlockP2PKH());
    }
    
    // Output 0: Tokens to covenant
    txBuilder.addOutput({
      to: contract.tokenAddress,
      amount: 1000n, // Dust for token UTXO
      token: {
        category: utxoCategoryHex,
        amount: amount,
      },
    });
    
    // If token UTXO has more tokens than we're selling, send remainder back
    if (tokenUtxo.token.amount > amount) {
      txBuilder.addOutput({
        to: wallet.tokenAddress,
        amount: 546n,
        token: {
          category: utxoCategoryHex,
          amount: tokenUtxo.token.amount - amount,
        },
      });
    }
    
    // Change output for BCH
    const totalInput = tokenUtxo.satoshis + (feeUtxo?.satoshis ?? 0n);
    const tokensOutput = 1000n + (tokenUtxo.token.amount > amount ? 546n : 0n);
    const change = totalInput - tokensOutput - 500n;
    if (change > 546n) {
      txBuilder.addOutput({
        to: wallet.address,
        amount: change,
      });
    }
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Lock TX: ${txid}`);
    console.log('=== Sell Order Created ===\n');
    
    return {
      lockTxid: txid,
      lockVout: 0,
      covenantAddress: contract.tokenAddress,
      contract,
    };
  }
  
  // ===========================================================================
  // FILL ORDERS
  // ===========================================================================
  
  /**
   * Fill a buy order by providing tokens
   * 
   * The filler receives BCH from the covenant.
   * The maker receives tokens.
   */
  async fillBuyOrder(params: FillBuyOrderParams): Promise<FillOrderResult> {
    const { covenantUtxo, contract, fillAmount, tokenUtxo, fillerWallet, makerTokenAddress, effectivePrice } = params;

    console.log('\n=== Filling Buy Order ===');
    console.log(`Fill amount: ${fillAmount} tokens`);

    // Verify token UTXO
    if (!tokenUtxo.token) {
      throw new Error('Token UTXO has no token');
    }
    if (tokenUtxo.token.amount < fillAmount) {
      throw new Error(`Insufficient tokens: ${tokenUtxo.token.amount} < ${fillAmount}`);
    }

    // Get price from contract constructor args
    const pricePerToken = contract.bytesize > 0 ? this.getPriceFromBuyContract(contract) : 1n;
    // Use effective price if provided, otherwise use limit price
    const actualEffectivePrice = effectivePrice ?? pricePerToken;
    const bchAmount = fillAmount * actualEffectivePrice;

    console.log(`BCH to receive: ${bchAmount} sats`);
    if (effectivePrice && effectivePrice < pricePerToken) {
      console.log(`Price improvement: ${pricePerToken - effectivePrice} sats/token`);
    }

    const sigTemplate = new SignatureTemplate(fillerWallet.privateKey);

    // Calculate if this is a partial or full fill
    const remainingBch = covenantUtxo.satoshis - bchAmount;
    const isPartialFill = remainingBch > 1000n;

    // Build fill transaction using TransactionBuilder API
    // Pass effectivePrice to the contract's fill() function
    let txBuilder = new TransactionBuilder({ provider: this.provider })
      .addInput(covenantUtxo, contract.unlock.fill(fillAmount, actualEffectivePrice))
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH());
    
    if (isPartialFill) {
      // Partial fill: covenant continues + tokens to maker + BCH to filler
      txBuilder = txBuilder
        .addOutput({ to: contract.address, amount: remainingBch - 500n })  // Covenant continues
        .addOutput({
          to: makerTokenAddress,
          amount: 546n,
          token: {
            category: tokenUtxo.token.category,
            amount: fillAmount,
          },
        })
        .addOutput({ to: fillerWallet.address, amount: bchAmount - 500n }); // BCH to filler
    } else {
      // Full fill: tokens to maker + BCH to filler
      txBuilder = txBuilder
        .addOutput({
          to: makerTokenAddress,
          amount: 546n,
          token: {
            category: tokenUtxo.token.category,
            amount: fillAmount,
          },
        })
        .addOutput({ to: fillerWallet.address, amount: bchAmount - 500n }); // BCH to filler
    }
    
    // Handle remaining tokens if filler had more
    if (tokenUtxo.token.amount > fillAmount) {
      txBuilder = txBuilder.addOutput({
        to: fillerWallet.tokenAddress,
        amount: 546n,
        token: {
          category: tokenUtxo.token.category,
          amount: tokenUtxo.token.amount - fillAmount,
        },
      });
    }
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Fill TX: ${txid}`);
    console.log(`Fully filled: ${!isPartialFill}`);
    console.log('=== Buy Order Filled ===\n');
    
    return {
      txid,
      fillAmount,
      bchAmount,
      fullyFilled: !isPartialFill,
    };
  }
  
  /**
   * Fill a sell order by providing BCH
   * 
   * The filler receives tokens from the covenant.
   * The maker receives BCH.
   */
  async fillSellOrder(params: FillSellOrderParams): Promise<FillOrderResult> {
    const { covenantUtxo, contract, fillAmount, bchUtxo, fillerWallet, makerBchAddress } = params;
    
    console.log('\n=== Filling Sell Order ===');
    console.log(`Fill amount: ${fillAmount} tokens`);
    
    // Verify covenant has tokens
    if (!covenantUtxo.token) {
      throw new Error('Covenant UTXO has no tokens');
    }
    if (covenantUtxo.token.amount < fillAmount) {
      throw new Error(`Covenant has insufficient tokens: ${covenantUtxo.token.amount} < ${fillAmount}`);
    }
    
    // Get price from contract
    const pricePerToken = this.getPriceFromSellContract(contract);
    const bchAmount = fillAmount * pricePerToken;
    
    console.log(`BCH required: ${bchAmount} sats`);
    
    // Verify BCH UTXO
    if (bchUtxo.satoshis < bchAmount) {
      throw new Error(`Insufficient BCH: ${bchUtxo.satoshis} < ${bchAmount}`);
    }
    
    const sigTemplate = new SignatureTemplate(fillerWallet.privateKey);
    
    // Calculate if partial or full fill
    const remainingTokens = covenantUtxo.token.amount - fillAmount;
    const isPartialFill = remainingTokens > 0n;
    
    // Build fill transaction using TransactionBuilder API
    let txBuilder = new TransactionBuilder({ provider: this.provider })
      .addInput(covenantUtxo, contract.unlock.fill(fillAmount))
      .addInput(bchUtxo, sigTemplate.unlockP2PKH());
    
    if (isPartialFill) {
      // Partial fill: covenant continues + BCH to maker + tokens to filler
      txBuilder = txBuilder
        .addOutput({
          to: contract.tokenAddress,
          amount: 1000n,
          token: {
            category: covenantUtxo.token.category,
            amount: remainingTokens,
          },
        })
        .addOutput({ to: makerBchAddress, amount: bchAmount - 500n })      // BCH to maker
        .addOutput({
          to: fillerWallet.tokenAddress,
          amount: 546n,
          token: {
            category: covenantUtxo.token.category,
            amount: fillAmount,
          },
        });
    } else {
      // Full fill: BCH to maker + tokens to filler
      txBuilder = txBuilder
        .addOutput({ to: makerBchAddress, amount: bchAmount - 500n })      // BCH to maker
        .addOutput({
          to: fillerWallet.tokenAddress,
          amount: 546n,
          token: {
            category: covenantUtxo.token.category,
            amount: fillAmount,
          },
        });
    }
    
    // Change for filler's BCH
    const bchChange = bchUtxo.satoshis - bchAmount - 500n;
    if (bchChange > 546n) {
      txBuilder = txBuilder.addOutput({ to: fillerWallet.address, amount: bchChange });
    }
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Fill TX: ${txid}`);
    console.log(`Fully filled: ${!isPartialFill}`);
    console.log('=== Sell Order Filled ===\n');
    
    return {
      txid,
      fillAmount,
      bchAmount,
      fullyFilled: !isPartialFill,
    };
  }
  
  // ===========================================================================
  // ATOMIC SWAPS
  // ===========================================================================
  
  /**
   * Execute an atomic swap between SellOrder and BuyOrder covenants
   * 
   * This uses the atomicFill() functions in both contracts to execute
   * a trustless swap without any intermediary signatures.
   * 
   * Transaction structure:
   *   Input 0: SellOrder covenant (tokens)
   *   Input 1: BuyOrder covenant (BCH)
   *   Output 0: BCH to seller
   *   Output 1: Tokens to buyer
   * 
   * Both covenants validate the outputs match their requirements.
   */
  async executeAtomicSwap(params: AtomicSwapParams): Promise<AtomicSwapResult> {
    const {
      sellCovenantUtxo,
      sellContract,
      buyCovenantUtxo,
      buyContract,
      fillAmount,
      sellerBchAddress,
      buyerTokenAddress,
      pricePerToken,
      tokenCategory,
      buyerEffectivePrice,
      sellerEffectivePrice,
    } = params;

    console.log('\n=== Executing Atomic Swap ===');
    console.log(`Fill amount: ${fillAmount} tokens`);
    console.log(`Price: ${pricePerToken} sats/token`);

    // Use effective prices if provided, otherwise use limit price
    const actualBuyerEffectivePrice = buyerEffectivePrice ?? pricePerToken;
    const actualSellerEffectivePrice = sellerEffectivePrice ?? pricePerToken;

    const bchAmount = fillAmount * actualSellerEffectivePrice;
    console.log(`BCH amount: ${bchAmount} sats`);

    if (buyerEffectivePrice && buyerEffectivePrice < pricePerToken) {
      console.log(`Buyer price improvement: ${pricePerToken - buyerEffectivePrice} sats/token`);
    }
    
    // Verify sell covenant has tokens
    if (!sellCovenantUtxo.token) {
      throw new Error('SellOrder covenant has no tokens');
    }
    if (sellCovenantUtxo.token.amount < fillAmount) {
      throw new Error(`SellOrder has insufficient tokens: ${sellCovenantUtxo.token.amount} < ${fillAmount}`);
    }
    
    // Verify buy covenant has BCH
    if (buyCovenantUtxo.satoshis < bchAmount) {
      throw new Error(`BuyOrder has insufficient BCH: ${buyCovenantUtxo.satoshis} < ${bchAmount}`);
    }
    
    // Build locking bytecodes for the recipients
    // P2PKH format: OP_DUP OP_HASH160 <20-byte-hash> OP_EQUALVERIFY OP_CHECKSIG
    const sellerPkh = this.addressToPkh(sellerBchAddress);
    const buyerPkh = this.addressToPkh(buyerTokenAddress);
    
    const sellerLockingBytecode = new Uint8Array([
      0x76, 0xa9, 0x14, // OP_DUP OP_HASH160 PUSH(20)
      ...sellerPkh,
      0x88, 0xac,       // OP_EQUALVERIFY OP_CHECKSIG
    ]);
    
    const buyerLockingBytecode = new Uint8Array([
      0x76, 0xa9, 0x14,
      ...buyerPkh,
      0x88, 0xac,
    ]);
    
    // Calculate fee allowance
    const maxFee = Math.max(Number(bchAmount) / 200, 1000);
    
    // Build the atomic swap transaction
    // Input 0: SellOrder covenant - uses atomicFill(fillAmount, buyerLockingBytecode)
    //          (SellOrder doesn't have effectivePrice - seller gets their ask price)
    // Input 1: BuyOrder covenant - uses atomicFill(fillAmount, effectivePrice, sellerLockingBytecode)
    //          (BuyOrder has effectivePrice for price improvement refunds)
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(sellCovenantUtxo, sellContract.unlock.atomicFill(
        fillAmount,
        buyerLockingBytecode,
      ))
      .addInput(buyCovenantUtxo, buyContract.unlock.atomicFill(
        fillAmount,
        actualBuyerEffectivePrice,
        sellerLockingBytecode,
      ))
      // Output 0: BCH to seller
      .addOutput({
        to: sellerBchAddress,
        amount: bchAmount - BigInt(Math.floor(maxFee / 2)),
      })
      // Output 1: Tokens to buyer
      .addOutput({
        to: buyerTokenAddress,
        amount: 800n, // Minimum for token output
        token: {
          category: tokenCategory,
          amount: fillAmount,
        },
      });
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Atomic Swap TX: ${txid}`);
    console.log('=== Atomic Swap Complete ===\n');
    
    return {
      txid,
      tokenAmount: fillAmount,
      bchAmount,
    };
  }
  
  /**
   * Extract the public key hash from a BCH address
   */
  private addressToPkh(address: string): Uint8Array {
    // Remove prefix (bchtest: or bitcoincash:)
    const parts = address.split(':');
    const payload = parts.length > 1 ? parts[1] : parts[0];
    
    // Decode cashaddr to get the hash
    // For simplicity, we use a basic approach - in production use @bitauth/libauth
    const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const data: number[] = [];
    
    for (const char of payload.toLowerCase()) {
      const idx = CHARSET.indexOf(char);
      if (idx === -1) continue;
      data.push(idx);
    }
    
    // Skip the version byte (first 8 groups of 5 bits = 1 byte)
    // and extract the 20-byte hash (next 160 bits = 32 groups of 5 bits)
    // This is a simplified extraction - assumes P2PKH
    const bits: number[] = [];
    for (let i = 1; i < data.length - 8; i++) { // Skip version, exclude checksum
      for (let j = 4; j >= 0; j--) {
        bits.push((data[i] >> j) & 1);
      }
    }
    
    // Convert bits to bytes (take first 160 bits = 20 bytes)
    const hashBytes: number[] = [];
    for (let i = 0; i < 160 && i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8 && i + j < bits.length; j++) {
        byte = (byte << 1) | bits[i + j];
      }
      hashBytes.push(byte);
    }
    
    return new Uint8Array(hashBytes);
  }
  
  // ===========================================================================
  // CANCEL ORDERS
  // ===========================================================================
  
  /**
   * Cancel an order and reclaim funds
   * 
   * Only the maker (matching makerPkh) can cancel.
   */
  async cancelOrder(params: CancelOrderParams): Promise<CancelOrderResult> {
    const { covenantUtxo, contract, orderType, wallet } = params;
    
    console.log(`\n=== Cancelling ${orderType} Order ===`);
    
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    let txBuilder;
    
    if (orderType === 'buy') {
      // Cancel buy order - return BCH to maker
      const bchAmount = covenantUtxo.satoshis - 500n;
      
      txBuilder = new TransactionBuilder({ provider: this.provider })
        .addInput(covenantUtxo, contract.unlock.cancel(wallet.publicKey, sigTemplate))
        .addOutput({ to: wallet.address, amount: bchAmount });
    } else {
      // Cancel sell order - return tokens to maker
      if (!covenantUtxo.token) {
        throw new Error('Sell order covenant has no tokens');
      }
      
      txBuilder = new TransactionBuilder({ provider: this.provider })
        .addInput(covenantUtxo, contract.unlock.cancel(wallet.publicKey, sigTemplate))
        .addOutput({
          to: wallet.tokenAddress,
          amount: 546n,
          token: {
            category: covenantUtxo.token.category,
            amount: covenantUtxo.token.amount,
          },
        });
    }
    
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Cancel TX: ${txid}`);
    console.log('=== Order Cancelled ===\n');
    
    return { txid };
  }
  
  // ===========================================================================
  // HELPER METHODS
  // ===========================================================================
  
  /**
   * Reconstruct a BuyOrder contract from parameters
   * BuyOrder contract has 9 parameters including fee configuration
   */
  createBuyOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerTokenPkh: Uint8Array,
  ): Contract {
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();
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
      { provider: this.provider },
    );
  }
  
  /**
   * Reconstruct a SellOrder contract from parameters
   * SellOrder contract has 9 parameters including fee configuration
   */
  createSellOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerMusdPkh: Uint8Array,
  ): Contract {
    const musdCategory = getMusdCategoryBytes();
    const coordinatorPkh = getCoordinatorPkhBytes();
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
      { provider: this.provider },
    );
  }
  
  /**
   * Get covenant UTXOs for a contract address
   */
  async getCovenantUtxos(contractAddress: string): Promise<Utxo[]> {
    return this.provider.getUtxos(contractAddress);
  }
  
  /**
   * Extract price from BuyOrder contract
   * Note: In production, this would parse the contract args
   */
  private getPriceFromBuyContract(contract: Contract): bigint {
    // TODO: Parse from contract artifact/address
    // For now, this is a placeholder
    return 1n;
  }
  
  /**
   * Extract price from SellOrder contract
   */
  private getPriceFromSellContract(contract: Contract): bigint {
    // TODO: Parse from contract artifact/address
    return 1n;
  }
}

// =============================================================================
// Factory Function
// =============================================================================

/**
 * Create an OrderCovenant SDK instance
 */
export function createOrderCovenant(provider: ElectrumNetworkProvider): OrderCovenant {
  return new OrderCovenant(provider);
}
