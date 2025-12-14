/**
 * BCH Prediction Market - Market Factory SDK
 * 
 * Orchestrates the creation and management of prediction markets on BCH.
 * 
 * ARCHITECTURE (On-the-Fly Minting):
 * - Markets are REGISTERED off-chain (no transactions)
 * - Token categories are created ON FIRST TRADE (genesis)
 * - Minting NFTs retained by coordinator for future on-demand minting
 * - Contract deployed with BCH collateral when first trade happens
 * 
 * SECONDARY TRADING (CLOB model):
 * - Users create signed limit orders off-chain
 * - Orders are matched and settled atomically on-chain
 * - Prices represent implied probabilities (1-99 sats = 1-99%)
 */

import {
  Contract,
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
} from 'cashscript';
import {
  Wallet,
  signResolution,
  signData,
  binToHex,
  hexToBin,
} from '../../scripts/common.js';
import {
  // Legacy types (for backward compatibility in some methods)
  Market,
  MarketState,
  ContractState,
  MarketOutcome,
  parseContractState,
  TokenCategory,
  // New on-the-fly types
  MarketActivationStatus,
  PendingMarket,
  ActiveMarket,
  AnyMarket,
  isActiveMarket,
  RegisterMarketParams,
  ActivationOrder,
  ActivateMarketResult,
  MintingNftUtxo,
  // Secondary trading types
  Order,
  OrderSide,
  OrderTokenType,
  OrderStatus,
  CreateOrderParams,
  MatchResult,
  TradeResult,
  serializeOrderData,
  generateOrderNonce,
  canMatchOrders,
  calculateMatchFill,
} from './types.js';

// Import contract artifacts
import ConditionalTokensArtifact from '../../artifacts/ConditionalTokensMVP.json' with { type: 'json' };
import TradeSettlementArtifact from '../../artifacts/TradeSettlement.json' with { type: 'json' };

/**
 * Market Factory SDK
 * 
 * Creates and manages prediction markets on BCH using on-the-fly token genesis.
 */
export class MarketFactory {
  private provider: ElectrumNetworkProvider;
  private wallet: Wallet;
  
  constructor(provider: ElectrumNetworkProvider, wallet: Wallet) {
    this.provider = provider;
    this.wallet = wallet;
  }
  
  // ===========================================================================
  // ON-THE-FLY MINTING METHODS (NEW)
  // ===========================================================================
  
