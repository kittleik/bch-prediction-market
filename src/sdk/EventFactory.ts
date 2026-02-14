/**
 * BCH Prediction Market - Event Factory SDK
 * 
 * Orchestrates the creation and management of multi-outcome prediction events on BCH.
 * 
 * ARCHITECTURE (Multi-Outcome Events):
 * - Events group multiple mutually exclusive outcomes (e.g., football match)
 * - Each outcome has its own token category
 * - Contract tracks state via NFT, collateral held by coordinator (escrow)
 * - Oracle resolves with single signature specifying winning outcome
 * - Only winning outcome token holders can redeem MUSD
 * 
 * COLLATERAL MODEL (MUSD):
 * - Users provide MUSD stablecoin as collateral
 * - MUSD is held by coordinator (trusted escrow)
 * - At redemption, coordinator sends MUSD to winners
 * 
 * EXAMPLE:
 * Football match: Team A vs Team B
 *   - Outcome 0: "Home Win" (Team A wins)
 *   - Outcome 1: "Draw"
 *   - Outcome 2: "Away Win" (Team B wins)
 * 
 * Probabilities must sum to ~100% for fair pricing.
 */

import {
  Contract,
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
} from 'cashscript';
import {
  Wallet,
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
  TokenCategory,
  EventStatus,
  PendingEvent,
  ActiveEvent,
  ResolvedEvent,
  OutcomeDefinition,
  CreateEventParams,
  OutcomeOrder,
  ActivateEventResult,
  ResolveEventParams,
  ResolveEventResult,
  EventProbabilities,
  MintingNftUtxo,
  ActiveMarket,
  MarketActivationStatus,
  createInitialMultiOutcomeState,
  parseMultiOutcomeState,
} from './types.js';

// Import contract artifact
import MultiOutcomeMarketArtifact from '../../artifacts/MultiOutcomeMarket.json' with { type: 'json' };

/**
 * Event Factory SDK
 * 
 * Creates and manages multi-outcome prediction events on BCH.
 */
export class EventFactory {
  private provider: ElectrumNetworkProvider;
  private wallet: Wallet;
  
  constructor(provider: ElectrumNetworkProvider, wallet: Wallet) {
    this.provider = provider;
    this.wallet = wallet;
  }
  
  // ===========================================================================
  // EVENT CREATION
  // ===========================================================================
  
