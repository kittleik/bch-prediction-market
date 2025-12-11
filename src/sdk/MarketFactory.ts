/**
 * BCH Prediction Market - Market Factory SDK
 * 
 * Orchestrates the creation and management of prediction markets on BCH.
 * Handles token category genesis, contract deployment, and market lifecycle.
 * 
 * ARCHITECTURE (Pre-mint model):
 * - Token supply is created at GENESIS TIME (not minted on demand)
 * - Contract holds the token supply + BCH from deposits
 * - Users deposit BCH → receive tokens from supply ("buy")
 * - After resolution, winning tokens can be redeemed for BCH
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
  Market,
  CreateMarketParams,
  CreateMarketResult,
  MarketState,
  ContractState,
  MarketOutcome,
  parseContractState,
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

// Default token supply (1 billion tokens)
const DEFAULT_TOKEN_SUPPLY = 1_000_000_000n;

/**
 * Market Factory SDK
 * 
 * Creates and manages prediction markets on BCH.
 */
export class MarketFactory {
  private provider: ElectrumNetworkProvider;
  private wallet: Wallet;
  
  constructor(provider: ElectrumNetworkProvider, wallet: Wallet) {
    this.provider = provider;
    this.wallet = wallet;
  }
  
  /**
   * Create a new prediction market (PRE-MINT architecture)
   * 
   * This orchestrates:
   * 1. Creating YES token category + FULL SUPPLY at genesis
   * 2. Creating NO token category + FULL SUPPLY at genesis
   * 3. Deploying ConditionalTokens contract
   * 4. Funding contract with state NFT + YES/NO token supplies
   * 
   * The token supply is FIXED at genesis time. Users "buy" from the supply,
   * not mint new tokens (minting capability only creates NFTs, not fungibles).
   * 
   * @param params - Market creation parameters
   * @returns Created market with all necessary info
   */
  async createMarket(params: CreateMarketParams): Promise<CreateMarketResult> {
    console.log('\n=== Creating Prediction Market (Pre-mint) ===');
    console.log(`Question: ${params.question}`);
    console.log(`Min Resolution Block: ${params.minResolutionBlock}`);
    console.log(`Token Supply: ${DEFAULT_TOKEN_SUPPLY} each`);
    
    // Step 1: Create YES token category with full supply
    console.log('\n[1/5] Creating YES token category + supply...');
    const yesGenesis = await this.createTokenCategoryWithSupply('YES', DEFAULT_TOKEN_SUPPLY);
    console.log(`YES Category: ${yesGenesis.categoryHex}`);
    console.log(`YES Genesis TX: ${yesGenesis.txid}`);
    console.log(`YES Supply: ${yesGenesis.supplyUtxo.txid}:${yesGenesis.supplyUtxo.vout} (${DEFAULT_TOKEN_SUPPLY} tokens)`);
    
    await this.sleep(2000);
    
    // Step 2: Create NO token category with full supply
    console.log('\n[2/5] Creating NO token category + supply...');
    const noGenesis = await this.createTokenCategoryWithSupply('NO', DEFAULT_TOKEN_SUPPLY);
    console.log(`NO Category: ${noGenesis.categoryHex}`);
    console.log(`NO Genesis TX: ${noGenesis.txid}`);
    console.log(`NO Supply: ${noGenesis.supplyUtxo.txid}:${noGenesis.supplyUtxo.vout} (${DEFAULT_TOKEN_SUPPLY} tokens)`);
    
    await this.sleep(2000);
    
    // Step 3: Create state NFT (separate category for contract state)
    console.log('\n[3/5] Creating state NFT...');
    const stateNft = await this.createStateNft();
    console.log(`State Category: ${stateNft.categoryHex}`);
    console.log(`State NFT: ${stateNft.nftUtxo.txid}:${stateNft.nftUtxo.vout}`);
    
    await this.sleep(2000);
    
    // Step 4: Deploy ConditionalTokens contract
    console.log('\n[4/5] Deploying ConditionalTokens contract...');
    const contract = this.createContractInstance(
      yesGenesis.categoryBytes,
      noGenesis.categoryBytes,
      params.oraclePk,
      params.minResolutionBlock,
    );
    console.log(`Contract Address: ${contract.address}`);
    console.log(`Contract Token Address: ${contract.tokenAddress}`);
    console.log(`Opcount: ${contract.opcount}, Bytesize: ${contract.bytesize}`);
    
    // Step 5: Fund contract with state NFT + token supplies
    console.log('\n[5/5] Funding contract with state NFT + token supplies...');
    const initialBch = params.initialFunding ?? 10000n;
    const deployTxid = await this.fundContractWithSupply(
      contract,
      initialBch,
      stateNft,
      yesGenesis,
      noGenesis,
    );
    console.log(`Deploy TX: ${deployTxid}`);
    
    // Build market object
    const market: Market = {
      id: contract.address.slice(-16),
      question: params.question,
      oraclePk: params.oraclePk,
      minResolutionBlock: params.minResolutionBlock,
      yesCategory: {
        categoryId: yesGenesis.categoryBytes,
        categoryHex: yesGenesis.categoryHex,
        genesisTxid: yesGenesis.categoryTxid,
      },
      noCategory: {
        categoryId: noGenesis.categoryBytes,
        categoryHex: noGenesis.categoryHex,
        genesisTxid: noGenesis.categoryTxid,
      },
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: new Date(),
      genesisTxids: {
        yes: yesGenesis.txid,
        no: noGenesis.txid,
      },
      // For pre-mint model, we track the state NFT instead
      stateNftCategory: stateNft.categoryTxid,
      tokenSupply: DEFAULT_TOKEN_SUPPLY,
    };
    
    console.log('\n=== Market Created Successfully ===');
    console.log(`Market ID: ${market.id}`);
    console.log(`Contract holds: ${DEFAULT_TOKEN_SUPPLY} YES + ${DEFAULT_TOKEN_SUPPLY} NO tokens`);
    console.log(`State NFT category: ${stateNft.categoryTxid.slice(0,16)}...`);
    
    return {
      market,
      yesGenesis: {
        txid: yesGenesis.txid,
        category: market.yesCategory,
        mintingUtxo: yesGenesis.supplyUtxo as any,
      },
      noGenesis: {
        txid: noGenesis.txid,
        category: market.noCategory,
        mintingUtxo: noGenesis.supplyUtxo as any,
      },
      deployTxid,
    };
  }
  