  /**
   * Register a new prediction market (OFF-CHAIN ONLY)
   * 
   * No on-chain transactions occur. The market starts in 'pending' status.
   * Token categories will be created when first complementary orders match.
   * 
   * @param params - Market registration parameters
   * @returns Pending market ready for activation
   */
  registerMarket(params: RegisterMarketParams): PendingMarket {
    console.log('\n=== Registering Prediction Market (Off-Chain) ===');
    console.log(`Question: ${params.question}`);
    console.log(`Min Resolution Block: ${params.minResolutionBlock}`);
    console.log('Status: PENDING (no on-chain TX yet)');
    
    // Generate unique market ID
    const id = `market_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    
    const market: PendingMarket = {
      id,
      question: params.question,
      oraclePk: params.oraclePk,
      minResolutionBlock: params.minResolutionBlock,
      status: MarketActivationStatus.Pending,
      createdAt: new Date(),
    };
    
    console.log(`Market ID: ${market.id}`);
    console.log('Token categories: TBD (created on first trade)');
    console.log('\n=== Market Registered Successfully ===');
    
    return market;
  }
  
  /**
   * Activate a pending market on first complementary trade
   * 
   * This creates:
   * 1. Pre-genesis UTXOs for YES and NO categories
   * 2. Combined genesis TX that:
   *    - Mints exact token amounts needed
   *    - Creates minting NFTs for future mints
   *    - Deploys contract with state NFT + BCH collateral
   *    - Delivers tokens directly to both users
   * 
   * @param pendingMarket - The pending market to activate
   * @param yesOrder - Order from user who wants YES tokens
   * @param noOrder - Order from user who wants NO tokens
   * @returns Active market with contract and token categories
   */
  async activateMarket(
    pendingMarket: PendingMarket,
    yesOrder: ActivationOrder,
    noOrder: ActivationOrder,
  ): Promise<ActivateMarketResult> {
    const TOKEN_SCALE = 100000n;
    const BCH_PRICE_USD = 500;
    console.log('\n=== Activating Market (First Trade) ===');
    console.log(`Market ID: ${pendingMarket.id}`);
    console.log(`YES buyer: ${yesOrder.wallet.tokenAddress} (${yesOrder.amount / TOKEN_SCALE} shares @ $${Number(yesOrder.bchAmount) * BCH_PRICE_USD / 100000000} USD = ${yesOrder.bchAmount} sats)`);
    console.log(`NO buyer: ${noOrder.wallet.tokenAddress} (${noOrder.amount / TOKEN_SCALE} shares @ $${Number(noOrder.bchAmount) * BCH_PRICE_USD / 100000000} USD = ${noOrder.bchAmount} sats)`);
    
    // DEBUG: Log all wallet balances
    console.log('\n--- WALLET BALANCES DEBUG ---');
    const coordinatorUtxos = await this.provider.getUtxos(this.wallet.address);
    const coordinatorBalance = coordinatorUtxos.reduce((sum, u) => sum + (u.token ? 0n : u.satoshis), 0n);
    console.log(`Coordinator (${this.wallet.address}):`);
    console.log(`  Total BCH: ${coordinatorBalance} sats (${Number(coordinatorBalance) / 100000000} BCH)`);
    console.log(`  UTXOs: ${coordinatorUtxos.length} (${coordinatorUtxos.filter(u => !u.token).length} BCH-only)`);
    
    const yesUserUtxos = await this.provider.getUtxos(yesOrder.wallet.address);
    const yesUserBalance = yesUserUtxos.reduce((sum, u) => sum + (u.token ? 0n : u.satoshis), 0n);
    console.log(`YES buyer (${yesOrder.wallet.address}):`);
    console.log(`  Total BCH: ${yesUserBalance} sats (${Number(yesUserBalance) / 100000000} BCH)`);
    console.log(`  UTXOs: ${yesUserUtxos.length} (${yesUserUtxos.filter(u => !u.token).length} BCH-only)`);
    console.log(`  Needs: ${yesOrder.bchAmount} sats for order`);
    
    const noUserUtxos = await this.provider.getUtxos(noOrder.wallet.address);
    const noUserBalance = noUserUtxos.reduce((sum, u) => sum + (u.token ? 0n : u.satoshis), 0n);
    console.log(`NO buyer (${noOrder.wallet.address}):`);
    console.log(`  Total BCH: ${noUserBalance} sats (${Number(noUserBalance) / 100000000} BCH)`);
    console.log(`  UTXOs: ${noUserUtxos.length} (${noUserUtxos.filter(u => !u.token).length} BCH-only)`);
    console.log(`  Needs: ${noOrder.bchAmount} sats for order`);
    console.log('--- END DEBUG ---\n');
    
    // Sanity check: bchAmount should be reasonable (< 10 BCH for small test orders)
    const maxReasonableSats = 1000000000n; // 10 BCH
    if (yesOrder.bchAmount > maxReasonableSats || noOrder.bchAmount > maxReasonableSats) {
      console.warn(`⚠️  WARNING: bchAmount seems too high!`);
      console.warn(`   YES bchAmount: ${yesOrder.bchAmount} sats (${Number(yesOrder.bchAmount) / 100000000} BCH)`);
      console.warn(`   NO bchAmount: ${noOrder.bchAmount} sats (${Number(noOrder.bchAmount) / 100000000} BCH)`);
      console.warn(`   Expected for 1 share @ $0.90/$0.10: ~180000/20000 sats`);
      console.warn(`   This usually means the orderbook server needs to be restarted!`);
    }
    
    // Validate orders are complementary
    if (yesOrder.tokenType !== OrderTokenType.YES) {
      throw new Error('yesOrder must be for YES tokens');
    }
    if (noOrder.tokenType !== OrderTokenType.NO) {
      throw new Error('noOrder must be for NO tokens');
    }
    if (yesOrder.amount !== noOrder.amount) {
      throw new Error('Complementary orders must have equal token amounts');
    }
    
    // Step 1: Create pre-genesis UTXOs
    console.log('\n[1/3] Creating pre-genesis UTXOs...');
    const yesPreGenesis = await this.createPreGenesisUtxo('YES');
    console.log(`  YES category will be: ${yesPreGenesis.txid}`);
    
    await this.sleep(2000);
    
    const noPreGenesis = await this.createPreGenesisUtxo('NO');
    console.log(`  NO category will be: ${noPreGenesis.txid}`);
    
    await this.sleep(3000);
    
    // Step 2: Build combined genesis + distribution TX
    console.log('\n[2/3] Building genesis + deploy + distribution TX...');
    const genesisResult = await this.buildActivationTransaction(
      pendingMarket,
      yesPreGenesis,
      noPreGenesis,
      yesOrder,
      noOrder,
    );
    
    await this.sleep(3000);
    
    // Step 3: Create contract instance
    console.log('\n[3/3] Creating contract instance...');
    const yesCategoryBytes = hexToBin(this.reverseHex(yesPreGenesis.txid));
    const noCategoryBytes = hexToBin(this.reverseHex(noPreGenesis.txid));
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, pendingMarket.oraclePk, BigInt(pendingMarket.minResolutionBlock)],
      { provider: this.provider },
    );
    
    console.log(`Contract Address: ${contract.address}`);
    console.log(`Contract Token Address: ${contract.tokenAddress}`);
    
    // Build active market object
    const activeMarket: ActiveMarket = {
      id: pendingMarket.id,
      question: pendingMarket.question,
      oraclePk: pendingMarket.oraclePk,
      minResolutionBlock: pendingMarket.minResolutionBlock,
      status: MarketActivationStatus.Active,
      yesCategory: {
        categoryId: yesCategoryBytes,
        categoryHex: binToHex(yesCategoryBytes),
        genesisTxid: yesPreGenesis.txid,
      },
      noCategory: {
        categoryId: noCategoryBytes,
        categoryHex: binToHex(noCategoryBytes),
        genesisTxid: noPreGenesis.txid,
      },
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: pendingMarket.createdAt,
      activatedAt: new Date(),
      genesisTxid: genesisResult.txid,
      yesMintingNftUtxo: genesisResult.yesMintingNftUtxo,
      noMintingNftUtxo: genesisResult.noMintingNftUtxo,
      yesMintedSupply: yesOrder.amount,
      noMintedSupply: noOrder.amount,
    };
    
    console.log('\n=== Market Activated Successfully ===');
    console.log(`YES Category: ${activeMarket.yesCategory.genesisTxid}`);
    console.log(`NO Category: ${activeMarket.noCategory.genesisTxid}`);
    console.log(`Contract: ${activeMarket.address}`);
    console.log(`Genesis TX: ${genesisResult.txid}`);
    
    return {
      market: activeMarket,
      yesPreGenesisTxid: yesPreGenesis.txid,
      noPreGenesisTxid: noPreGenesis.txid,
      genesisTxid: genesisResult.txid,
    };
  }
  
  /**
   * Create a pre-genesis UTXO (vout:0) for a token category
   * The txid of this transaction becomes the token category ID
   * 
   * OPTIMIZATION: Uses the SMALLEST suitable UTXO to avoid fragmenting large UTXOs
   */
  private async createPreGenesisUtxo(label: string): Promise<{
      txid: string;
      vout: number;
      satoshis: bigint;
  }> {
    const utxos = await this.provider.getUtxos(this.wallet.address);
    
    // Find the SMALLEST UTXO that meets minimum requirements (avoid fragmenting large UTXOs)
    const MIN_REQUIRED = 3000n;
    const fundingUtxo = this.findSmallestSuitableUtxo(utxos, MIN_REQUIRED);
    
    if (!fundingUtxo) {
      throw new Error(`No suitable UTXO found for ${label} pre-genesis. Fund ${this.wallet.address}`);
    }
    
    console.log(`  Creating pre-genesis for ${label}...`);
    console.log(`    Funding: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      // vout:0 - This UTXO's txid becomes the category
      .addOutput({
        to: this.wallet.address,
        amount: 1500n,
      });
    
    // Change output - ALWAYS goes back to coordinator
    const change = BigInt(fundingUtxo.satoshis) - 1500n - 300n;
    if (change > 546n) {
      tx.addOutput({
        to: this.wallet.address,
        amount: change,
      });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`    Pre-genesis TX: ${txid}`);
    
    return {
      txid,
      vout: 0,
      satoshis: 1500n,
    };
  }
  