  /**
   * Register a new multi-outcome event (OFF-CHAIN ONLY)
   * 
   * No on-chain transactions occur. The event starts in 'pending' status.
   * Token categories will be created when first orders are matched.
   * 
   * @param params - Event creation parameters
   * @returns Pending event ready for activation
   */
  createEvent(params: CreateEventParams): PendingEvent {
    console.log('\n=== Creating Multi-Outcome Event (Off-Chain) ===');
    console.log(`Name: ${params.name}`);
    console.log(`Description: ${params.description}`);
    console.log(`Outcomes: ${params.outcomes.join(', ')}`);
    console.log(`Min Resolution Block: ${params.minResolutionBlock}`);
    
    // Validate outcomes
    if (params.outcomes.length < 2) {
      throw new Error('Event must have at least 2 outcomes');
    }
    if (params.outcomes.length > 10) {
      throw new Error('Event cannot have more than 10 outcomes');
    }
    
    // Generate unique event ID
    const id = `event_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    
    // Create outcome definitions
    const outcomes: OutcomeDefinition[] = params.outcomes.map((name, index) => ({
      index,
      name,
      // marketId and tokenCategory will be set during activation
    }));
    
    const event: PendingEvent = {
      id,
      name: params.name,
      description: params.description,
      outcomes,
      oraclePk: params.oraclePk,
      minResolutionBlock: params.minResolutionBlock,
      status: EventStatus.Pending,
      createdAt: new Date(),
    };
    
    console.log(`Event ID: ${event.id}`);
    console.log(`Number of outcomes: ${outcomes.length}`);
    console.log('Status: PENDING (no on-chain TX yet)');
    console.log('\n=== Event Created Successfully ===');
    
    return event;
  }
  
  // ===========================================================================
  // EVENT ACTIVATION
  // ===========================================================================
  
  /**
   * Activate a pending event with first trades for each outcome
   * 
   * This creates:
   * 1. Pre-genesis UTXOs for each outcome's token category
   * 2. Combined genesis TX that:
   *    - Mints tokens for each outcome
   *    - Creates minting NFTs for future mints
   *    - Deploys contract with state NFT + BCH collateral
   *    - Delivers tokens to initial buyers
   * 
   * @param pendingEvent - The pending event to activate
   * @param orders - Orders for each outcome (must cover all outcomes)
   * @returns Active event with contract and token categories
   */
  async activateEvent(
    pendingEvent: PendingEvent,
    orders: OutcomeOrder[],
  ): Promise<ActivateEventResult> {
    console.log('\n=== Activating Multi-Outcome Event ===');
    console.log(`Event ID: ${pendingEvent.id}`);
    console.log(`Event Name: ${pendingEvent.name}`);
    console.log(`Number of outcomes: ${pendingEvent.outcomes.length}`);
    
    // Validate we have orders for relevant outcomes
    const orderedOutcomes = new Set(orders.map(o => o.outcomeIndex));
    console.log(`Orders provided for outcomes: ${[...orderedOutcomes].join(', ')}`);
    
    // Calculate event ID hash (32 bytes)
    const eventIdBytes = this.stringToBytes32(pendingEvent.id);
    const eventIdHex = binToHex(eventIdBytes);
    
    // Step 1: Create pre-genesis UTXOs for each outcome
    console.log('\n[1/3] Creating pre-genesis UTXOs...');
    const preGenesisTxids: string[] = [];
    const outcomeCategories: TokenCategory[] = [];
    
    for (let i = 0; i < pendingEvent.outcomes.length; i++) {
      const outcome = pendingEvent.outcomes[i];
      console.log(`  Creating pre-genesis for outcome ${i}: "${outcome.name}"`);
      
      const preGenesis = await this.createPreGenesis();
      preGenesisTxids.push(preGenesis.txid);
      
      const categoryBytes = hexToBin(this.reverseHex(preGenesis.txid));
      outcomeCategories.push({
        categoryId: categoryBytes,
        categoryHex: binToHex(categoryBytes),
        genesisTxid: preGenesis.txid,
      });
      
      console.log(`    Category: ${preGenesis.txid.slice(0, 16)}...`);
    }
    
    // Wait for propagation
    await this.sleep(3000);
    
    // Step 2: Create contract instance
    console.log('\n[2/3] Creating contract instance...');
    const musdCategoryBytes = getMusdCategoryBytes();
    
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdBytes,
        BigInt(pendingEvent.outcomes.length),
        pendingEvent.oraclePk,
        BigInt(pendingEvent.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider: this.provider },
    );
    
    console.log(`Contract Address: ${contract.address}`);
    console.log(`Contract Token Address: ${contract.tokenAddress}`);
    console.log(`MUSD Category: ${MUSD_CATEGORY_TXID}`);
    
    // Step 3: Build genesis transaction
    console.log('\n[3/3] Building genesis transaction...');
    
    // Calculate total collateral needed
    const totalAmount = orders.reduce((sum, o) => sum + o.amount, 0n);
    const totalMusd = orders.reduce((sum, o) => sum + o.musdAmount, 0n);
    
    console.log(`Total tokens per outcome: ${totalAmount}`);
    console.log(`Total MUSD collateral: ${formatMusd(totalMusd)}`);
    
    // Get coordinator UTXOs for funding (BCH for dust outputs)
    const coordinatorUtxos = await this.provider.getUtxos(this.wallet.address);
    const bchOnlyUtxos = coordinatorUtxos.filter(u => !u.token);
    
    if (bchOnlyUtxos.length === 0) {
      throw new Error('Coordinator has no BCH UTXOs for dust');
    }
    
    // Get user MUSD UTXOs
    const userMusdUtxos: Array<{ utxo: any; order: OutcomeOrder; sig: SignatureTemplate }> = [];
    for (const order of orders) {
      const userTokenUtxos = await this.provider.getUtxos(order.wallet.tokenAddress);
      const musdUtxo = userTokenUtxos.find(u =>
        u.token?.category === MUSD_CATEGORY_TXID &&
        BigInt(u.token?.amount || 0) >= order.musdAmount
      );
      if (!musdUtxo) {
        throw new Error(`User for outcome ${order.outcomeIndex} needs at least ${formatMusd(order.musdAmount)} MUSD`);
      }
      userMusdUtxos.push({
        utxo: musdUtxo,
        order,
        sig: new SignatureTemplate(order.wallet.privateKey),
      });
    }
    
    // Build the transaction
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    // Start building TX
    let tx = new TransactionBuilder({ provider: this.provider });
    
    // Add pre-genesis inputs (one per outcome)
    for (let i = 0; i < pendingEvent.outcomes.length; i++) {
      const preGenesisUtxos = await this.provider.getUtxos(this.wallet.address);
      const preGenUtxo = preGenesisUtxos.find(u => 
        u.txid === preGenesisTxids[i] && u.vout === 0
      );
      
      if (!preGenUtxo) {
        throw new Error(`Pre-genesis UTXO not found for outcome ${i}`);
      }
      
      tx = tx.addInput(preGenUtxo, sigTemplate.unlockP2PKH());
    }
    
    // Add BCH funding input for dust
    const bchForDust = 50000n; // Enough for all dust outputs
    const bchFundingUtxo = bchOnlyUtxos.find(u => u.satoshis >= bchForDust);
    if (!bchFundingUtxo) {
      throw new Error('Coordinator needs at least 50000 sats for dust outputs');
    }
    tx = tx.addInput(bchFundingUtxo, sigTemplate.unlockP2PKH());
    
    // Add user MUSD inputs
    for (const { utxo, sig } of userMusdUtxos) {
      tx = tx.addInput(utxo, sig.unlockP2PKH());
    }
    
    // Add outputs
    // Output 0: Contract state with initial state NFT (dust only, no collateral)
    const stateCategory = outcomeCategories[0].genesisTxid;
    const initialState = createInitialMultiOutcomeState();
    
    tx = tx.addOutput({
      to: contract.tokenAddress,
      amount: 1000n, // Dust for state NFT
      token: {
        category: stateCategory,
        amount: 0n,
        nft: {
          capability: 'mutable',
          commitment: binToHex(initialState),
        },
      },
    });
    
    // Outputs for minting NFTs and tokens for each outcome
    let outputIndex = 1;
    const mintingNftUtxos: MintingNftUtxo[] = [];
    
    for (let i = 0; i < pendingEvent.outcomes.length; i++) {
      const category = outcomeCategories[i];
      const order = orders.find(o => o.outcomeIndex === i);
      
      // Minting NFT output (coordinator keeps for future minting)
      tx = tx.addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: category.genesisTxid,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      });
      
      mintingNftUtxos.push({
        txid: '', // Will be set after broadcast
        vout: outputIndex,
      });
      outputIndex++;
      
      // Token output to buyer (if order exists for this outcome)
      if (order) {
        const recipientAddress = order.recipientTokenAddress || order.wallet.tokenAddress;
        
        tx = tx.addOutput({
          to: recipientAddress,
          amount: 1000n,
          token: {
            category: category.genesisTxid,
            amount: order.amount,
          },
        });
        outputIndex++;
      }
    }
    
    // Output: MUSD collateral to coordinator (escrow)
    tx = tx.addOutput({
      to: this.wallet.tokenAddress,
      amount: 1000n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: totalMusd,
      },
    });
    outputIndex++;
    
    // BCH change output (coordinator)
    const bchChangeAmount = bchFundingUtxo.satoshis - (BigInt(pendingEvent.outcomes.length) * 1000n + 1000n + 1000n + 3000n);
    if (bchChangeAmount > 546n) {
      tx = tx.addOutput({
        to: this.wallet.address,
        amount: bchChangeAmount,
      });
    }
    
    // MUSD change outputs for users
    for (const { utxo, order } of userMusdUtxos) {
      const musdChange = BigInt(utxo.token?.amount || 0) - order.musdAmount;
      if (musdChange > 0n) {
        tx = tx.addOutput({
          to: order.wallet.tokenAddress,
          amount: 1000n,
          token: {
            category: MUSD_CATEGORY_TXID,
            amount: musdChange,
          },
        });
      }
    }
    
    // Build and broadcast
    console.log('  Broadcasting genesis transaction...');
    const txHex = await tx.build();
    const genesisTxid = await this.provider.sendRawTransaction(txHex);
    
    console.log(`  Genesis TX: ${genesisTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);
    
    // Update minting NFT UTXOs with actual txid
    for (const nft of mintingNftUtxos) {
      nft.txid = genesisTxid;
    }
    
    // Create active markets for each outcome
    const markets: ActiveMarket[] = pendingEvent.outcomes.map((outcome, i) => ({
      id: `${pendingEvent.id}_outcome_${i}`,
      question: `Will "${outcome.name}" happen? (${pendingEvent.name})`,
      oraclePk: pendingEvent.oraclePk,
      minResolutionBlock: pendingEvent.minResolutionBlock,
      status: MarketActivationStatus.Active,
      yesCategory: outcomeCategories[i],
      noCategory: outcomeCategories[i], // Same category for multi-outcome
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: pendingEvent.createdAt,
      activatedAt: new Date(),
      genesisTxid,
      yesMintingNftUtxo: mintingNftUtxos[i],
      noMintingNftUtxo: mintingNftUtxos[i],
      yesMintedSupply: orders.find(o => o.outcomeIndex === i)?.amount || 0n,
      noMintedSupply: 0n,
    }));
    
    // Create active event
    const activeEvent: ActiveEvent = {
      id: pendingEvent.id,
      name: pendingEvent.name,
      description: pendingEvent.description,
      outcomes: pendingEvent.outcomes.map((outcome, i) => ({
        ...outcome,
        marketId: markets[i].id,
        tokenCategory: outcomeCategories[i],
      })),
      oraclePk: pendingEvent.oraclePk,
      minResolutionBlock: pendingEvent.minResolutionBlock,
      status: EventStatus.Active,
      contract,
      address: contract.address,
      tokenAddress: contract.tokenAddress,
      createdAt: pendingEvent.createdAt,
      activatedAt: new Date(),
      genesisTxid,
      markets,
      totalCollateral: totalMusd, // MUSD collateral (held by coordinator)
    };
    
    console.log('\n=== Event Activated Successfully ===');
    console.log(`Contract: ${contract.address}`);
    console.log(`Total MUSD collateral: ${formatMusd(totalMusd)}`);
    
    return {
      event: activeEvent,
      preGenesisTxids,
      genesisTxid,
    };
  }
  