  /**
   * Create a token category WITH FULL SUPPLY at genesis
   * 
   * For CashTokens, fungible tokens must be created at genesis time.
   * The "minting" capability only allows creating new NFTs, not fungibles.
   * 
   * Genesis outputs:
   *   vout:0 - Minting NFT (kept in wallet, optional for future NFT creation)
   *   vout:1 - Full fungible token supply
   */
  private async createTokenCategoryWithSupply(
    label: string,
    supply: bigint,
  ): Promise<{
    txid: string;
    categoryBytes: Uint8Array;
    categoryHex: string;
    categoryTxid: string;
    supplyUtxo: {
      txid: string;
      vout: number;
      satoshis: bigint;
    };
  }> {
    const utxos = await this.provider.getUtxos(this.wallet.address);
    if (utxos.length === 0) {
      throw new Error(`No UTXOs found. Fund wallet: ${this.wallet.address}`);
    }
    
    const minValue = 5000n;
    const fundingUtxo = utxos.find(u => u.satoshis >= minValue && !u.token);
    if (!fundingUtxo) {
      throw new Error(`Need BCH UTXO with at least ${minValue} sats`);
    }
    
    console.log(`  Funding UTXO: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Step 1: Pre-genesis (create vout:0 for genesis)
    console.log(`  Creating pre-genesis tx for ${label}...`);
    
    const preGenesisTx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: this.wallet.address,
        amount: 3000n, // vout:0 - genesis input
      });
    
    const preGenesisChange = BigInt(fundingUtxo.satoshis) - 3000n - 300n;
    if (preGenesisChange > 546n) {
      preGenesisTx.addOutput({
        to: this.wallet.address,
        amount: preGenesisChange,
      });
    }
    
    const preGenesisResult = await preGenesisTx.send();
    const preGenesisTxid = typeof preGenesisResult === 'string' 
      ? preGenesisResult 
      : preGenesisResult.txid;
    
    console.log(`  Pre-genesis TX: ${preGenesisTxid}`);
    console.log(`  Token category: ${preGenesisTxid}`);
    
    await this.sleep(2000);
    
    // Step 2: Genesis - create minting NFT + fungible supply
    console.log(`  Creating genesis tx for ${label} (${supply} tokens)...`);
    
    const genesisInput = {
      txid: preGenesisTxid,
      vout: 0,
      satoshis: 3000n,
    };
    
    const genesisTx = new TransactionBuilder({ provider: this.provider })
      .addInput(genesisInput, sigTemplate.unlockP2PKH())
      // Output 0: Minting NFT (optional, for future NFT creation)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: preGenesisTxid,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: FULL fungible token supply
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: preGenesisTxid,
          amount: supply,
          // No NFT - just fungible tokens
        },
      });
    
    const genesisResult = await genesisTx.send();
    const genesisTxid = typeof genesisResult === 'string' 
      ? genesisResult 
      : genesisResult.txid;
    
    console.log(`  Genesis TX: ${genesisTxid}`);
    
    // Category bytes (little-endian for contract)
    const categoryBytes = hexToBin(this.reverseHex(preGenesisTxid));
    
    return {
      txid: genesisTxid,
      categoryBytes,
      categoryHex: binToHex(categoryBytes),
      categoryTxid: preGenesisTxid,
      supplyUtxo: {
        txid: genesisTxid,
        vout: 1, // Supply is at vout:1
        satoshis: 1000n,
      },
    };
  }
  
  /**
   * Create a state NFT for contract state tracking
   * Uses a mutable NFT with commitment for state storage
   */
  private async createStateNft(): Promise<{
    txid: string;
    categoryBytes: Uint8Array;
    categoryHex: string;
    categoryTxid: string;
    nftUtxo: {
      txid: string;
      vout: number;
      satoshis: bigint;
    };
  }> {
    const utxos = await this.provider.getUtxos(this.wallet.address);
    const fundingUtxo = utxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!fundingUtxo) {
      throw new Error('Need BCH UTXO for state NFT genesis');
    }
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Pre-genesis
    console.log(`  Creating pre-genesis for state NFT...`);
    const preGenesisTx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: this.wallet.address,
        amount: 2000n,
      });
    
    const change = BigInt(fundingUtxo.satoshis) - 2000n - 300n;
    if (change > 546n) {
      preGenesisTx.addOutput({ to: this.wallet.address, amount: change });
    }
    
    const preGenesisResult = await preGenesisTx.send();
    const preGenesisTxid = typeof preGenesisResult === 'string'
      ? preGenesisResult
      : preGenesisResult.txid;
    
    console.log(`  Pre-genesis TX: ${preGenesisTxid}`);
    
    await this.sleep(2000);
    
    // Genesis - create mutable NFT with initial state
    console.log(`  Creating state NFT genesis...`);
    
    // Initial state: unresolved (6 bytes)
    const initialState = '000000000000';
    
    const genesisTx = new TransactionBuilder({ provider: this.provider })
      .addInput({
        txid: preGenesisTxid,
        vout: 0,
        satoshis: 2000n,
      }, sigTemplate.unlockP2PKH())
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: preGenesisTxid,
          amount: 0n,
          nft: {
            capability: 'mutable', // Mutable for state updates
            commitment: initialState,
          },
        },
      });
    
    const genesisResult = await genesisTx.send();
    const genesisTxid = typeof genesisResult === 'string'
      ? genesisResult
      : genesisResult.txid;
    
    console.log(`  State NFT genesis TX: ${genesisTxid}`);
    
    const categoryBytes = hexToBin(this.reverseHex(preGenesisTxid));
    
    return {
      txid: genesisTxid,
      categoryBytes,
      categoryHex: binToHex(categoryBytes),
      categoryTxid: preGenesisTxid,
      nftUtxo: {
        txid: genesisTxid,
        vout: 0,
        satoshis: 1000n,
      },
    };
  }
  
  /**
   * Create a ConditionalTokens contract instance
   */
  private createContractInstance(
    yesCategory: Uint8Array,
    noCategory: Uint8Array,
    oraclePk: Uint8Array,
    minResolutionBlock: number,
  ): Contract {
    return new Contract(
      ConditionalTokensArtifact,
      [yesCategory, noCategory, oraclePk, BigInt(minResolutionBlock)],
      { provider: this.provider },
    );
  }
  
  /**
   * Fund contract with state NFT + YES/NO token supplies
   * 
   * This sends:
   * - State NFT (mutable, for state tracking)
   * - YES fungible tokens (full supply)
   * - NO fungible tokens (full supply)
   * - Initial BCH
   */
  private async fundContractWithSupply(
    contract: Contract,
    initialBch: bigint,
    stateNft: {
      categoryTxid: string;
      nftUtxo: { txid: string; vout: number; satoshis: bigint };
    },
    yesGenesis: {
      categoryTxid: string;
      supplyUtxo: { txid: string; vout: number; satoshis: bigint };
    },
    noGenesis: {
      categoryTxid: string;
      supplyUtxo: { txid: string; vout: number; satoshis: bigint };
    },
  ): Promise<string> {
    // Get all UTXOs
    const bchUtxos = await this.provider.getUtxos(this.wallet.address);
    const tokenUtxos = await this.provider.getUtxos(this.wallet.tokenAddress);
    
    // Find BCH funding UTXO
    const fundingUtxo = bchUtxos.find(u => u.satoshis >= initialBch + 2000n && !u.token);
    if (!fundingUtxo) {
      throw new Error(`Need BCH UTXO with at least ${initialBch + 2000n} sats`);
    }
    
    // Find state NFT
    const stateUtxo = tokenUtxos.find(u =>
      u.txid === stateNft.nftUtxo.txid && u.vout === stateNft.nftUtxo.vout
    );
    if (!stateUtxo) {
      console.log('  Token UTXOs:', tokenUtxos.map(u => `${u.txid}:${u.vout}`));
      throw new Error('State NFT not found');
    }
    
    // Find YES supply UTXO
    const yesUtxo = tokenUtxos.find(u =>
      u.txid === yesGenesis.supplyUtxo.txid && u.vout === yesGenesis.supplyUtxo.vout
    );
    if (!yesUtxo) {
      throw new Error('YES supply UTXO not found');
    }
    
    // Find NO supply UTXO
    const noUtxo = tokenUtxos.find(u =>
      u.txid === noGenesis.supplyUtxo.txid && u.vout === noGenesis.supplyUtxo.vout
    );
    if (!noUtxo) {
      throw new Error('NO supply UTXO not found');
    }
    
    console.log(`  State NFT: ${stateUtxo.txid}:${stateUtxo.vout}`);
    console.log(`  YES supply: ${yesUtxo.txid}:${yesUtxo.vout} (${yesUtxo.token?.amount} tokens)`);
    console.log(`  NO supply: ${noUtxo.txid}:${noUtxo.vout} (${noUtxo.token?.amount} tokens)`);
    console.log(`  BCH funding: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Build transaction:
    // Inputs: BCH + state NFT + YES tokens + NO tokens
    // Output 0: Contract with state NFT + BCH (contract holds collateral)
    // Output 1: Coordinator keeps YES supply (can sign with P2PKH)
    // Output 2: Coordinator keeps NO supply (can sign with P2PKH)
    // Output 3: BCH change
    //
    // KEY: Token supplies stay with coordinator, NOT contract!
    // Contract only holds state NFT + BCH collateral.
    // Coordinator signs to release tokens when users buy.
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addInput(stateUtxo, sigTemplate.unlockP2PKH())
      .addInput(yesUtxo, sigTemplate.unlockP2PKH())
      .addInput(noUtxo, sigTemplate.unlockP2PKH())
      // Output 0: State NFT in contract (with BCH collateral)
      .addOutput({
        to: contract.tokenAddress,
        amount: initialBch,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: stateUtxo.token!.nft!.commitment || '000000000000',
          },
        },
      })
      // Output 1: YES tokens stay with COORDINATOR (P2PKH)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesUtxo.token!.category,
          amount: yesUtxo.token!.amount,
        },
      })
      // Output 2: NO tokens stay with COORDINATOR (P2PKH)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noUtxo.token!.category,
          amount: noUtxo.token!.amount,
        },
      });
    
    // BCH change (fee needs to be higher for 4 inputs + 4 outputs)
    const fee = 2000n; // Higher fee for complex tx
    const totalIn = fundingUtxo.satoshis + stateUtxo.satoshis + yesUtxo.satoshis + noUtxo.satoshis;
    const totalOut = initialBch + 1000n + 1000n;
    const change = totalIn - totalOut - fee;
    if (change > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: change });
    }
    
    const result = await tx.send();
    return typeof result === 'string' ? result : result.txid;
  }
  
  /**
   * Buy YES/NO tokens by depositing BCH (PRE-MINT model)
   * 
   * Releases tokens from contract's pre-minted supply in exchange for BCH.
   * This is NOT minting - the total supply is fixed at genesis.
   * 
   * @param market - The market to buy tokens from
   * @param amount - Amount of tokens to buy (also BCH to deposit, 1:1)
   * @param recipientTokenAddress - Token address to receive YES/NO tokens
   * @returns Transaction ID and amounts
   */
  async buyTokens(
    market: Market,
    amount: bigint,
    recipientTokenAddress: string,
  ): Promise<{ txid: string; yesBought: bigint; noBought: bigint }> {
    console.log(`\nBuying ${amount} YES/NO token pairs...`);
    
    // Get contract UTXOs (only has state NFT + BCH collateral)
    const contractUtxos = await market.contract.getUtxos();
    
    // Find state NFT (mutable capability)
    const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!stateUtxo) {
      throw new Error('Contract state NFT not found');
    }
    
    // Get token supplies from COORDINATOR (not contract!)
    const coordinatorTokens = await this.provider.getUtxos(this.wallet.tokenAddress);
    
    // Find YES supply UTXO (at coordinator's address)
    const yesUtxo = coordinatorTokens.find(u =>
      u.token?.category === market.yesCategory.genesisTxid &&
      !u.token?.nft // Fungible only, no NFT
    );
    if (!yesUtxo) {
      throw new Error('Coordinator YES supply not found');
    }
    
    // Find NO supply UTXO (at coordinator's address)
    const noUtxo = coordinatorTokens.find(u =>
      u.token?.category === market.noCategory.genesisTxid &&
      !u.token?.nft
    );
    if (!noUtxo) {
      throw new Error('Coordinator NO supply not found');
    }
    
    // Check sufficient supply
    if (yesUtxo.token!.amount < amount) {
      throw new Error(`Insufficient YES supply: ${yesUtxo.token!.amount} < ${amount}`);
    }
    if (noUtxo.token!.amount < amount) {
      throw new Error(`Insufficient NO supply: ${noUtxo.token!.amount} < ${amount}`);
    }
    
    console.log(`  State UTXO: ${stateUtxo.txid}:${stateUtxo.vout}`);
    console.log(`  YES supply (coordinator): ${yesUtxo.token!.amount} (buying ${amount})`);
    console.log(`  NO supply (coordinator): ${noUtxo.token!.amount} (buying ${amount})`);
    
    // Get BCH for deposit (from buyer or coordinator for demo)
    const bchUtxos = await this.provider.getUtxos(this.wallet.address);
    const depositUtxo = bchUtxos.find(u => u.satoshis >= amount + 5000n && !u.token);
    if (!depositUtxo) {
      throw new Error(`Need BCH UTXO with at least ${amount + 5000n} sats`);
    }
    
    console.log(`  Deposit UTXO: ${depositUtxo.txid}:${depositUtxo.vout} (${depositUtxo.satoshis} sats)`);
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Build buy transaction
    // Input 0: Contract state UTXO (unlocked by contract.buy())
    // Input 1: Coordinator's YES supply (P2PKH)
    // Input 2: Coordinator's NO supply (P2PKH)
    // Input 3: BCH deposit (P2PKH)
    //
    // Output 0: Contract state (BCH increased)
    // Output 1: Remaining YES supply (back to coordinator)
    // Output 2: Remaining NO supply (back to coordinator)
    // Output 3: YES tokens to buyer
    // Output 4: NO tokens to buyer
    // Output 5: BCH change
    
    const tx = new TransactionBuilder({ provider: this.provider })
      // Inputs
      .addInput(stateUtxo, market.contract.unlock.buy(amount))
      .addInput(yesUtxo, sigTemplate.unlockP2PKH())
      .addInput(noUtxo, sigTemplate.unlockP2PKH())
      .addInput(depositUtxo, sigTemplate.unlockP2PKH())
      // Output 0: State NFT with increased BCH (contract holds collateral)
      .addOutput({
        to: market.contract.tokenAddress,
        amount: stateUtxo.satoshis + amount,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: stateUtxo.token!.nft!.commitment || '000000000000',
          },
        },
      })
      // Output 1: Remaining YES supply (back to COORDINATOR)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: yesUtxo.token!.category,
          amount: yesUtxo.token!.amount - amount,
        },
      })
      // Output 2: Remaining NO supply (back to COORDINATOR)
      .addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: noUtxo.token!.category,
          amount: noUtxo.token!.amount - amount,
        },
      })
      // Output 3: YES tokens to buyer
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category: yesUtxo.token!.category,
          amount: amount,
        },
      })
      // Output 4: NO tokens to buyer
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n,
        token: {
          category: noUtxo.token!.category,
          amount: amount,
        },
      });
    
    // BCH change (higher fee for complex tx with 4 inputs + 6 outputs)
    const fee = 3000n;
    const change = depositUtxo.satoshis - amount - fee - 2000n; // 2000 for token outputs
    if (change > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: change });
    }
    
    console.log(`  Sending buy transaction...`);
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Buy TX: ${txid}`);
    console.log(`  Bought: ${amount} YES + ${amount} NO tokens`);
    
    return {
      txid,
      yesBought: amount,
      noBought: amount,
    };
  }
  
  /**
   * Get current market state
   */
  async getMarketState(market: Market): Promise<MarketState> {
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
    };
  }
  
  /**
   * Redeem winning tokens for BCH after market resolution
   * 
   * @param market - The resolved market
   * @param tokenUtxo - UTXO containing winning tokens
   * @param redeemAmount - Amount of tokens to redeem
   * @param tokenOwnerWallet - Wallet that owns the token UTXO (must sign for it)
   * @param recipientAddress - Address to receive BCH (usually token owner's address)
   * @returns Transaction ID and BCH received
   */
  async redeemTokens(
    market: Market,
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
    if (!commitment || commitment[0] !== '0' || commitment[1] !== '1') {
      // Check if first byte is 01 (resolved)
      const commitmentBytes = typeof commitment === 'string' 
        ? hexToBin(commitment) 
        : commitment;
      if (!commitmentBytes || commitmentBytes[0] !== 0x01) {
        throw new Error('Market not yet resolved');
      }
    }
    
    console.log(`  Contract UTXO: ${contractUtxo.txid}:${contractUtxo.vout} (${contractUtxo.satoshis} sats)`);
    console.log(`  Token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout}`);
    
    // Token owner signs for their token UTXO
    const sigTemplate = new SignatureTemplate(tokenOwnerWallet.privateKey);
    
    // Calculate BCH to release (minus fee)
    const fee = 1000n;
    const bchToRelease = redeemAmount - fee;
    
    // Build redeem transaction:
    // Input 0: Contract UTXO (with state NFT)
    // Input 1: Winning tokens
    //
    // Output 0: Contract (state preserved, BCH reduced)
    // Output 1: BCH to winner
    
    // Allow burning winning tokens (they are exchanged for BCH)
    const tx = new TransactionBuilder({ 
      provider: this.provider,
      allowImplicitFungibleTokenBurn: true,
    })
      // Inputs
      .addInput(contractUtxo, market.contract.unlock.redeem(redeemAmount))
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Contract continues with same state, less BCH
      .addOutput({
        to: market.contract.tokenAddress,
        amount: contractUtxo.satoshis - redeemAmount - fee,
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable', // Must match input capability
            commitment: contractUtxo.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: BCH to winner
      .addOutput({
        to: recipientAddress,
        amount: bchToRelease,
      });
    
    // Handle any remaining tokens (change) - goes back to token owner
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
    
    return {
      txid,
      bchReceived: bchToRelease,
    };
  }
  
  /**
   * Resolve a market with oracle signature
   */
  async resolveMarket(
    market: Market,
    oracleWallet: Wallet,
    blockHeight: number,
    outcome: MarketOutcome,
  ): Promise<string> {
    console.log(`\nResolving market ${market.id}...`);
    console.log(`Outcome: ${outcome === MarketOutcome.Yes ? 'YES' : 'NO'}`);
    console.log(`Block Height: ${blockHeight}`);
    
    // Get contract UTXOs
    const utxos = await market.contract.getUtxos();
    const contractUtxo = utxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!contractUtxo) {
      throw new Error('Contract state NFT not found');
    }
    
    // Sign resolution message
    const { message, signature } = signResolution(
      oracleWallet.privateKey,
      blockHeight,
      outcome as 0 | 1,
    );
    
    // Build new state commitment: resolved(1) + outcome(1) + blockHeight(4)
    const newState = new Uint8Array(6);
    newState[0] = 0x01; // resolved = true
    newState[1] = outcome;
    new DataView(newState.buffer).setUint32(2, blockHeight, true);
    
    // Build resolution transaction using TransactionBuilder
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(contractUtxo, market.contract.unlock.resolve(signature, message))
      // Output 0: Contract with updated state (contract requires single output)
      .addOutput({
        to: market.contract.tokenAddress,
        amount: contractUtxo.satoshis - 1000n, // Allow small fee
        token: {
          category: contractUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: binToHex(newState),
          },
        },
      })
      .setLocktime(blockHeight); // Required for tx.time check
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`Resolution TX: ${txid}`);
    return txid;
  }
  
  /**
   * Helper to reverse hex string (for txid <-> category conversion)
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
  
  // ===========================================================================
  // SECONDARY TRADING (CLOB) METHODS
  // ===========================================================================
  
  /**
   * Create and sign a limit order for secondary trading
   * 
   * @param market - The market to trade in
   * @param params - Order parameters
   * @returns Signed order ready for matching
   */
  async createLimitOrder(
    market: Market,
    params: CreateOrderParams,
  ): Promise<Order> {
    console.log(`\nCreating ${params.side === OrderSide.Buy ? 'BUY' : 'SELL'} order...`);
    console.log(`  Token: ${params.tokenType}`);
    console.log(`  Amount: ${params.amount}`);
    console.log(`  Price: ${params.price} sats (${params.price}% implied prob)`);
    
    // Determine token category
    const tokenCategory = params.tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryHex
      : market.noCategory.categoryHex;
    
    // Get current block height for expiry
    const blockHeight = await this.provider.getBlockHeight();
    const expiry = params.expiry ?? blockHeight + 1000; // Default: ~1 week
    
    // Generate unique nonce
    const nonce = generateOrderNonce();
    
    // Create order object
    const order: Order = {
      maker: this.wallet.tokenAddress,
      makerPk: this.wallet.publicKey,
      side: params.side,
      tokenCategory,
      tokenType: params.tokenType,
      amount: params.amount,
      price: params.price,
      nonce,
      expiry,
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };
    
    // Sign the order
    const signedOrder = this.signOrder(order);
    
    console.log(`  Nonce: ${nonce}`);
    console.log(`  Expiry: block ${expiry}`);
    console.log(`  Signature: ${binToHex(signedOrder.signature!).slice(0, 20)}...`);
    
    return signedOrder;
  }
  
  /**
   * Sign an order with the wallet's private key
   * 
   * Uses Schnorr signature over serialized order data.
   * The signature can be verified on-chain with checkDataSig.
   */
  signOrder(order: Order): Order {
    // Serialize order data (57 bytes)
    const orderData = serializeOrderData(order);
    
    // Sign with Schnorr (for checkDataSig)
    const signature = signData(this.wallet.privateKey, orderData);
    
    return {
      ...order,
      signature,
    };
  }
  
  /**
   * Verify an order's signature
   */
  verifyOrderSignature(order: Order): boolean {
    if (!order.signature) {
      return false;
    }
    
    // Re-serialize and verify
    const orderData = serializeOrderData(order);
    
    // Note: Full verification requires secp256k1 Schnorr verify
    // For now, just check signature exists and has correct length
    return order.signature.length === 64;
  }
  
  /**
   * Match two orders and return match details
   * 
   * @param makerOrder - The resting order (from order book)
   * @param takerOrder - The incoming order
   * @returns Match result with fill details, or null if no match
   */
  matchOrders(makerOrder: Order, takerOrder: Order): MatchResult | null {
    // Check if orders can match
    if (!canMatchOrders(makerOrder, takerOrder)) {
      return null;
    }
    
    // Calculate fill
    const { fillAmount, bchAmount, price } = calculateMatchFill(makerOrder, takerOrder);
    
    if (fillAmount === 0n) {
      return null;
    }
    
    // Check if this is a partial fill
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
   * Execute a matched trade on-chain
   * 
   * Creates an atomic swap transaction:
   * - Seller's tokens → Buyer
   * - Buyer's BCH → Seller
   * 
   * @param market - The market being traded
   * @param match - Match result from matchOrders
   * @param sellerWallet - Wallet that holds the tokens (must sign)
   * @param buyerWallet - Wallet that holds the BCH (must sign)
   * @returns Trade result with transaction ID
   */
  async executeMatch(
    market: Market,
    match: MatchResult,
    sellerWallet: Wallet,
    buyerWallet: Wallet,
  ): Promise<TradeResult> {
    console.log(`\nExecuting trade...`);
    console.log(`  Fill: ${match.fillAmount} tokens`);
    console.log(`  Price: ${match.makerOrder.price} sats/token`);
    console.log(`  Total: ${match.bchAmount} sats`);
    
    // Determine who is seller and buyer
    const sellOrder = match.makerOrder.side === OrderSide.Sell 
      ? match.makerOrder 
      : match.takerOrder;
    const buyOrder = match.makerOrder.side === OrderSide.Buy 
      ? match.makerOrder 
      : match.takerOrder;
    
    // Get the genesis txid for the token (UTXO category uses txid format, not hex)
    // Order stores categoryHex (little-endian), but UTXO uses genesisTxid
    const tokenGenesisTxid = sellOrder.tokenType === OrderTokenType.YES
      ? market.yesCategory.genesisTxid
      : market.noCategory.genesisTxid;
    
    // Get seller's token UTXOs
    const sellerTokens = await this.provider.getUtxos(sellerWallet.tokenAddress);
    const tokenUtxo = sellerTokens.find(u => 
      u.token?.category === tokenGenesisTxid &&
      !u.token?.nft &&
      u.token?.amount >= match.fillAmount
    );
    
    if (!tokenUtxo) {
      // Debug: log available tokens
      console.log(`  Available tokens for ${sellOrder.tokenType}:`);
      sellerTokens.forEach(u => {
        if (u.token && !u.token.nft) {
          console.log(`    Category: ${u.token.category}, Amount: ${u.token.amount}`);
        }
      });
      console.log(`  Looking for category: ${tokenGenesisTxid}`);
      throw new Error(`Seller has insufficient ${sellOrder.tokenType} tokens`);
    }
    
    // Get buyer's BCH UTXOs
    const buyerBch = await this.provider.getUtxos(buyerWallet.address);
    const bchUtxo = buyerBch.find(u => 
      !u.token &&
      u.satoshis >= match.bchAmount + 2000n // Include fee buffer
    );
    
    if (!bchUtxo) {
      throw new Error(`Buyer has insufficient BCH (need ${match.bchAmount + 2000n} sats)`);
    }
    
    console.log(`  Seller token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout} (${tokenUtxo.token?.amount} tokens)`);
    console.log(`  Buyer BCH UTXO: ${bchUtxo.txid}:${bchUtxo.vout} (${bchUtxo.satoshis} sats)`);
    
    // Create TradeSettlement contract instance
    const settlementContract = new Contract(
      TradeSettlementArtifact,
      [market.yesCategory.categoryId, market.noCategory.categoryId],
      { provider: this.provider },
    );
    
    // Build atomic swap transaction
    const sellerSig = new SignatureTemplate(sellerWallet.privateKey);
    const buyerSig = new SignatureTemplate(buyerWallet.privateKey);
    
    // Simple P2P swap using the swap() function
    const tx = new TransactionBuilder({ provider: this.provider })
      // Input 0: Seller's tokens
      .addInput(tokenUtxo, sellerSig.unlockP2PKH())
      // Input 1: Buyer's BCH
      .addInput(bchUtxo, buyerSig.unlockP2PKH())
      // Output 0: Tokens to buyer
      .addOutput({
        to: buyerWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: match.fillAmount,
        },
      })
      // Output 1: BCH to seller
      .addOutput({
        to: sellerWallet.address,
        amount: match.bchAmount,
      });
    
    // Handle token change (if seller has more tokens than being sold)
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
    
    // Handle BCH change
    const fee = 1500n;
    const bchChange = bchUtxo.satoshis - match.bchAmount - fee - 1000n;
    if (bchChange > 546n) {
      tx.addOutput({
        to: buyerWallet.address,
        amount: bchChange,
      });
    }
    
    // Send transaction
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`  Trade TX: ${txid}`);
    
    // Update order states
    const updatedMakerOrder: Order = {
      ...match.makerOrder,
      filledAmount: (match.makerOrder.filledAmount ?? 0n) + match.fillAmount,
      status: match.isPartialFill ? OrderStatus.PartiallyFilled : OrderStatus.Filled,
    };
    
    const updatedTakerOrder: Order = {
      ...match.takerOrder,
      filledAmount: (match.takerOrder.filledAmount ?? 0n) + match.fillAmount,
      status: OrderStatus.Filled, // Taker order always fully consumed in match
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
   * Create a market order that matches against best available
   * 
   * @param market - The market to trade in
   * @param side - Buy or sell
   * @param tokenType - YES or NO
   * @param amount - Token amount
   * @param orderBook - Current order book (with opposing orders)
   * @returns Order ready for immediate execution
   */
  createMarketOrder(
    market: Market,
    side: OrderSide,
    tokenType: OrderTokenType,
    amount: bigint,
    orderBook: Order[],
  ): Order | null {
    // Find best opposing order
    const opposingSide = side === OrderSide.Buy ? OrderSide.Sell : OrderSide.Buy;
    const opposingOrders = orderBook
      .filter(o => 
        o.side === opposingSide &&
        o.tokenType === tokenType &&
        (o.status === OrderStatus.Open || o.status === OrderStatus.PartiallyFilled)
      )
      .sort((a, b) => {
        // For market buy: sort sells ascending (cheapest first)
        // For market sell: sort buys descending (highest first)
        if (side === OrderSide.Buy) {
          return Number(a.price - b.price);
        } else {
          return Number(b.price - a.price);
        }
      });
    
    if (opposingOrders.length === 0) {
      console.log('No matching orders in book');
      return null;
    }
    
    // Use best opposing order's price
    const bestPrice = opposingOrders[0].price;
    
    // Determine token category
    const tokenCategory = tokenType === OrderTokenType.YES
      ? market.yesCategory.categoryHex
      : market.noCategory.categoryHex;
    
    const nonce = generateOrderNonce();
    
    const order: Order = {
      maker: this.wallet.tokenAddress,
      makerPk: this.wallet.publicKey,
      side,
      tokenCategory,
      tokenType,
      amount,
      price: bestPrice,
      nonce,
      expiry: 0, // Market orders don't expire (executed immediately)
      status: OrderStatus.Open,
      filledAmount: 0n,
      createdAt: new Date(),
    };
    
    return this.signOrder(order);
  }
  
  /**
   * Get the implied probability from YES token price
   * 
   * @param yesPrice - Price of YES token in sats
   * @returns Probability as a percentage (0-100)
   */
  getImpliedProbability(yesPrice: bigint): number {
    // Price range is 1-99 sats
    // Price directly represents probability %
    return Number(yesPrice);
  }
  
  /**
   * Calculate the spread between best bid and ask
   */
  getSpread(bestBid: bigint, bestAsk: bigint): { absolute: bigint; percentage: number } {
    const absolute = bestAsk - bestBid;
    const midPrice = (bestBid + bestAsk) / 2n;
    const percentage = midPrice > 0n ? Number(absolute * 100n / midPrice) : 0;
    return { absolute, percentage };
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