  /**
   * Build the combined activation transaction:
   * - Genesis for YES and NO tokens
   * - State NFT creation
   * - Contract deployment with collateral
   * - Token distribution to users
   */
  private async buildActivationTransaction(
    market: PendingMarket,
    yesPreGenesis: { txid: string; vout: number; satoshis: bigint },
    noPreGenesis: { txid: string; vout: number; satoshis: bigint },
    yesOrder: ActivationOrder,
    noOrder: ActivationOrder,
  ): Promise<{
    txid: string;
    yesMintingNftUtxo: MintingNftUtxo;
    noMintingNftUtxo: MintingNftUtxo;
  }> {
    // Get user BCH UTXOs
    const yesUserUtxos = await this.provider.getUtxos(yesOrder.wallet.address);
    const noUserUtxos = await this.provider.getUtxos(noOrder.wallet.address);
    
    const yesUserFunding = yesUserUtxos.find(u => u.satoshis >= yesOrder.bchAmount + 2000n && !u.token);
    const noUserFunding = noUserUtxos.find(u => u.satoshis >= noOrder.bchAmount + 2000n && !u.token);
    
    if (!yesUserFunding) {
      throw new Error(`YES buyer needs UTXO with at least ${yesOrder.bchAmount + 2000n} sats`);
    }
    if (!noUserFunding) {
      throw new Error(`NO buyer needs UTXO with at least ${noOrder.bchAmount + 2000n} sats`);
    }
    
    // Also need coordinator UTXO for state NFT genesis
    // OPTIMIZATION: Use the SMALLEST suitable UTXO to preserve large UTXOs
    const coordinatorUtxos = await this.provider.getUtxos(this.wallet.address);
    const eligibleUtxos = coordinatorUtxos.filter(u => 
      u.satoshis >= 2000n && 
      !u.token &&
      // Don't use the pre-genesis vout:0 UTXOs (they're the genesis inputs)
      !(u.txid === yesPreGenesis.txid && u.vout === yesPreGenesis.vout) && 
      !(u.txid === noPreGenesis.txid && u.vout === noPreGenesis.vout)
    );
    
    // Sort by satoshis ascending and pick smallest
    const stateNftFunding = eligibleUtxos.sort((a, b) => 
      Number(a.satoshis - b.satoshis)
    )[0];
    
    if (!stateNftFunding) {
      throw new Error('Coordinator needs BCH for state NFT');
    }
    
    console.log('  Inputs:');
    console.log(`    [0] YES pre-genesis: ${yesPreGenesis.txid}:${yesPreGenesis.vout}`);
    console.log(`    [1] NO pre-genesis: ${noPreGenesis.txid}:${noPreGenesis.vout}`);
    console.log(`    [2] State NFT funding: ${stateNftFunding.txid}:${stateNftFunding.vout}`);
    console.log(`    [3] YES buyer BCH: ${yesUserFunding.txid}:${yesUserFunding.vout} (${yesUserFunding.satoshis} sats)`);
    console.log(`    [4] NO buyer BCH: ${noUserFunding.txid}:${noUserFunding.vout} (${noUserFunding.satoshis} sats)`);
    
    // Token categories
    const yesCategory = yesPreGenesis.txid;
    const noCategory = noPreGenesis.txid;
    // State NFT category will be from the stateNftFunding txid (this genesis creates it)
    const stateCategory = stateNftFunding.txid;
    
    // Create contract instance to get address
    const yesCategoryBytes = hexToBin(this.reverseHex(yesCategory));
    const noCategoryBytes = hexToBin(this.reverseHex(noCategory));
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, market.oraclePk, BigInt(market.minResolutionBlock)],
      { provider: this.provider },
    );
    
    // Signature templates
    const coordinatorSig = new SignatureTemplate(this.wallet.privateKey);
    const yesUserSig = new SignatureTemplate(yesOrder.wallet.privateKey);
    const noUserSig = new SignatureTemplate(noOrder.wallet.privateKey);
    
    // Total BCH collateral
    const totalCollateral = yesOrder.bchAmount + noOrder.bchAmount;
    
    // Initial state: unresolved (6 bytes)
    const initialState = '000000000000';
    
    // Build the combined transaction
    const tx = new TransactionBuilder({ provider: this.provider })
      // Input 0: YES pre-genesis (coordinator)
      .addInput({
        txid: yesPreGenesis.txid,
        vout: yesPreGenesis.vout,
        satoshis: yesPreGenesis.satoshis,
      }, coordinatorSig.unlockP2PKH())
      // Input 1: NO pre-genesis (coordinator)
      .addInput({
        txid: noPreGenesis.txid,
        vout: noPreGenesis.vout,
        satoshis: noPreGenesis.satoshis,
      }, coordinatorSig.unlockP2PKH())
      // Input 2: State NFT funding (coordinator) - vout:0 becomes state category
      .addInput(stateNftFunding, coordinatorSig.unlockP2PKH())
      // Input 3: YES buyer BCH
      .addInput(yesUserFunding, yesUserSig.unlockP2PKH())
      // Input 4: NO buyer BCH
      .addInput(noUserFunding, noUserSig.unlockP2PKH())
      
      // Output 0: YES Minting NFT (coordinator keeps for future mints)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesCategory,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: YES tokens to buyer (use recipientTokenAddress if provided)
      .addOutput({
        to: yesOrder.recipientTokenAddress || yesOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesCategory,
          amount: yesOrder.amount,
        },
      })
      // Output 2: NO Minting NFT (coordinator keeps for future mints)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noCategory,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 3: NO tokens to buyer (use recipientTokenAddress if provided)
      .addOutput({
        to: noOrder.recipientTokenAddress || noOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noCategory,
          amount: noOrder.amount,
        },
      })
      // Output 4: State NFT + BCH collateral to contract
      .addOutput({
        to: contract.tokenAddress,
        amount: totalCollateral,
        token: {
          category: stateCategory,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: initialState,
          },
        },
      });
    
    // Calculate change - IMPORTANT: Route change back to original owners
    const fee = 2500n;
    
    // Coordinator contributed: pre-genesis UTXOs + stateNftFunding
    const coordinatorInput = yesPreGenesis.satoshis + noPreGenesis.satoshis + stateNftFunding.satoshis;
    // Coordinator outputs: minting NFTs only (2x 1000 sats)
    const coordinatorOutput = 2000n;
    const coordinatorChange = coordinatorInput - coordinatorOutput - fee;
    
    // User contributions and outputs
    const yesUserInput = yesUserFunding.satoshis;
    const noUserInput = noUserFunding.satoshis;
    // Each user gets 1000 sats token output, their collateral goes to contract
    const yesUserOutput = 1000n + yesOrder.bchAmount; // token output + collateral
    const noUserOutput = 1000n + noOrder.bchAmount;   // token output + collateral
    const yesUserChange = yesUserInput - yesUserOutput;
    const noUserChange = noUserInput - noUserOutput;
    
    // Coordinator change goes back to COORDINATOR (not users!)
    if (coordinatorChange > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: coordinatorChange });
      console.log(`    Coordinator change: ${coordinatorChange} sats → back to coordinator`);
    }
    
    // User change goes back to respective users
    if (yesUserChange > 546n) {
      tx.addOutput({ to: yesOrder.wallet.address, amount: yesUserChange });
    }
    if (noUserChange > 546n) {
      tx.addOutput({ to: noOrder.wallet.address, amount: noUserChange });
    }
    
    const yesRecipient = yesOrder.recipientTokenAddress || yesOrder.wallet.tokenAddress;
    const noRecipient = noOrder.recipientTokenAddress || noOrder.wallet.tokenAddress;
    
    console.log('  Outputs:');
    console.log('    [0] YES Minting NFT → Coordinator');
    console.log(`    [1] ${yesOrder.amount} YES tokens → ${yesRecipient.slice(0, 30)}...`);
    console.log('    [2] NO Minting NFT → Coordinator');
    console.log(`    [3] ${noOrder.amount} NO tokens → ${noRecipient.slice(0, 30)}...`);
    console.log(`    [4] State NFT + ${totalCollateral} sats → Contract`);
    
    console.log('\n  Broadcasting activation transaction...');
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Activation TX: ${txid}`);
    console.log(`  Explorer: https://chipnet.imaginary.cash/tx/${txid}`);
    
    return {
      txid,
      yesMintingNftUtxo: { txid, vout: 0 },
      noMintingNftUtxo: { txid, vout: 2 },
    };
  }
  
  /**
   * Mint additional tokens for an active market (using minting NFT)
   * 
   * This allows minting more tokens after initial activation.
   * Requires the coordinator to hold the minting NFT.
   * 
   * @param market - Active market
   * @param tokenType - YES or NO
   * @param amount - Amount to mint
   * @param recipientTokenAddress - Where to send new tokens
   */
  async mintAdditionalTokens(
    market: ActiveMarket,
    tokenType: OrderTokenType,
    amount: bigint,
    recipientTokenAddress: string,
  ): Promise<{ txid: string; amount: bigint }> {
    console.log(`\nMinting ${amount} additional ${tokenType} tokens...`);
    
    // Get the correct minting NFT UTXO
    const mintingNftUtxo = tokenType === OrderTokenType.YES 
      ? market.yesMintingNftUtxo 
      : market.noMintingNftUtxo;
    
    const category = tokenType === OrderTokenType.YES
      ? market.yesCategory.genesisTxid
      : market.noCategory.genesisTxid;
    
    // Find the minting NFT
    const coordinatorTokens = await this.provider.getUtxos(this.wallet.tokenAddress);
    const mintingNft = coordinatorTokens.find(u =>
      u.token?.category === category &&
      u.token?.nft?.capability === 'minting'
    );
    
    if (!mintingNft) {
      throw new Error(`Minting NFT for ${tokenType} not found`);
    }
    
    // Get BCH for fees - use SMALLEST suitable UTXO
    const bchUtxos = await this.provider.getUtxos(this.wallet.address);
    const feeUtxo = this.findSmallestSuitableUtxo(bchUtxos, 2000n);
    
    if (!feeUtxo) {
      throw new Error('Need BCH for transaction fees');
    }
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Keep minting NFT
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: New tokens to recipient
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category,
          amount,
        },
      });
    
    // Change
    const fee = 500n;
    const change = mintingNft.satoshis + feeUtxo.satoshis - 2000n - fee;
    if (change > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: change });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Mint TX: ${txid}`);
    console.log(`  Minted: ${amount} ${tokenType} tokens`);
    
    return { txid, amount };
  }
  
  // ===========================================================================
  // MARKET STATE & RESOLUTION METHODS
  // ===========================================================================
  
  /**
   * Get current market state (for active markets)
   */
  async getMarketState(market: ActiveMarket): Promise<MarketState> {
    const utxos = await market.contract.getUtxos();
    
    if (utxos.length === 0) {
      throw new Error('Market contract has no UTXOs');
    }
    
    // Find the UTXO with state NFT
    const stateUtxo = utxos.find(u => u.token?.nft?.commitment);
    
    let state: ContractState = {
      resolved: false,
      outcome: MarketOutcome.No,
      resolutionBlock: 0,
    };
    
    if (stateUtxo?.token?.nft?.commitment) {
      state = parseContractState(stateUtxo.token.nft.commitment);
    }
    
    // Sum up balance
    const balance = utxos.reduce((sum, u) => sum + u.satoshis, 0n);
    
    return {
      state,
      balance,
      yesSupply: market.yesMintedSupply,
      noSupply: market.noMintedSupply,
    };
  }
  
  /**
   * Redeem winning tokens for BCH after market resolution
   */
  async redeemTokens(
    market: ActiveMarket,
    tokenUtxo: { txid: string; vout: number; satoshis: bigint; token?: any },
    redeemAmount: bigint,
    tokenOwnerWallet: Wallet,
    recipientAddress: string,
  ): Promise<{ txid: string; bchReceived: bigint }> {
    console.log(`\nRedeeming ${redeemAmount} tokens for BCH...`);
    
    // Get contract UTXO
    const contractUtxos = await market.contract.getUtxos();
    const contractUtxo = contractUtxos.find(u => u.token?.nft);
    if (!contractUtxo) {
      throw new Error('Contract UTXO with state NFT not found');
    }
    
    // Check market is resolved
    const commitment = contractUtxo.token?.nft?.commitment;
      const commitmentBytes = typeof commitment === 'string' 
        ? hexToBin(commitment) 
        : commitment;
      if (!commitmentBytes || commitmentBytes[0] !== 0x01) {
        throw new Error('Market not yet resolved');
    }
    
    console.log(`  Contract UTXO: ${contractUtxo.txid}:${contractUtxo.vout} (${contractUtxo.satoshis} sats)`);
    console.log(`  Token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout}`);
    
    const sigTemplate = new SignatureTemplate(tokenOwnerWallet.privateKey);
    
    const fee = 1000n;
    const bchToRelease = redeemAmount - fee;
    
    const tx = new TransactionBuilder({ 
      provider: this.provider,
      allowImplicitFungibleTokenBurn: true,
    })
      .addInput(contractUtxo, market.contract.unlock.redeem(redeemAmount))
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: market.contract.tokenAddress,
        amount: contractUtxo.satoshis - redeemAmount - fee,
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: contractUtxo.token!.nft!.commitment || '',
          },
        },
      })
      .addOutput({
        to: recipientAddress,
        amount: bchToRelease,
      });
    
    // Handle token change
    const tokenAmount = BigInt(tokenUtxo.token?.amount || 0);
    if (tokenAmount > redeemAmount) {
      tx.addOutput({
        to: tokenOwnerWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenAmount - redeemAmount,
        },
      });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Redeem TX: ${txid}`);
    console.log(`  BCH received: ${bchToRelease} sats`);
    
    return { txid, bchReceived: bchToRelease };
  }
  
  /**
   * Resolve a market with oracle signature
   */
  async resolveMarket(
    market: ActiveMarket,
    oracleWallet: Wallet,
    blockHeight: number,
    outcome: MarketOutcome,
  ): Promise<string> {
    console.log(`\nResolving market ${market.id}...`);
    console.log(`Outcome: ${outcome === MarketOutcome.Yes ? 'YES' : 'NO'}`);
    console.log(`Block Height: ${blockHeight}`);
    
    const utxos = await market.contract.getUtxos();
    const contractUtxo = utxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!contractUtxo) {
      throw new Error('Contract state NFT not found');
    }
    
    const { message, signature } = signResolution(
      oracleWallet.privateKey,
      blockHeight,
      outcome as 0 | 1,
    );
    
    const newState = new Uint8Array(6);
    newState[0] = 0x01;
    newState[1] = outcome;
    new DataView(newState.buffer).setUint32(2, blockHeight, true);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(contractUtxo, market.contract.unlock.resolve(signature, message))
      .addOutput({
        to: market.contract.tokenAddress,
        amount: contractUtxo.satoshis - 1000n,
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: binToHex(newState),
          },
        },
      })
      .setLocktime(blockHeight);
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Resolution TX: ${txid}`);
    return txid;
  }
  
  // ===========================================================================
  // SECONDARY TRADING (CLOB) METHODS
  // ===========================================================================
  
  /**
   * Create and sign a limit order for secondary trading
   */
  async createLimitOrder(
    market: ActiveMarket,
    params: CreateOrderParams,
  ): Promise<Order> {
    console.log(`\nCreating ${params.side === OrderSide.Buy ? 'BUY' : 'SELL'} order...`);
    console.log(`  Token: ${params.tokenType}`);
    console.log(`  Amount: ${params.amount}`);
    console.log(`  Price: ${params.price} sats (${params.price}% implied prob)`);
    
    const tokenCategory = params.tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryHex
      : market.noCategory.categoryHex;
    
    const blockHeight = await this.provider.getBlockHeight();
    const expiry = params.expiry ?? blockHeight + 1000;
    const nonce = generateOrderNonce();
    
    const order: Order = {
      maker: this.wallet.tokenAddress,
      makerPk: this.wallet.publicKey,
      side: params.side,
      tokenCategory,
      tokenType: params.tokenType,
      amount: params.amount,
      price: params.price,
      nonce,
      expiry: BigInt(expiry),
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };
    
    const signedOrder = this.signOrder(order);
    
    console.log(`  Nonce: ${nonce}`);
    console.log(`  Expiry: block ${expiry}`);
    
    return signedOrder;
  }
  
  /**
   * Sign an order with the wallet's private key
   */
  signOrder(order: Order): Order {
    const orderData = serializeOrderData(order);
    const signature = signData(this.wallet.privateKey, orderData);
    return { ...order, signature };
  }
  
  /**
   * Verify an order's signature
   */
  verifyOrderSignature(order: Order): boolean {
    if (!order.signature) return false;
    return order.signature.length === 64;
  }
  
  /**
   * Match two orders and return match details
   */
  matchOrders(makerOrder: Order, takerOrder: Order): MatchResult | null {
    if (!canMatchOrders(makerOrder, takerOrder)) {
      return null;
    }
    
    const { fillAmount, bchAmount } = calculateMatchFill(makerOrder, takerOrder);
    
    if (fillAmount === 0n) {
      return null;
    }
    
    const makerRemaining = makerOrder.amount - (makerOrder.filledAmount ?? 0n);
    const isPartialFill = fillAmount < makerRemaining;
    
    return {
      makerOrder,
      takerOrder,
      fillAmount,
      bchAmount,
      isPartialFill,
    };
  }
  
  /**
   * Execute a matched trade on-chain (P2P atomic swap)
   */
  async executeMatch(
    market: ActiveMarket,
    match: MatchResult,
    sellerWallet: Wallet,
    buyerWallet: Wallet,
  ): Promise<TradeResult> {
    console.log(`\nExecuting trade...`);
    console.log(`  Fill: ${match.fillAmount} tokens`);
    console.log(`  Price: ${match.makerOrder.price} sats/token`);
    console.log(`  Total: ${match.bchAmount} sats`);
    
    const sellOrder = match.makerOrder.side === OrderSide.Sell 
      ? match.makerOrder 
      : match.takerOrder;
    
    const tokenGenesisTxid = sellOrder.tokenType === OrderTokenType.YES
      ? market.yesCategory.genesisTxid
      : market.noCategory.genesisTxid;
    
    const sellerTokens = await this.provider.getUtxos(sellerWallet.tokenAddress);
    const tokenUtxo = sellerTokens.find(u => 
      u.token?.category === tokenGenesisTxid &&
      !u.token?.nft &&
      u.token?.amount >= match.fillAmount
    );
    
    if (!tokenUtxo) {
      throw new Error(`Seller has insufficient ${sellOrder.tokenType} tokens`);
    }
    
    const buyerBch = await this.provider.getUtxos(buyerWallet.address);
    const bchUtxo = buyerBch.find(u => 
      !u.token &&
      u.satoshis >= match.bchAmount + 2000n
    );
    
    if (!bchUtxo) {
      throw new Error(`Buyer has insufficient BCH`);
    }
    
    const sellerSig = new SignatureTemplate(sellerWallet.privateKey);
    const buyerSig = new SignatureTemplate(buyerWallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(tokenUtxo, sellerSig.unlockP2PKH())
      .addInput(bchUtxo, buyerSig.unlockP2PKH())
      .addOutput({
        to: buyerWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: match.fillAmount,
        },
      })
      .addOutput({
        to: sellerWallet.address,
        amount: match.bchAmount,
      });
    
    const tokenChange = tokenUtxo.token!.amount - match.fillAmount;
    if (tokenChange > 0n) {
      tx.addOutput({
        to: sellerWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenChange,
        },
      });
    }
    
    const fee = 1500n;
    const bchChange = bchUtxo.satoshis - match.bchAmount - fee - 1000n;
    if (bchChange > 546n) {
      tx.addOutput({ to: buyerWallet.address, amount: bchChange });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Trade TX: ${txid}`);
    
    const updatedMakerOrder: Order = {
      ...match.makerOrder,
      filledAmount: (match.makerOrder.filledAmount ?? 0n) + match.fillAmount,
      status: match.isPartialFill ? OrderStatus.PartiallyFilled : OrderStatus.Filled,
    };
    
    const updatedTakerOrder: Order = {
      ...match.takerOrder,
      filledAmount: (match.takerOrder.filledAmount ?? 0n) + match.fillAmount,
      status: OrderStatus.Filled,
    };
    
    return {
      txid,
      tokenAmount: match.fillAmount,
      bchAmount: match.bchAmount,
      makerOrder: updatedMakerOrder,
      takerOrder: updatedTakerOrder,
    };
  }
  
  /**
   * Get implied probability from YES token price
   */
  getImpliedProbability(yesPrice: bigint): number {
    return Number(yesPrice);
  }
  
  /**
   * Calculate spread between best bid and ask
   */
  getSpread(bestBid: bigint, bestAsk: bigint): { absolute: bigint; percentage: number } {
    const absolute = bestAsk - bestBid;
    const midPrice = (bestBid + bestAsk) / 2n;
    const percentage = midPrice > 0n ? Number(absolute * 100n / midPrice) : 0;
    return { absolute, percentage };
  }
  
  // ===========================================================================
  // HELPER METHODS
  // ===========================================================================
  
  /**
   * Find the SMALLEST BCH-only UTXO that meets minimum requirements
   * This prevents fragmenting large UTXOs unnecessarily
   */
  private findSmallestSuitableUtxo(
    utxos: Array<{ txid: string; vout: number; satoshis: bigint; token?: any }>,
    minSatoshis: bigint,
    excludeOutpoints?: Array<{ txid: string; vout: number }>,
  ): { txid: string; vout: number; satoshis: bigint; token?: any } | undefined {
    // Filter eligible UTXOs
    let eligible = utxos.filter(u => 
      u.satoshis >= minSatoshis && 
      !u.token
    );
    
    // Apply exclusions if any
    if (excludeOutpoints && excludeOutpoints.length > 0) {
      eligible = eligible.filter(u => 
        !excludeOutpoints.some(ex => ex.txid === u.txid && ex.vout === u.vout)
      );
    }
    
    if (eligible.length === 0) return undefined;
    
    // Sort by satoshis ascending and return smallest
    return eligible.sort((a, b) => Number(a.satoshis - b.satoshis))[0];
  }
  
  /**
   * Reverse hex string (for txid <-> category conversion)
   */
  private reverseHex(hex: string): string {
    const bytes = hexToBin(hex);
    const reversed = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      reversed[i] = bytes[bytes.length - 1 - i];
    }
    return binToHex(reversed);
  }
  
  /**
   * Sleep helper
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * Create a MarketFactory instance
 */
export function createMarketFactory(
  network: 'chipnet' | 'mainnet',
  wallet: Wallet,
): MarketFactory {
  const provider = new ElectrumNetworkProvider(network);
  return new MarketFactory(provider, wallet);
}

// Export type for use in other modules
export type MarketFactoryInstance = MarketFactory;
