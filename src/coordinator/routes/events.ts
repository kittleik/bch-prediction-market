/**
 * Coordinator Events Routes
 *
 * Routes for multi-outcome event management.
 * - POST /events - Create new event
 * - GET /events - List events
 * - GET /events/:id - Get event details
 * - POST /events/:id/activate - Activate event
 * - POST /events/:id/resolve - Resolve event
 * - POST /events/:id/redeem - Redeem winning tokens
 * - GET /events/:id/probabilities - Get probabilities
 */

import { Hono } from 'hono';
import {
  TransactionBuilder,
  SignatureTemplate,
  Contract,
} from 'cashscript';
import { coordinator, oracle, hexToBin, alice, bob } from '../../../scripts/common.js';
import {
  MUSD_CATEGORY_TXID,
  formatMusd,
  getMusdCategoryBytes,
} from '../../config/musd.js';
import type { StoredEvent } from '../types.js';
import { getEventRegistry, getProvider } from '../state.js';
import { toTokenAddress } from '../utils.js';
import {
  createEvent as dbCreateEvent,
  activateEvent as dbActivateEvent,
  resolveEvent as dbResolveEvent,
  getEventProbabilities,
} from '../../db/index.js';
import MultiOutcomeMarketArtifact from '../../../artifacts/MultiOutcomeMarket.json' with { type: 'json' };

export const eventRoutes = new Hono();

// Get state references
const provider = getProvider();
const eventRegistry = getEventRegistry();

/**
 * Create a new multi-outcome event
 *
 * POST /events
 * Body: { name, description, outcomes[], minResolutionBlock }
 */
eventRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const { name, description, outcomes, minResolutionBlock } = body;

    // Validation
    if (!name || typeof name !== 'string') {
      return c.json({ error: 'name is required' }, 400);
    }
    if (!outcomes || !Array.isArray(outcomes) || outcomes.length < 2) {
      return c.json({ error: 'outcomes must be an array with at least 2 elements' }, 400);
    }
    // Max 256 outcomes because winningOutcome is stored as 1 byte in contract state and oracle message
    // This supports large events like FIFA World Cup (48 teams), horse races, elections, etc.
    if (outcomes.length > 256) {
      return c.json({ error: 'Maximum 256 outcomes allowed (1 byte limit in contract)' }, 400);
    }
    if (minResolutionBlock === undefined || minResolutionBlock === null || typeof minResolutionBlock !== 'number') {
      return c.json({ error: 'minResolutionBlock is required' }, 400);
    }

    console.log(`\n[Coordinator] Creating multi-outcome event: ${name}`);
    console.log(`  Outcomes: ${outcomes.join(', ')}`);

    // Generate unique event ID
    const id = `event_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    // Get oracle public key
    const oraclePkHex = Buffer.from(oracle.publicKey).toString('hex');

    // Create event in database
    const { event: dbEvent, markets: dbMarkets } = await dbCreateEvent({
      id,
      name,
      description: description || '',
      outcomes,
      oraclePk: oraclePkHex,
      minResolutionBlock,
    });

    // Store in registry
    const storedEvent: StoredEvent = {
      id,
      name,
      description: description || '',
      outcomes,
      oraclePk: oraclePkHex,
      minResolutionBlock,
      status: 'pending',
      createdAt: new Date().toISOString(),
      marketIds: dbMarkets.map(m => m.id),
    };

    eventRegistry.set(id, storedEvent);

    console.log(`[Coordinator] Event created: ${id}`);

    return c.json({
      success: true,
      event: storedEvent,
      markets: dbMarkets.map(m => ({
        id: m.id,
        question: m.question,
        outcomeIndex: m.outcome_index,
        outcomeName: m.outcome_name,
      })),
    });

  } catch (error: any) {
    console.error('[Coordinator] Event creation failed:', error);
    return c.json({ error: error.message }, 500);
  }
});

/**
 * List all events
 *
 * GET /events
 * Query: ?status=pending|active|resolved
 */
eventRoutes.get('/', async (c) => {
  const status = c.req.query('status');

  let events = Array.from(eventRegistry.values());

  if (status) {
    events = events.filter(e => e.status === status);
  }

  return c.json({
    total: events.length,
    events: events.map(e => ({
      id: e.id,
      name: e.name,
      description: e.description,
      outcomes: e.outcomes,
      status: e.status,
      createdAt: e.createdAt,
      activatedAt: e.activatedAt,
      winningOutcome: e.winningOutcome,
      contractAddress: e.contractAddress,
    })),
  });
});

/**
 * Get event details
 *
 * GET /events/:id
 */
eventRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const event = eventRegistry.get(id);

  if (!event) {
    return c.json({ error: 'Event not found' }, 404);
  }

  // Get probabilities if event is active
  let probabilities = null;
  if (event.status === 'active') {
    const probResult = await getEventProbabilities(id);
    if (probResult) {
      probabilities = probResult;
    }
  }

  return c.json({
    event,
    probabilities,
  });
});

/**
 * Activate a pending event
 *
 * POST /events/:id/activate
 * Body: { orders: [{ outcomeIndex, amount, musdAmount, walletAddress, tokenAddress }] }
 */
eventRoutes.post('/:id/activate', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { orders } = body;

    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }

    if (event.status !== 'pending') {
      return c.json({ error: 'Event already activated' }, 400);
    }

    if (!orders || !Array.isArray(orders) || orders.length === 0) {
      return c.json({
        error: 'orders array is required',
        example: [{ outcomeIndex: 0, amount: '100000', musdAmount: '500000' }],
        musdCategory: MUSD_CATEGORY_TXID,
      }, 400);
    }

    console.log(`\n[Coordinator] Activating event: ${event.name}`);
    console.log(`  Orders for ${orders.length} outcomes`);
    console.log(`  MUSD Category: ${MUSD_CATEGORY_TXID}`);

    // Convert eventId to bytes32
    const eventIdBytes = new TextEncoder().encode(id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));

    // Create contract instance with MUSD category
    const musdCategoryBytes = getMusdCategoryBytes();
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );

    console.log(`  Contract address: ${contract.address}`);

    // Create pre-genesis UTXOs for each outcome
    const preGenesisTxids: string[] = [];
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);

    for (let i = 0; i < event.outcomes.length; i++) {
      console.log(`  Creating pre-genesis for outcome ${i}: "${event.outcomes[i]}"`);

      // Get funding UTXO
      const utxos = await provider.getUtxos(coordinator.address);
      const fundingUtxo = utxos.find(u => !u.token && u.satoshis >= 2000n);

      if (!fundingUtxo) {
        return c.json({ error: 'Coordinator needs BCH for pre-genesis' }, 500);
      }

      const preGenesisTx = new TransactionBuilder({ provider })
        .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
        .addOutput({ to: coordinator.address, amount: 1000n });

      const change = fundingUtxo.satoshis - 1500n;
      if (change > 546n) {
        preGenesisTx.addOutput({ to: coordinator.address, amount: change });
      }

      const result = await preGenesisTx.send();
      const txid = typeof result === 'string' ? result : result.txid;
      preGenesisTxids.push(txid);

      console.log(`    Pre-genesis TX: ${txid.slice(0, 16)}...`);

      // Wait between pre-genesis transactions
      await new Promise(r => setTimeout(r, 2000));
    }

    // Wait for propagation
    console.log('  Waiting for pre-genesis propagation...');
    await new Promise(r => setTimeout(r, 5000));

    // Build genesis transaction
    console.log('  Building genesis transaction...');

    // Calculate MUSD collateral totals (note: musdAmount or fallback to bchAmount for compatibility)
    let totalMusdCollateral = 0n;
    for (const order of orders) {
      totalMusdCollateral += BigInt(order.musdAmount ?? order.bchAmount ?? 0);
    }
    console.log(`  Total MUSD collateral: ${formatMusd(totalMusdCollateral)}`);

    // Get coordinator UTXOs
    let allUtxos = await provider.getUtxos(coordinator.address);
    let allTokenUtxos = await provider.getUtxos(coordinator.tokenAddress);

    // Find pre-genesis UTXOs
    const preGenesisUtxos: any[] = [];
    for (const txid of preGenesisTxids) {
      const utxo = allUtxos.find(u => u.txid === txid && u.vout === 0);
      if (!utxo) {
        return c.json({ error: `Pre-genesis UTXO not found: ${txid}` }, 500);
      }
      preGenesisUtxos.push(utxo);
    }

    // Get BCH funding for dust outputs (still need BCH for dust)
    // Note: Only exclude vout 0 of pre-genesis txids (the actual pre-genesis UTXOs)
    // Change outputs (vout 1) from pre-genesis transactions can be used for funding
    const bchUtxos = allUtxos.filter(u =>
      !u.token &&
      !(preGenesisTxids.includes(u.txid) && u.vout === 0)
    );

    const bchNeeded = 50000n; // For dust outputs and fees
    let fundingTotal = 0n;
    const fundingUtxos: any[] = [];
    for (const utxo of bchUtxos) {
      if (fundingTotal >= bchNeeded) break;
      fundingUtxos.push(utxo);
      fundingTotal += utxo.satoshis;
    }

    if (fundingTotal < bchNeeded) {
      return c.json({
        error: 'Insufficient BCH funding for dust outputs',
        required: bchNeeded.toString(),
        available: fundingTotal.toString(),
      }, 500);
    }

    // Get coordinator's MUSD for collateral
    const musdUtxos = allTokenUtxos.filter(u =>
      u.token?.category === MUSD_CATEGORY_TXID
    );
    let musdTotal = musdUtxos.reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);

    if (musdTotal < totalMusdCollateral) {
      return c.json({
        error: 'Insufficient MUSD balance',
        required: formatMusd(totalMusdCollateral),
        available: formatMusd(musdTotal),
        musdCategory: MUSD_CATEGORY_TXID,
      }, 500);
    }

    // Build the transaction
    let tx = new TransactionBuilder({ provider });

    // Add pre-genesis inputs (one per outcome)
    for (const utxo of preGenesisUtxos) {
      tx = tx.addInput(utxo, sigTemplate.unlockP2PKH());
    }

    // Add BCH funding inputs
    for (const utxo of fundingUtxos) {
      tx = tx.addInput(utxo, sigTemplate.unlockP2PKH());
    }

    // Output 0: Contract state with initial state NFT and collateral
    const stateCategory = preGenesisTxids[0];
    const initialState = new Uint8Array(38); // All zeros = unresolved

    tx = tx.addOutput({
      to: contract.tokenAddress,
      amount: 10000n, // Dust for state NFT output (MUSD held by coordinator in escrow model)
      token: {
        category: stateCategory,
        amount: 0n,
        nft: {
          capability: 'mutable',
          commitment: Buffer.from(initialState).toString('hex'),
        },
      },
    });

    // Create outcome categories
    const outcomeCategories: StoredEvent['outcomeCategories'] = [];

    // Outputs for each outcome
    for (let i = 0; i < event.outcomes.length; i++) {
      const categoryTxid = preGenesisTxids[i];
      const order = orders.find((o: any) => o.outcomeIndex === i);

      // Reverse txid bytes for category hex
      const categoryHex = categoryTxid.match(/.{2}/g)?.reverse().join('') || categoryTxid;

      outcomeCategories.push({
        index: i,
        name: event.outcomes[i],
        categoryTxid,
        categoryHex,
      });

      // Minting NFT output (coordinator keeps for future minting)
      tx = tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: categoryTxid,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      });

      // Token output to buyer (if order exists for this outcome)
      if (order && order.amount) {
        const recipientAddress = order.tokenAddress || coordinator.tokenAddress;

        tx = tx.addOutput({
          to: toTokenAddress(recipientAddress),
          amount: 1000n,
          token: {
            category: categoryTxid,
            amount: BigInt(order.amount),
          },
        });
      }
    }

    // Change output (no collateral in contract under escrow model - just dust for outputs)
    const inputTotal = preGenesisUtxos.reduce((s, u) => s + u.satoshis, 0n) + fundingTotal;
    const outputCount = BigInt(1 + event.outcomes.length * 2); // state + (minting + tokens) per outcome
    const changeAmount = inputTotal - (outputCount * 1000n) - 10000n - 5000n; // 10000n for state NFT

    if (changeAmount > 546n) {
      tx = tx.addOutput({ to: coordinator.address, amount: changeAmount });
    }

    // Build and broadcast
    const txHex = await tx.build();
    const genesisTxid = await provider.sendRawTransaction(txHex);

    console.log(`  Genesis TX: ${genesisTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);

    // Update database
    const marketActivations = event.marketIds?.map((marketId, i) => ({
      marketId,
      yesCategory: outcomeCategories[i].categoryHex,
      noCategory: outcomeCategories[i].categoryHex,
      yesPrice: 1.0 / event.outcomes.length, // Default equal probability
      noPrice: 1 - (1.0 / event.outcomes.length),
    })) || [];

    await dbActivateEvent(id, contract.address, marketActivations);

    // Update registry
    event.status = 'active';
    event.contractAddress = contract.address;
    event.tokenAddress = contract.tokenAddress;
    event.outcomeCategories = outcomeCategories;
    event.activatedAt = new Date().toISOString();
    event.genesisTxid = genesisTxid;
    event.totalCollateral = totalMusdCollateral.toString();

    eventRegistry.set(id, event);

    console.log(`[Coordinator] Event activated successfully`);

    return c.json({
      success: true,
      event,
      genesisTxid,
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${genesisTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Event activation failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Resolve a multi-outcome event
 *
 * POST /events/:id/resolve
 * Body: { winningOutcome, oracleSignature? }
 *
 * If oracleSignature is not provided, the coordinator signs with the oracle key
 * (for testing purposes only)
 */
eventRoutes.post('/:id/resolve', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { winningOutcome } = body;

    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }

    if (event.status !== 'active') {
      return c.json({ error: 'Event must be active to resolve' }, 400);
    }

    if (typeof winningOutcome !== 'number' || winningOutcome < 0 || winningOutcome >= event.outcomes.length) {
      return c.json({
        error: 'Invalid winningOutcome',
        validRange: `0 to ${event.outcomes.length - 1}`,
        outcomes: event.outcomes,
      }, 400);
    }

    console.log(`\n[Coordinator] Resolving event: ${event.name}`);
    console.log(`  Winning outcome: ${winningOutcome} - "${event.outcomes[winningOutcome]}"`);

    // Get current block height
    const blockHeight = await provider.getBlockHeight();

    // Build oracle message: eventId (32) + blockHeight (4) + winningOutcome (1)
    const eventIdBytes = new TextEncoder().encode(id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));

    const blockHeightBytes = new Uint8Array(4);
    new DataView(blockHeightBytes.buffer).setUint32(0, blockHeight, true);

    const oracleMessage = new Uint8Array([
      ...eventIdPadded,
      ...blockHeightBytes,
      winningOutcome,
    ]);

    // Sign with oracle key (in production, this would come from external oracle)
    const { signData } = await import('../../../scripts/common.js');
    const oracleSignature = signData(oracle.privateKey, oracleMessage);

    // Get contract state UTXO
    const contractUtxos = await provider.getUtxos(event.tokenAddress!);
    const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');

    if (!stateUtxo) {
      return c.json({ error: 'Contract state UTXO not found' }, 500);
    }

    // Get winning category
    const winningCategory = event.outcomeCategories![winningOutcome];
    const winningCategoryBytes = hexToBin(winningCategory.categoryHex);

    // Build resolved state
    const resolvedState = new Uint8Array(38);
    resolvedState[0] = 0x01; // resolved
    resolvedState[1] = winningOutcome;
    resolvedState.set(blockHeightBytes, 2);
    resolvedState.set(winningCategoryBytes.slice(0, 32), 6);

    // Create contract instance (with MUSD category)
    const musdCategoryBytes = getMusdCategoryBytes();
    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );

    // Build resolution transaction
    // IMPORTANT: Must set locktime to blockHeight because contract requires tx.time >= blockHeight
    const tx = new TransactionBuilder({ provider })
      .setLocktime(blockHeight)
      .addInput(stateUtxo, contract.unlock.resolve(
        oracleSignature,
        oracleMessage,
        winningCategoryBytes,
      ))
      .addOutput({
        to: event.tokenAddress!,
        amount: stateUtxo.satoshis - 1000n,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: {
            capability: 'mutable',
            commitment: Buffer.from(resolvedState).toString('hex'),
          },
        },
      });

    const txHex = await tx.build();
    const resolutionTxid = await provider.sendRawTransaction(txHex);

    console.log(`  Resolution TX: ${resolutionTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${resolutionTxid}`);

    // Update database
    await dbResolveEvent(id, winningOutcome, resolutionTxid);

    // Update registry
    event.status = 'resolved';
    event.winningOutcome = winningOutcome;
    event.resolvedAt = new Date().toISOString();
    event.resolutionTxid = resolutionTxid;

    eventRegistry.set(id, event);

    console.log(`[Coordinator] Event resolved successfully`);

    return c.json({
      success: true,
      event,
      winningOutcome,
      winningOutcomeName: event.outcomes[winningOutcome],
      resolutionTxid,
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${resolutionTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Event resolution failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Redeem winning tokens for a resolved multi-outcome event
 *
 * POST /events/:id/redeem
 * Body: {
 *   userAddress: string,        // User's BCH address (for return dust)
 *   userTokenAddress: string,   // User's token address (for MUSD payout)
 *   tokenUtxoTxid: string,      // TXID of user's winning token UTXO
 *   tokenUtxoVout: number,      // Vout of user's winning token UTXO
 *   amount: string              // Amount of tokens to redeem (equals MUSD payout)
 * }
 */
eventRoutes.post('/:id/redeem', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { userAddress, userTokenAddress, tokenUtxoTxid, tokenUtxoVout, amount } = body;

    const event = eventRegistry.get(id);
    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }

    if (event.status !== 'resolved') {
      return c.json({
        error: 'Event must be resolved before redemption',
        currentStatus: event.status,
      }, 400);
    }

    if (!userAddress || !userTokenAddress || !tokenUtxoTxid || tokenUtxoVout === undefined || !amount) {
      return c.json({
        error: 'Missing required fields',
        required: ['userAddress', 'userTokenAddress', 'tokenUtxoTxid', 'tokenUtxoVout', 'amount'],
      }, 400);
    }

    console.log(`\n[Coordinator] Processing event redemption for event: ${event.name}`);
    console.log(`  Winning outcome: ${event.winningOutcome} (${event.outcomes[event.winningOutcome!]})`);
    console.log(`  Amount: ${amount} tokens`);

    // Find the winning category
    const winningOutcome = event.outcomeCategories?.find(oc => oc.index === event.winningOutcome);
    if (!winningOutcome) {
      return c.json({ error: 'Winning outcome category not found' }, 500);
    }

    // Verify the user's token UTXO contains winning tokens
    const utxos = await provider.getUtxos(userTokenAddress);
    const tokenUtxo = utxos.find(u =>
      u.txid === tokenUtxoTxid &&
      u.vout === tokenUtxoVout &&
      u.token?.category === winningOutcome.categoryTxid &&
      BigInt(u.token?.amount || 0) >= BigInt(amount)
    );

    if (!tokenUtxo) {
      return c.json({
        error: 'Invalid token UTXO',
        message: 'Could not find the specified UTXO with enough winning tokens',
        expectedCategory: winningOutcome.categoryTxid,
      }, 400);
    }

    console.log(`  Token UTXO found: ${tokenUtxo.satoshis} sats, ${tokenUtxo.token?.amount} tokens`);

    // Get coordinator's MUSD balance for payout
    const coordinatorMusdUtxos = await provider.getUtxos(coordinator.tokenAddress);
    const musdUtxo = coordinatorMusdUtxos.find(u =>
      u.token?.category === MUSD_CATEGORY_TXID &&
      BigInt(u.token?.amount || 0) >= BigInt(amount)
    );

    if (!musdUtxo) {
      const totalMusd = coordinatorMusdUtxos
        .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
        .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
      return c.json({
        error: 'Insufficient MUSD balance',
        required: formatMusd(BigInt(amount)),
        available: formatMusd(totalMusd),
      }, 500);
    }

    // Get the contract state UTXO
    const contractUtxos = await provider.getUtxos(event.tokenAddress!);
    const stateUtxo = contractUtxos.find(u => u.token?.nft?.capability === 'mutable');
    if (!stateUtxo) {
      return c.json({ error: 'Contract state UTXO not found' }, 500);
    }

    // For demo purposes, determine which wallet holds the winning tokens
    // In production, the user would sign directly
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);

    let userWallet: typeof alice;
    if (aliceTokenUtxos.some(u => u.txid === tokenUtxoTxid && u.vout === tokenUtxoVout)) {
      userWallet = alice;
    } else if (bobTokenUtxos.some(u => u.txid === tokenUtxoTxid && u.vout === tokenUtxoVout)) {
      userWallet = bob;
    } else {
      return c.json({ error: 'Could not determine token owner for signing' }, 400);
    }

    console.log(`  Signer: ${userWallet === alice ? 'Alice' : 'Bob'}`);

    // Recreate the contract for redemption
    const musdCategoryBytes = getMusdCategoryBytes();
    const eventIdBytes = new TextEncoder().encode(event.id);
    const eventIdPadded = new Uint8Array(32);
    eventIdPadded.set(eventIdBytes.slice(0, 32));

    const contract = new Contract(
      MultiOutcomeMarketArtifact,
      [
        eventIdPadded,
        BigInt(event.outcomes.length),
        hexToBin(event.oraclePk),
        BigInt(event.minResolutionBlock),
        musdCategoryBytes,
      ],
      { provider },
    );

    const coordinatorSig = new SignatureTemplate(coordinator.privateKey);
    const userSig = new SignatureTemplate(userWallet.privateKey);

    // Get coordinator BCH for fees
    const coordinatorBchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = coordinatorBchUtxos.find(u => u.satoshis >= 5000n && !u.token);
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }

    // Build redemption transaction
    // Allow implicit token burn - winning tokens are intentionally burned when redeemed for MUSD
    const tx = new TransactionBuilder({ provider, allowImplicitFungibleTokenBurn: true })
      .addInput(stateUtxo, contract.unlock.redeem(BigInt(amount)))
      .addInput(tokenUtxo, userSig.unlockP2PKH())
      .addInput(musdUtxo, coordinatorSig.unlockP2PKH())
      .addInput(feeUtxo, coordinatorSig.unlockP2PKH()) // Fee UTXO
      // Output 0: Contract state (unchanged)
      .addOutput({
        to: event.tokenAddress!,
        amount: stateUtxo.satoshis,
        token: {
          category: stateUtxo.token!.category,
          amount: 0n,
          nft: stateUtxo.token!.nft,
        },
      })
      // Output 1: MUSD to user
      .addOutput({
        to: userTokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: BigInt(amount),
        },
      });

    // Handle remaining winning tokens (change back to user)
    const tokenChange = BigInt(tokenUtxo.token!.amount) - BigInt(amount);
    if (tokenChange > 0n) {
      tx.addOutput({
        to: userTokenAddress,
        amount: 800n,
        token: {
          category: winningOutcome.categoryTxid,
          amount: tokenChange,
        },
      });
    }

    // Handle MUSD change (back to coordinator)
    const musdChange = BigInt(musdUtxo.token!.amount) - BigInt(amount);
    if (musdChange > 0n) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: musdChange,
        },
      });
    }

    // Calculate fee (estimate ~2000 sats for this transaction size)
    const FEE = 2000n;

    // BCH change: fee UTXO + MUSD UTXO BCH - outputs dust - fee
    const outputDust = 800n + (tokenChange > 0n ? 800n : 0n) + (musdChange > 0n ? 800n : 0n);
    const bchChange = feeUtxo.satoshis + musdUtxo.satoshis - stateUtxo.satoshis - outputDust - FEE;
    if (bchChange > 546n) {
      tx.addOutput({ to: coordinator.address, amount: bchChange });
    }

    const txHex = await tx.build();
    const redeemTxid = await provider.sendRawTransaction(txHex);

    console.log(`[Coordinator] Event redemption successful!`);
    console.log(`  TX: ${redeemTxid}`);
    console.log(`  MUSD received: ${formatMusd(BigInt(amount))}`);

    return c.json({
      success: true,
      eventId: id,
      txid: redeemTxid,
      musdReceived: amount,
      explorerUrl: `https://chipnet.chaingraph.cash/tx/${redeemTxid}`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Event redemption failed:', error);
    return c.json({ error: error.message, stack: error.stack }, 500);
  }
});

/**
 * Get event probabilities
 *
 * GET /events/:id/probabilities
 */
eventRoutes.get('/:id/probabilities', async (c) => {
  try {
    const id = c.req.param('id');
    const event = eventRegistry.get(id);

    if (!event) {
      return c.json({ error: 'Event not found' }, 404);
    }

    if (event.status !== 'active') {
      return c.json({
        error: 'Event must be active to get probabilities',
        status: event.status,
      }, 400);
    }

    const probabilities = await getEventProbabilities(id);

    if (!probabilities) {
      return c.json({ error: 'Could not calculate probabilities' }, 500);
    }

    return c.json({
      eventId: id,
      eventName: event.name,
      ...probabilities,
    });

  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});
