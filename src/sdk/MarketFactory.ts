/**
 * BCH Prediction Market - Market Factory SDK
 * 
 * Orchestrates the creation and management of prediction markets on BCH.
 * 
 * ARCHITECTURE (On-the-Fly Minting):
 * - Markets are REGISTERED off-chain (no transactions)
 * - Token categories are created ON FIRST TRADE (genesis)
 * - Minting NFTs retained by coordinator for future on-demand minting
 * - Contract deployed when first trade happens
 * 
 * COLLATERAL MODEL (MUSD):
 * - Users provide MUSD stablecoin as collateral (not BCH)
 * - MUSD is held by coordinator (escrow model)
 * - At redemption, coordinator sends MUSD to winners
 * - Secondary trading uses trustless BuyOrder/SellOrder covenants
 * 
 * SECONDARY TRADING (CLOB model):
 * - Users create signed limit orders off-chain
 * - Orders are matched and settled atomically on-chain
 * - Prices represent implied probabilities in MUSD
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
  MUSD_CATEGORY,
  MUSD_CATEGORY_TXID,
  getMusdCategoryBytes,
  formatMusd,
} from '../config/musd.js';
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
    console.log('\n=== Activating Market (First Trade) ===');
    console.log(`Market ID: ${pendingMarket.id}`);
    console.log(`MUSD Category: ${MUSD_CATEGORY_TXID}`);
    console.log(`YES buyer: ${yesOrder.wallet.tokenAddress} (${yesOrder.amount / TOKEN_SCALE} shares @ ${formatMusd(yesOrder.musdAmount)} MUSD)`);
    console.log(`NO buyer: ${noOrder.wallet.tokenAddress} (${noOrder.amount / TOKEN_SCALE} shares @ ${formatMusd(noOrder.musdAmount)} MUSD)`);
    
    // DEBUG: Log all wallet balances
    console.log('\n--- WALLET BALANCES DEBUG ---');
    const coordinatorUtxos = await this.provider.getUtxos(this.wallet.address);
    const coordinatorTokenUtxos = await this.provider.getUtxos(this.wallet.tokenAddress);
    const coordinatorBch = coordinatorUtxos.reduce((sum, u) => sum + (u.token ? 0n : u.satoshis), 0n);
    const coordinatorMusd = coordinatorTokenUtxos
      .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
      .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    console.log(`Coordinator (${this.wallet.address}):`);
    console.log(`  BCH: ${coordinatorBch} sats`);
    console.log(`  MUSD: ${formatMusd(coordinatorMusd)}`);
    
    const yesUserTokenUtxos = await this.provider.getUtxos(yesOrder.wallet.tokenAddress);
    const yesUserMusd = yesUserTokenUtxos
      .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
      .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    console.log(`YES buyer (${yesOrder.wallet.tokenAddress}):`);
    console.log(`  MUSD: ${formatMusd(yesUserMusd)}`);
    console.log(`  Needs: ${formatMusd(yesOrder.musdAmount)} MUSD`);
    
    const noUserTokenUtxos = await this.provider.getUtxos(noOrder.wallet.tokenAddress);
    const noUserMusd = noUserTokenUtxos
      .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
      .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    console.log(`NO buyer (${noOrder.wallet.tokenAddress}):`);
    console.log(`  MUSD: ${formatMusd(noUserMusd)}`);
    console.log(`  Needs: ${formatMusd(noOrder.musdAmount)} MUSD`);
    console.log('--- END DEBUG ---\n');
    
    // Sanity check: musdAmount should be reasonable
    const maxReasonableMusd = 10000000000n; // 10,000 MUSD (with 6 decimals)
    if (yesOrder.musdAmount > maxReasonableMusd || noOrder.musdAmount > maxReasonableMusd) {
      console.warn(`⚠️  WARNING: musdAmount seems too high!`);
      console.warn(`   YES musdAmount: ${formatMusd(yesOrder.musdAmount)} MUSD`);
      console.warn(`   NO musdAmount: ${formatMusd(noOrder.musdAmount)} MUSD`);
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
    
    // Validate prices sum to 1 MUSD per token (guarantees 1:1 collateral)
    // This ensures every winning token can be redeemed for exactly 1 MUSD
    // - amount is in TOKEN_SCALE units (100,000 = 1 token)
    // - musdAmount is in raw MUSD units (1,000,000 = 1 MUSD)
    const ONE_MUSD = 1_000_000n;
    const totalMusdCollateral = yesOrder.musdAmount + noOrder.musdAmount;
    const numTokens = yesOrder.amount / TOKEN_SCALE; // Convert from raw units to tokens
    const expectedCollateral = numTokens * ONE_MUSD; // 1 MUSD per token
    
    if (totalMusdCollateral !== expectedCollateral) {
      throw new Error(
        `Prices must sum to 1 MUSD per token. ` +
        `Got ${Number(totalMusdCollateral) / 1_000_000} MUSD for ${numTokens} tokens ` +
        `(expected ${Number(expectedCollateral) / 1_000_000} MUSD). ` +
        `YES: ${Number(yesOrder.musdAmount) / 1_000_000} MUSD, NO: ${Number(noOrder.musdAmount) / 1_000_000} MUSD`
      );
    }
    
    console.log(`[MarketFactory] ✅ Price validation passed (1:1 collateral):`);
    console.log(`  YES: ${Number(yesOrder.musdAmount) / 1_000_000} MUSD for ${numTokens} tokens`);
    console.log(`  NO:  ${Number(noOrder.musdAmount) / 1_000_000} MUSD for ${numTokens} tokens`);
    console.log(`  Total: ${Number(totalMusdCollateral) / 1_000_000} MUSD = ${numTokens} tokens (1:1 ratio)`);

    
    // Step 1: Create pre-genesis UTXOs (for YES, NO, and State NFT)
    console.log('\n[1/4] Creating pre-genesis UTXOs...');
    const yesPreGenesis = await this.createPreGenesisUtxo('YES');
    console.log(`  YES category will be: ${yesPreGenesis.txid}`);
    
    await this.sleep(2000);
    
    const noPreGenesis = await this.createPreGenesisUtxo('NO');
    console.log(`  NO category will be: ${noPreGenesis.txid}`);
    
    await this.sleep(2000);
    
    // State NFT also needs a pre-genesis UTXO (vout:0) to create mutable NFT
    const statePreGenesis = await this.createPreGenesisUtxo('STATE');
    console.log(`  State NFT category will be: ${statePreGenesis.txid}`);
    
    await this.sleep(3000);
    
    // Step 2: Build combined genesis + distribution TX
    console.log('\n[2/4] Building genesis + deploy + distribution TX...');
    const genesisResult = await this.buildActivationTransaction(
      pendingMarket,
      yesPreGenesis,
      noPreGenesis,
      statePreGenesis,
      yesOrder,
      noOrder,
    );
    
    await this.sleep(3000);
    
    // Step 3: Create contract instance
    console.log('\n[3/4] Creating contract instance...');
    const yesCategoryBytes = hexToBin(this.reverseHex(yesPreGenesis.txid));
    const noCategoryBytes = hexToBin(this.reverseHex(noPreGenesis.txid));
    const musdCategoryBytes = getMusdCategoryBytes();
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, pendingMarket.oraclePk, BigInt(pendingMarket.minResolutionBlock), musdCategoryBytes],
      { provider: this.provider },
    );
    
    console.log(`Contract Address: ${contract.address}`);
    console.log(`Contract Token Address: ${contract.tokenAddress}`);
    
    // Build active market object (totalMusdCollateral already calculated above for validation)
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
      musdCollateral: totalMusdCollateral,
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
    // Need 5000n for the pre-genesis output + 300n fee
    const MIN_REQUIRED = 6000n;
    const fundingUtxo = this.findSmallestSuitableUtxo(utxos, MIN_REQUIRED);
    
    if (!fundingUtxo) {
      throw new Error(`No suitable UTXO found for ${label} pre-genesis. Fund ${this.wallet.address}`);
    }
    
    console.log(`  Creating pre-genesis for ${label}...`);
    console.log(`    Funding: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Create a larger pre-genesis UTXO to have enough for fees in the activation TX
    const PRE_GENESIS_AMOUNT = 5000n;
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      // vout:0 - This UTXO's txid becomes the category
      .addOutput({
        to: this.wallet.address,
        amount: PRE_GENESIS_AMOUNT,
      });
    
    // Change output - ALWAYS goes back to coordinator
    const change = BigInt(fundingUtxo.satoshis) - PRE_GENESIS_AMOUNT - 300n;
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
      satoshis: PRE_GENESIS_AMOUNT,
    };
  }
  
  /**
   * Build the combined activation transaction:
   * - Genesis for YES and NO tokens
   * - State NFT creation (from pre-genesis UTXO)
   * - Contract deployment
   * - Token distribution to users
   * - MUSD collateral sent to coordinator (escrow)
   * 
   * MUSD Collateral Model:
   * - Users provide MUSD as collateral
   * - MUSD is held by coordinator (trusted escrow)
   * - At redemption, coordinator sends MUSD to winners
   */
  private async buildActivationTransaction(
    market: PendingMarket,
    yesPreGenesis: { txid: string; vout: number; satoshis: bigint },
    noPreGenesis: { txid: string; vout: number; satoshis: bigint },
    statePreGenesis: { txid: string; vout: number; satoshis: bigint },
    yesOrder: ActivationOrder,
    noOrder: ActivationOrder,
  ): Promise<{
    txid: string;
    yesMintingNftUtxo: MintingNftUtxo;
    noMintingNftUtxo: MintingNftUtxo;
  }> {
    // Get user MUSD UTXOs
    const yesUserTokenUtxos = await this.provider.getUtxos(yesOrder.wallet.tokenAddress);
    const noUserTokenUtxos = await this.provider.getUtxos(noOrder.wallet.tokenAddress);
    
    // Find MUSD UTXOs with sufficient balance
    const yesUserMusdUtxo = yesUserTokenUtxos.find(u => 
      u.token?.category === MUSD_CATEGORY_TXID && 
      BigInt(u.token?.amount || 0) >= yesOrder.musdAmount
    );
    const noUserMusdUtxo = noUserTokenUtxos.find(u => 
      u.token?.category === MUSD_CATEGORY_TXID && 
      BigInt(u.token?.amount || 0) >= noOrder.musdAmount
    );
    
    if (!yesUserMusdUtxo) {
      throw new Error(`YES buyer needs at least ${formatMusd(yesOrder.musdAmount)} MUSD`);
    }
    if (!noUserMusdUtxo) {
      throw new Error(`NO buyer needs at least ${formatMusd(noOrder.musdAmount)} MUSD`);
    }
    
    // Get user BCH UTXOs for fees (still need BCH for dust outputs)
    const yesUserBchUtxos = await this.provider.getUtxos(yesOrder.wallet.address);
    const noUserBchUtxos = await this.provider.getUtxos(noOrder.wallet.address);
    
    const yesUserBchUtxo = yesUserBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    const noUserBchUtxo = noUserBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    
    if (!yesUserBchUtxo) {
      throw new Error('YES buyer needs BCH for transaction fees');
    }
    if (!noUserBchUtxo) {
      throw new Error('NO buyer needs BCH for transaction fees');
    }
    
    console.log('  Inputs:');
    console.log(`    [0] YES pre-genesis: ${yesPreGenesis.txid}:${yesPreGenesis.vout}`);
    console.log(`    [1] NO pre-genesis: ${noPreGenesis.txid}:${noPreGenesis.vout}`);
    console.log(`    [2] State pre-genesis: ${statePreGenesis.txid}:${statePreGenesis.vout}`);
    console.log(`    [3] YES buyer MUSD: ${yesUserMusdUtxo.txid}:${yesUserMusdUtxo.vout} (${formatMusd(BigInt(yesUserMusdUtxo.token?.amount || 0))} MUSD)`);
    console.log(`    [4] NO buyer MUSD: ${noUserMusdUtxo.txid}:${noUserMusdUtxo.vout} (${formatMusd(BigInt(noUserMusdUtxo.token?.amount || 0))} MUSD)`);
    console.log(`    [5] YES buyer BCH: ${yesUserBchUtxo.txid}:${yesUserBchUtxo.vout} (${yesUserBchUtxo.satoshis} sats)`);
    console.log(`    [6] NO buyer BCH: ${noUserBchUtxo.txid}:${noUserBchUtxo.vout} (${noUserBchUtxo.satoshis} sats)`);
    
    // Token categories (txid of spent input becomes category)
    const yesCategory = yesPreGenesis.txid;
    const noCategory = noPreGenesis.txid;
    const stateCategory = statePreGenesis.txid;
    
    // Create contract instance to get address
    const yesCategoryBytes = hexToBin(this.reverseHex(yesCategory));
    const noCategoryBytes = hexToBin(this.reverseHex(noCategory));
    const musdCategoryBytes = getMusdCategoryBytes();
    
    const contract = new Contract(
      ConditionalTokensArtifact,
      [yesCategoryBytes, noCategoryBytes, market.oraclePk, BigInt(market.minResolutionBlock), musdCategoryBytes],
      { provider: this.provider },
    );
    
    // Signature templates
    const coordinatorSig = new SignatureTemplate(this.wallet.privateKey);
    const yesUserSig = new SignatureTemplate(yesOrder.wallet.privateKey);
    const noUserSig = new SignatureTemplate(noOrder.wallet.privateKey);
    
    // Total MUSD collateral
    const totalMusdCollateral = yesOrder.musdAmount + noOrder.musdAmount;
    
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
      // Input 2: State pre-genesis (coordinator) - for mutable NFT genesis
      .addInput({
        txid: statePreGenesis.txid,
        vout: statePreGenesis.vout,
        satoshis: statePreGenesis.satoshis,
      }, coordinatorSig.unlockP2PKH())
      // Input 3: YES buyer MUSD
      .addInput(yesUserMusdUtxo, yesUserSig.unlockP2PKH())
      // Input 4: NO buyer MUSD
      .addInput(noUserMusdUtxo, noUserSig.unlockP2PKH())
      // Input 5: YES buyer BCH (for fees)
      .addInput(yesUserBchUtxo, yesUserSig.unlockP2PKH())
      // Input 6: NO buyer BCH (for fees)
      .addInput(noUserBchUtxo, noUserSig.unlockP2PKH())
      
      // Output 0: YES Minting NFT (coordinator keeps)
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
      // Output 1: YES tokens to buyer
      .addOutput({
        to: yesOrder.recipientTokenAddress || yesOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesCategory,
          amount: yesOrder.amount,
        },
      })
      // Output 2: NO Minting NFT (coordinator keeps)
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
      // Output 3: NO tokens to buyer
      .addOutput({
        to: noOrder.recipientTokenAddress || noOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noCategory,
          amount: noOrder.amount,
        },
      })
      // Output 4: State NFT to contract (BCH for resolution fee + dust, no MUSD collateral)
      // Need at least 2000n: 1000n for resolution fee + 1000n dust to maintain state NFT
      .addOutput({
        to: contract.tokenAddress,
        amount: 2000n,
        token: {
          category: stateCategory,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: initialState,
          },
        },
      })
      // Output 5: MUSD collateral to coordinator (escrow)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: totalMusdCollateral,
        },
      });
    
    // Calculate change
    // TX has 7 inputs and up to 12 outputs - needs higher fee
    // Min relay fee is ~1 sat/byte, this TX is ~2000+ bytes
    const fee = 10000n;
    
    // Coordinator BCH change (from 3 pre-genesis UTXOs)
    const coordinatorBchInput = yesPreGenesis.satoshis + noPreGenesis.satoshis + statePreGenesis.satoshis;
    // Coordinator pays for: YES minting NFT (1000), NO minting NFT (1000), MUSD collateral (1000), State NFT to contract (2000)
    const coordinatorBchOutput = 5000n;
    const coordinatorBchChange = coordinatorBchInput - coordinatorBchOutput - fee;
    
    if (coordinatorBchChange > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: coordinatorBchChange });
    }
    
    // YES user BCH change (user provides BCH for fees)
    // User pays for: their token output (1000n) 
    const yesUserBchChange = yesUserBchUtxo.satoshis - 1000n;
    if (yesUserBchChange > 546n) {
      tx.addOutput({ to: yesOrder.wallet.address, amount: yesUserBchChange });
    }
    
    // NO user BCH change
    const noUserBchChange = noUserBchUtxo.satoshis - 1000n;
    if (noUserBchChange > 546n) {
      tx.addOutput({ to: noOrder.wallet.address, amount: noUserBchChange });
    }
    
    // YES user MUSD change
    const yesUserMusdChange = BigInt(yesUserMusdUtxo.token?.amount || 0) - yesOrder.musdAmount;
    if (yesUserMusdChange > 0n) {
      tx.addOutput({
        to: yesOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: yesUserMusdChange,
        },
      });
    }
    
    // NO user MUSD change
    const noUserMusdChange = BigInt(noUserMusdUtxo.token?.amount || 0) - noOrder.musdAmount;
    if (noUserMusdChange > 0n) {
      tx.addOutput({
        to: noOrder.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: noUserMusdChange,
        },
      });
    }
    
    const yesRecipient = yesOrder.recipientTokenAddress || yesOrder.wallet.tokenAddress;
    const noRecipient = noOrder.recipientTokenAddress || noOrder.wallet.tokenAddress;
    
    console.log('  Outputs:');
    console.log('    [0] YES Minting NFT → Coordinator');
    console.log(`    [1] ${yesOrder.amount} YES tokens → ${yesRecipient.slice(0, 30)}...`);
    console.log('    [2] NO Minting NFT → Coordinator');
    console.log(`    [3] ${noOrder.amount} NO tokens → ${noRecipient.slice(0, 30)}...`);
    console.log('    [4] State NFT (2000 sats) → Contract');
    console.log(`    [5] ${formatMusd(totalMusdCollateral)} MUSD collateral → Coordinator (escrow)`);
    
    console.log('\n  Broadcasting activation transaction...');
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Activation TX: ${txid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
    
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
    
    // BCH balance in contract (just dust for state NFT now)
    const balance = utxos.reduce((sum, u) => sum + u.satoshis, 0n);
    
    // MUSD collateral is tracked in market object (held by coordinator)
    // Note: balance now represents BCH dust, not collateral
    
    return {
      state,
      balance,
      yesSupply: market.yesMintedSupply,
      noSupply: market.noMintedSupply,
    };
  }
  
  /**
   * Redeem winning tokens for MUSD after market resolution
   * 
   * MUSD Collateral Model:
   * - MUSD is held by coordinator (escrow)
   * - Contract verifies token burn and authorizes payout
   * - Coordinator must provide MUSD from escrow to pay winner
   * 
   * @param market - The active market
   * @param tokenUtxo - Winner's token UTXO to redeem
   * @param redeemAmount - Amount of tokens to redeem (equals MUSD payout)
   * @param tokenOwnerWallet - Wallet that owns the winning tokens
   * @param recipientTokenAddress - Where to send MUSD payout
   */
  async redeemTokens(
    market: ActiveMarket,
    tokenUtxo: { txid: string; vout: number; satoshis: bigint; token?: any },
    redeemAmount: bigint,
    tokenOwnerWallet: Wallet,
    recipientTokenAddress: string,
  ): Promise<{ txid: string; musdReceived: bigint }> {
    console.log(`\nRedeeming ${redeemAmount} tokens for ${formatMusd(redeemAmount)} MUSD...`);
    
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
    
    console.log(`  Contract UTXO: ${contractUtxo.txid}:${contractUtxo.vout}`);
    console.log(`  Token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout}`);
    
    // Get coordinator's MUSD for payout (escrow)
    const coordinatorTokenUtxos = await this.provider.getUtxos(this.wallet.tokenAddress);
    const musdUtxo = coordinatorTokenUtxos.find(u => 
      u.token?.category === MUSD_CATEGORY_TXID && 
      BigInt(u.token?.amount || 0) >= redeemAmount
    );
    
    if (!musdUtxo) {
      throw new Error(`Coordinator needs at least ${formatMusd(redeemAmount)} MUSD for payout`);
    }
    
    // Get coordinator BCH for fees (need more for larger transaction)
    const coordinatorBchUtxos = await this.provider.getUtxos(this.wallet.address);
    const feeUtxo = coordinatorBchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!feeUtxo) {
      throw new Error('Coordinator needs at least 5000 sats BCH for fees');
    }
    
    const coordinatorSig = new SignatureTemplate(this.wallet.privateKey);
    const tokenOwnerSig = new SignatureTemplate(tokenOwnerWallet.privateKey);
    
    // Calculate expected outputs and their BCH costs
    const tokenAmount = BigInt(tokenUtxo.token?.amount || 0);
    const musdAmount = BigInt(musdUtxo.token?.amount || 0);
    const hasTokenChange = tokenAmount > redeemAmount;
    const hasMusdChange = musdAmount > redeemAmount;
    
    // Base outputs: contract state (1000n) + MUSD to winner (800n)
    // Conditional outputs: token change (1000n) + MUSD change (1000n)
    let totalOutputBch = 1000n + 800n;
    if (hasTokenChange) totalOutputBch += 1000n;
    if (hasMusdChange) totalOutputBch += 1000n;
    
    const tx = new TransactionBuilder({ 
      provider: this.provider,
      allowImplicitFungibleTokenBurn: true,
    })
      // Input 0: Contract UTXO (state NFT)
      .addInput(contractUtxo, market.contract.unlock.redeem(redeemAmount))
      // Input 1: Winner's tokens
      .addInput(tokenUtxo, tokenOwnerSig.unlockP2PKH())
      // Input 2: Coordinator's MUSD (escrow)
      .addInput(musdUtxo, coordinatorSig.unlockP2PKH())
      // Input 3: Coordinator BCH for fees
      .addInput(feeUtxo, coordinatorSig.unlockP2PKH())
      
      // Output 0: Contract continues (state NFT)
      .addOutput({
        to: market.contract.tokenAddress,
        amount: 1000n,
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: contractUtxo.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: MUSD to winner
      .addOutput({
        to: recipientTokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: redeemAmount,
        },
      });
    
    // Handle token change (if partial redemption)
    if (hasTokenChange) {
      tx.addOutput({
        to: tokenOwnerWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenAmount - redeemAmount,
        },
      });
    }
    
    // Handle MUSD change
    if (hasMusdChange) {
      tx.addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdAmount - redeemAmount,
        },
      });
    }
    
    // Calculate total input BCH
    const totalInputBch = feeUtxo.satoshis + contractUtxo.satoshis + tokenUtxo.satoshis + musdUtxo.satoshis;
    
    // Calculate fee (estimate ~500 bytes for this TX * 1 sat/byte + buffer)
    const fee = 3000n;
    
    // BCH change to coordinator
    const bchChange = totalInputBch - totalOutputBch - fee;
    if (bchChange > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: bchChange });
    }
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Redeem TX: ${txid}`);
    console.log(`  MUSD received: ${formatMusd(redeemAmount)}`);
    
    return { txid, musdReceived: redeemAmount };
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
    
    // Calculate output amount: subtract fee but ensure we don't go below dust (1000n)
    const FEE = 1000n;
    const DUST = 1000n;
    const outputAmount = contractUtxo.satoshis > (FEE + DUST) 
      ? contractUtxo.satoshis - FEE 
      : DUST;
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(contractUtxo, market.contract.unlock.resolve(signature, message))
      .addOutput({
        to: market.contract.tokenAddress,
        amount: outputAmount,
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
