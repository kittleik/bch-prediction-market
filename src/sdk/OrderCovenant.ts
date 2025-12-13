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
    
    // Create the BuyOrder contract
    const contract = new Contract(
      BuyOrderArtifact,
      [makerPkh, tokenCategory, pricePerToken, makerTokenPkh],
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
    const makerBchPkh = makerPkh;
    
    // Create the SellOrder contract
    const contract = new Contract(
      SellOrderArtifact,
      [makerPkh, tokenCategory, pricePerToken, makerBchPkh],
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
    const { covenantUtxo, contract, fillAmount, tokenUtxo, fillerWallet, makerTokenAddress } = params;
    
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
    const bchAmount = fillAmount * pricePerToken;
    
    console.log(`BCH to receive: ${bchAmount} sats`);
    
    const sigTemplate = new SignatureTemplate(fillerWallet.privateKey);
    
    // Calculate if this is a partial or full fill
    const remainingBch = covenantUtxo.satoshis - bchAmount;
    const isPartialFill = remainingBch > 1000n;
    
    // Build fill transaction using contract function
    const txBuilder = contract.functions.fill(fillAmount)
      .from(covenantUtxo)
      .fromP2PKH(tokenUtxo, sigTemplate);
    
    if (isPartialFill) {
      // Partial fill: covenant continues + tokens to maker + BCH to filler
      txBuilder
        .to(contract.address, remainingBch - 500n)  // Covenant continues
        .to(makerTokenAddress, 546n, {              // Tokens to maker
          category: tokenUtxo.token.category,
          amount: fillAmount,
        })
        .to(fillerWallet.address, bchAmount - 500n); // BCH to filler
    } else {
      // Full fill: tokens to maker + BCH to filler
      txBuilder
        .to(makerTokenAddress, 546n, {              // Tokens to maker
          category: tokenUtxo.token.category,
          amount: fillAmount,
        })
        .to(fillerWallet.address, bchAmount - 500n); // BCH to filler
    }
    
    // Handle remaining tokens if filler had more
    if (tokenUtxo.token.amount > fillAmount) {
      txBuilder.to(fillerWallet.tokenAddress, 546n, {
        category: tokenUtxo.token.category,
        amount: tokenUtxo.token.amount - fillAmount,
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
    
    // Build fill transaction
    const txBuilder = contract.functions.fill(fillAmount)
      .from(covenantUtxo)
      .fromP2PKH(bchUtxo, sigTemplate);
    
    if (isPartialFill) {
      // Partial fill: covenant continues + BCH to maker + tokens to filler
      txBuilder
        .to(contract.tokenAddress, 1000n, {         // Covenant continues with remaining tokens
          category: covenantUtxo.token.category,
          amount: remainingTokens,
        })
        .to(makerBchAddress, bchAmount - 500n)      // BCH to maker
        .to(fillerWallet.tokenAddress, 546n, {      // Tokens to filler
          category: covenantUtxo.token.category,
          amount: fillAmount,
        });
    } else {
      // Full fill: BCH to maker + tokens to filler
      txBuilder
        .to(makerBchAddress, bchAmount - 500n)      // BCH to maker
        .to(fillerWallet.tokenAddress, 546n, {      // Tokens to filler
          category: covenantUtxo.token.category,
          amount: fillAmount,
        });
    }
    
    // Change for filler's BCH
    const bchChange = bchUtxo.satoshis - bchAmount - 500n;
    if (bchChange > 546n) {
      txBuilder.to(fillerWallet.address, bchChange);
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
      
      txBuilder = contract.functions.cancel(wallet.publicKey, sigTemplate)
        .from(covenantUtxo)
        .to(wallet.address, bchAmount);
    } else {
      // Cancel sell order - return tokens to maker
      if (!covenantUtxo.token) {
        throw new Error('Sell order covenant has no tokens');
      }
      
      txBuilder = contract.functions.cancel(wallet.publicKey, sigTemplate)
        .from(covenantUtxo)
        .to(wallet.tokenAddress, 546n, {
          category: covenantUtxo.token.category,
          amount: covenantUtxo.token.amount,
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
   */
  createBuyOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerTokenPkh: Uint8Array,
  ): Contract {
    return new Contract(
      BuyOrderArtifact,
      [makerPkh, tokenCategory, pricePerToken, makerTokenPkh],
      { provider: this.provider },
    );
  }
  
  /**
   * Reconstruct a SellOrder contract from parameters
   */
  createSellOrderContract(
    makerPkh: Uint8Array,
    tokenCategory: Uint8Array,
    pricePerToken: bigint,
    makerBchPkh: Uint8Array,
  ): Contract {
    return new Contract(
      SellOrderArtifact,
      [makerPkh, tokenCategory, pricePerToken, makerBchPkh],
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