  // ===========================================================================
  // EVENT RESOLUTION
  // ===========================================================================
  
  /**
   * Resolve an event with oracle signature
   * 
   * The oracle signs: eventId (32) + blockHeight (4) + winningOutcome (1)
   * Only the specified winning outcome's token holders can redeem BCH.
   * 
   * @param event - The active event to resolve
   * @param params - Resolution parameters including oracle signature
   * @returns Resolution result with transaction ID
   */
  async resolveEvent(
    event: ActiveEvent,
    params: ResolveEventParams,
  ): Promise<ResolveEventResult> {
    console.log('\n=== Resolving Multi-Outcome Event ===');
    console.log(`Event: ${event.name}`);
    console.log(`Winning outcome: ${params.winningOutcome} - "${event.outcomes[params.winningOutcome].name}"`);
    console.log(`Block height: ${params.blockHeight}`);
    
    // Validate winning outcome
    if (params.winningOutcome < 0 || params.winningOutcome >= event.outcomes.length) {
      throw new Error(`Invalid winning outcome: ${params.winningOutcome}`);
    }
    
    // Get contract state UTXO
    const contractUtxos = await this.provider.getUtxos(event.tokenAddress);
    const stateUtxo = contractUtxos.find(u => 
      u.token?.nft?.capability === 'mutable'
    );
    
    if (!stateUtxo) {
      throw new Error('Contract state UTXO not found');
    }
    
    // Build oracle message: eventId (32) + blockHeight (4) + winningOutcome (1)
    const eventIdBytes = this.stringToBytes32(event.id);
    const blockHeightBytes = this.intToBytes4(params.blockHeight);
    const winningOutcomeBytes = new Uint8Array([params.winningOutcome]);
    
    const oracleMessage = new Uint8Array([
      ...eventIdBytes,
      ...blockHeightBytes,
      ...winningOutcomeBytes,
    ]);
    
    // Get winning category
    const winningCategory = event.outcomes[params.winningOutcome].tokenCategory!;
    
    // Build resolution transaction
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(stateUtxo, event.contract.unlock.resolve(
        params.oracleSignature,
        oracleMessage,
        winningCategory.categoryId,
      ))
      .addOutput({
        to: event.tokenAddress,
        amount: stateUtxo.satoshis - 1000n,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: binToHex(this.buildResolvedState(
              params.winningOutcome,
              params.blockHeight,
              winningCategory.categoryHex,
            )),
          },
        },
      });
    
    const txHex = await tx.build();
    const txid = await this.provider.sendRawTransaction(txHex);
    
    console.log(`Resolution TX: ${txid}`);
    console.log(`Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
    console.log('\n=== Event Resolved Successfully ===');
    
    return {
      txid,
      winningOutcome: params.winningOutcome,
      winningOutcomeName: event.outcomes[params.winningOutcome].name,
      resolutionBlock: params.blockHeight,
    };
  }
  
  // ===========================================================================
  // REDEMPTION
  // ===========================================================================
  
  /**
   * Redeem winning tokens for MUSD after event resolution
   * 
   * MUSD Collateral Model:
   * - MUSD is held by coordinator (escrow)
   * - Contract verifies token burn and authorizes payout
   * - Coordinator must provide MUSD from escrow to pay winner
   * 
   * @param event - The resolved event
   * @param userWallet - Wallet with winning tokens
   * @param amount - Amount of tokens to redeem (equals MUSD payout)
   * @returns Redemption transaction ID and MUSD received
   */
  async redeemWinningTokens(
    event: ResolvedEvent,
    userWallet: Wallet,
    amount: bigint,
  ): Promise<{ txid: string; musdReceived: bigint }> {
    console.log('\n=== Redeeming Winning Tokens ===');
    console.log(`Event: ${event.name}`);
    console.log(`Amount: ${amount} tokens (${formatMusd(amount)} MUSD)`);
    
    // Get contract state UTXO
    const contractUtxos = await this.provider.getUtxos(event.tokenAddress);
    const stateUtxo = contractUtxos.find(u => 
      u.token?.nft?.capability === 'mutable'
    );
    
    if (!stateUtxo) {
      throw new Error('Contract state UTXO not found');
    }
    
    // Get user's winning tokens
    const winningCategory = event.outcomes[event.winningOutcome].tokenCategory!;
    const userUtxos = await this.provider.getUtxos(userWallet.tokenAddress);
    const tokenUtxo = userUtxos.find(u => 
      u.token?.category === winningCategory.genesisTxid &&
      u.token?.amount && u.token.amount >= amount
    );
    
    if (!tokenUtxo) {
      throw new Error('Insufficient winning tokens');
    }
    
    // Get coordinator's MUSD for payout (escrow)
    const coordinatorTokenUtxos = await this.provider.getUtxos(this.wallet.tokenAddress);
    const musdUtxo = coordinatorTokenUtxos.find(u =>
      u.token?.category === MUSD_CATEGORY_TXID &&
      BigInt(u.token?.amount || 0) >= amount
    );
    
    if (!musdUtxo) {
      throw new Error(`Coordinator needs at least ${formatMusd(amount)} MUSD for payout`);
    }
    
    // Get coordinator BCH for fees
    const coordinatorBchUtxos = await this.provider.getUtxos(this.wallet.address);
    const feeUtxo = coordinatorBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    if (!feeUtxo) {
      throw new Error('Coordinator needs BCH for fees');
    }
    
    // Build redemption transaction
    const userSigTemplate = new SignatureTemplate(userWallet.privateKey);
    const coordinatorSig = new SignatureTemplate(this.wallet.privateKey);
    
    const tx = new TransactionBuilder({ 
      provider: this.provider,
      allowImplicitFungibleTokenBurn: true,
    })
      // Input 0: Contract state UTXO
      .addInput(stateUtxo, event.contract.unlock.redeem(amount))
      // Input 1: User's winning tokens
      .addInput(tokenUtxo, userSigTemplate.unlockP2PKH())
      // Input 2: Coordinator's MUSD (escrow)
      .addInput(musdUtxo, coordinatorSig.unlockP2PKH())
      // Input 3: Coordinator BCH for fees
      .addInput(feeUtxo, coordinatorSig.unlockP2PKH())
      
      // Output 0: Contract continues
      .addOutput({
        to: event.tokenAddress,
        amount: 1000n,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: stateUtxo.token!.nft!.commitment,
          },
        },
      })
      // Output 1: MUSD to winner
      .addOutput({
        to: userWallet.tokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount,
        },
      });
    
    // Handle change tokens if any
    const tokenChange = tokenUtxo.token!.amount! - amount;
    if (tokenChange > 0n) {
      tx.addOutput({
        to: userWallet.tokenAddress,
        amount: 1000n,
        token: {
          category: winningCategory.genesisTxid,
          amount: tokenChange,
        },
      });
    }
    
    // Handle MUSD change
    const musdAmount = BigInt(musdUtxo.token?.amount || 0);
    if (musdAmount > amount) {
      tx.addOutput({
        to: this.wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdAmount - amount,
        },
      });
    }
    
    // BCH change to coordinator
    const fee = 2000n;
    const bchChange = feeUtxo.satoshis + stateUtxo.satoshis + tokenUtxo.satoshis + musdUtxo.satoshis - 1000n - 800n - fee;
    if (bchChange > 546n) {
      tx.addOutput({ to: this.wallet.address, amount: bchChange });
    }
    
    const txHex = await tx.build();
    const txid = await this.provider.sendRawTransaction(txHex);
    
    console.log(`Redemption TX: ${txid}`);
    console.log(`MUSD received: ${formatMusd(amount)}`);
    console.log(`Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
    
    return { txid, musdReceived: amount };
  }
  
  // ===========================================================================
  // PROBABILITY CALCULATION
  // ===========================================================================
  
  /**
   * Calculate implied probabilities from current prices
   * 
   * @param event - Active event with market prices
   * @returns Probability breakdown and arbitrage detection
   */
  calculateProbabilities(
    event: ActiveEvent,
    prices: Array<{ outcomeIndex: number; price: number }>,
  ): EventProbabilities {
    const outcomes = event.outcomes.map((outcome, i) => {
      const priceData = prices.find(p => p.outcomeIndex === i);
      const probability = priceData?.price || 0;
      
      return {
        index: i,
        name: outcome.name,
        probability,
        marketId: outcome.marketId || `${event.id}_outcome_${i}`,
      };
    });
    
    const total = outcomes.reduce((sum, o) => sum + o.probability, 0);
    const arbitrageOpportunity = Math.abs(total - 1.0) > 0.05;
    
    let arbitrageType: 'underpriced' | 'overpriced' | undefined;
    if (arbitrageOpportunity) {
      arbitrageType = total < 1.0 ? 'underpriced' : 'overpriced';
    }
    
    return {
      outcomes,
      total,
      arbitrageOpportunity,
      arbitrageType,
    };
  }
  
  // ===========================================================================
  // ORACLE HELPERS
  // ===========================================================================
  
  /**
   * Build oracle message for event resolution
   * Format: eventId (32) + blockHeight (4) + winningOutcome (1) = 37 bytes
   */
  buildOracleMessage(
    eventId: string,
    blockHeight: number,
    winningOutcome: number,
  ): Uint8Array {
    const eventIdBytes = this.stringToBytes32(eventId);
    const blockHeightBytes = this.intToBytes4(blockHeight);
    const outcomeBytes = new Uint8Array([winningOutcome]);
    
    return new Uint8Array([
      ...eventIdBytes,
      ...blockHeightBytes,
      ...outcomeBytes,
    ]);
  }
  
  /**
   * Sign oracle message for event resolution
   * 
   * @param oracleWallet - Oracle's wallet with private key
   * @param eventId - Event to resolve
   * @param blockHeight - Resolution block height
   * @param winningOutcome - Index of winning outcome
   * @returns Oracle signature
   */
  signEventResolution(
    oracleWallet: Wallet,
    eventId: string,
    blockHeight: number,
    winningOutcome: number,
  ): Uint8Array {
    const message = this.buildOracleMessage(eventId, blockHeight, winningOutcome);
    return signData(oracleWallet.privateKey, message);
  }
  
  // ===========================================================================
  // PRIVATE HELPERS
  // ===========================================================================
  
  /**
   * Create a pre-genesis UTXO for token category creation
   */
  private async createPreGenesis(): Promise<{ txid: string; vout: number }> {
    const utxos = await this.provider.getUtxos(this.wallet.address);
    const fundingUtxo = utxos.find(u => !u.token && u.satoshis >= 2000n);
    
    if (!fundingUtxo) {
      throw new Error('No funding UTXO available for pre-genesis');
    }
    
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);
    
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: this.wallet.address,
        amount: 1000n,
      });
    
    // Add change if any
    const change = fundingUtxo.satoshis - 1500n;
    if (change > 546n) {
      tx.addOutput({
        to: this.wallet.address,
        amount: change,
      });
    }
    
    const txHex = await tx.build();
    const txid = await this.provider.sendRawTransaction(txHex);
    
    return { txid, vout: 0 };
  }
  
  /**
   * Convert string to 32-byte array (padded or truncated)
   */
  private stringToBytes32(str: string): Uint8Array {
    const bytes = new TextEncoder().encode(str);
    const result = new Uint8Array(32);
    result.set(bytes.slice(0, 32));
    return result;
  }
  
  /**
   * Convert integer to 4-byte little-endian array
   */
  private intToBytes4(value: number): Uint8Array {
    const buffer = new ArrayBuffer(4);
    const view = new DataView(buffer);
    view.setUint32(0, value, true);
    return new Uint8Array(buffer);
  }
  
  /**
   * Reverse hex string byte order (for txid to category conversion)
   */
  private reverseHex(hex: string): string {
    return hex.match(/.{2}/g)?.reverse().join('') || hex;
  }
  
  /**
   * Build resolved state commitment
   * Format: resolved (1) + winningOutcome (1) + blockHeight (4) + winningCategory (32)
   */
  private buildResolvedState(
    winningOutcome: number,
    blockHeight: number,
    winningCategoryHex: string,
  ): Uint8Array {
    const buffer = new ArrayBuffer(38);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    
    view.setUint8(0, 0x01); // resolved
    view.setUint8(1, winningOutcome);
    view.setUint32(2, blockHeight, true);
    
    // Set winning category
    const categoryBytes = hexToBin(winningCategoryHex);
    bytes.set(categoryBytes.slice(0, 32), 6);
    
    return bytes;
  }
  
  /**
   * Sleep helper
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
