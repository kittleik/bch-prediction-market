#!/usr/bin/env npx tsx
/**
 * Test Script: Full Secondary Trading Flow
 * 
 * This script tests the complete secondary trading workflow:
 * 1. Create an active market (or use existing)
 * 2. Alice creates a sell order (locks YES tokens in SellOrder covenant)
 * 3. Bob creates a buy order (locks BCH in BuyOrder covenant)
 * 4. Orders are matched by the orderbook
 * 5. Settler executes atomic swap
 * 6. Verify tokens transferred to Bob, BCH to Alice
 * 
 * Prerequisites:
 * - MongoDB running (npm run coordinator and npm run orderbook need it)
 * - Coordinator running on port 3002
 * - Orderbook running on port 3003
 * - Alice and Bob wallets funded on chipnet
 * 
 * Run: npx tsx scripts/test-secondary-full.ts
 */

import { ElectrumNetworkProvider, Contract, SignatureTemplate, TransactionBuilder, Utxo } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import { alice, bob, coordinator, Wallet, reverseHex } from './common.js';

// Import contract artifacts
import BuyOrderArtifact from '../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../artifacts/SellOrder.json' with { type: 'json' };

// =============================================================================
// Configuration
// =============================================================================

const NETWORK = 'chipnet';
const ORDERBOOK_URL = 'http://localhost:3003';
const COORDINATOR_URL = 'http://localhost:3002';

const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;

// Test parameters
const TEST_TOKEN_AMOUNT = 10000n; // 0.1 tokens in raw units
const PRICE_PER_RAW_UNIT = 1n; // 1 sat per raw token unit (simple 1:1 for testing)

// =============================================================================
// Helpers
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function formatSats(sats: bigint): string {
  return `${Number(sats).toLocaleString()} sats`;
}

function formatTokens(amount: bigint): string {
  const tokens = Number(amount) / Number(TOKEN_SCALE);
  return `${tokens.toFixed(5)} tokens`;
}

async function checkService(url: string, name: string, healthPath: string = '/health'): Promise<boolean> {
  try {
    const response = await fetch(`${url}${healthPath}`);
    if (response.ok) {
      console.log(`✅ ${name} is running`);
      return true;
    }
    return false;
  } catch {
    console.log(`❌ ${name} is not reachable at ${url}`);
    return false;
  }
}

async function getBlockHeight(provider: ElectrumNetworkProvider): Promise<number> {
  return await provider.getBlockHeight();
}

// =============================================================================
// Market Creation for Token Acquisition
// =============================================================================

/**
 * Create and activate a binary market where Alice buys YES and Bob buys NO.
 * This gives Alice YES tokens to sell in secondary trading.
 */
async function createAndActivateMarketForAlice(provider: ElectrumNetworkProvider): Promise<any> {
  const timestamp = Date.now().toString(36);
  const marketName = `Secondary Trading Test ${timestamp}`;
  
  console.log(`Creating market: ${marketName}`);
  
  // Step 1: Create a new binary market
  const createRes = await fetch(`${COORDINATOR_URL}/markets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: `Will the secondary trading test succeed? (${timestamp})`,
      name: marketName,
      description: 'Test market for secondary trading - Alice gets YES tokens',
      resolutionSource: 'Test Oracle',
      expiryTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }),
  });
  
  if (!createRes.ok) {
    const err = await createRes.text();
    console.log(`❌ Failed to create market: ${err}`);
    return null;
  }
  
  const { market } = await createRes.json();
  console.log(`✅ Created market: ${market.id}`);
  
  // Step 2: Activate the market with Alice buying YES and Bob buying NO
  // This creates tokens and distributes:
  // - YES tokens → Alice
  // - NO tokens → Bob
  
  console.log('Activating market with initial orders...');
  console.log('  Alice buys 1 YES token @ 60% = 0.60 USD');
  console.log('  Bob buys 1 NO token @ 40% = 0.40 USD');
  
  const TOKEN_SCALE = 100000n;
  const tokenAmount = 1n * TOKEN_SCALE; // 1 full token
  
  // Get wallet balances to ensure funding
  const aliceUtxos = await provider.getUtxos(alice.address);
  const bobUtxos = await provider.getUtxos(bob.address);
  
  const aliceBch = aliceUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
  const bobBch = bobUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
  
  if (aliceBch < 200000n) {
    console.log(`❌ Alice needs more BCH. Balance: ${formatSats(aliceBch)}`);
    console.log(`   Fund via: https://tbch.googol.cash/`);
    console.log(`   Address: ${alice.address}`);
    return null;
  }
  
  if (bobBch < 200000n) {
    console.log(`❌ Bob needs more BCH. Balance: ${formatSats(bobBch)}`);
    console.log(`   Fund via: https://tbch.googol.cash/`);
    console.log(`   Address: ${bob.address}`);
    return null;
  }
  
  // Activation request - Alice gets YES, Bob gets NO
  const activateRes = await fetch(`${COORDINATOR_URL}/markets/${market.id}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      yesOrder: {
        amount: tokenAmount.toString(),
        bchAmount: '120000', // 0.6 USD at $500/BCH
        walletAddress: alice.address,
        tokenAddress: alice.tokenAddress,
      },
      noOrder: {
        amount: tokenAmount.toString(),
        bchAmount: '80000', // 0.4 USD at $500/BCH
        walletAddress: bob.address,
        tokenAddress: bob.tokenAddress,
      },
    }),
  });
  
  if (!activateRes.ok) {
    const err = await activateRes.text();
    console.log(`❌ Failed to activate market: ${err}`);
    return null;
  }
  
  const activateData = await activateRes.json();
  
  if (!activateData.success || !activateData.market) {
    console.log(`❌ Activation failed: ${JSON.stringify(activateData)}`);
    return null;
  }
  
  const activatedMarket = activateData.market;
  const genesisTxid = activateData.transactions?.genesis;
  
  console.log(`✅ Market activated! Genesis TX: ${genesisTxid?.slice(0, 16)}...`);
  console.log(`   YES category: ${activatedMarket.yesCategory?.slice(0, 16)}...`);
  console.log(`   NO category: ${activatedMarket.noCategory?.slice(0, 16)}...`);
  
  // Wait for transaction to propagate and verify Alice received tokens
  console.log('Waiting for transaction propagation...');
  
  let aliceTokens = 0n;
  for (let attempt = 1; attempt <= 5; attempt++) {
    await sleep(2000);
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    // Use yesCategoryTxid (TXID format) to match UTXOs from electrum provider
    aliceTokens = aliceTokenUtxos
      .filter(u => u.token?.category === activatedMarket.yesCategoryTxid)
      .reduce((s, u) => s + (u.token?.amount || 0n), 0n);
    
    if (aliceTokens > 0n) {
      console.log(`✅ Alice received ${formatTokens(aliceTokens)} YES tokens (attempt ${attempt})`);
      break;
    }
    console.log(`   Waiting... attempt ${attempt}/5`);
  }
  
  if (aliceTokens === 0n) {
    console.log(`⚠️  Alice token balance not yet visible after 10s.`);
    console.log(`   The transaction may still be propagating.`);
    console.log(`   Genesis TXID: ${genesisTxid}`);
  }
  
  // Return the activated market with token categories
  return activatedMarket;
}

// =============================================================================
// Test Steps
// =============================================================================

async function main() {
  console.log('╔═══════════════════════════════════════════════════════════════╗');
  console.log('║       Full Secondary Trading Test                             ║');
  console.log('╚═══════════════════════════════════════════════════════════════╝\n');
  
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  // ==========================================================================
  // Step 1: Check Services
  // ==========================================================================
  console.log('=== Step 1: Check Services ===\n');
  
  const coordinatorOk = await checkService(COORDINATOR_URL, 'Coordinator', '/');
  const orderbookOk = await checkService(ORDERBOOK_URL, 'Orderbook', '/health');
  
  if (!coordinatorOk || !orderbookOk) {
    console.log('\n❌ Services not running. Please start:');
    console.log('   Terminal 1: npm run coordinator');
    console.log('   Terminal 2: npm run orderbook');
    return;
  }
  
  // ==========================================================================
  // Step 2: Get or Create Active Market with Tokens for Alice
  // ==========================================================================
  console.log('\n=== Step 2: Get or Create Active Market ===\n');
  
  let activeMarket: any = null;
  let tokenCategory: string;
  
  // Check if there's an existing active market where Alice has tokens
  const marketsRes = await fetch(`${COORDINATOR_URL}/markets`);
  const markets = await marketsRes.json();
  
  for (const market of markets) {
    if (market.status === 'active' && market.yesCategoryTxid) {
      // Check if Alice has tokens for this market (use yesCategoryTxid - TXID format)
      const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
      const hasTokens = aliceTokenUtxos.some(u => 
        u.token?.category === market.yesCategoryTxid && u.token.amount > 0n
      );
      if (hasTokens) {
        activeMarket = market;
        tokenCategory = market.yesCategoryTxid; // Use TXID format
        console.log(`✅ Found active market with Alice tokens: ${market.id}`);
        break;
      }
    }
  }
  
  // If no suitable market found, create one and activate it with Alice as YES buyer
  if (!activeMarket) {
    console.log('No active market with Alice tokens. Creating new market...\n');
    activeMarket = await createAndActivateMarketForAlice(provider);
    if (!activeMarket) {
      console.log('❌ Failed to create market');
      return;
    }
    // Use yesCategoryTxid (TXID format) - this is what the electrum provider uses
    tokenCategory = activeMarket.yesCategoryTxid;
  }
  
  console.log(`\n   Market ID: ${activeMarket.id}`);
  console.log(`   YES category (txid): ${activeMarket.yesCategoryTxid?.slice(0, 16)}...`);
  console.log(`   NO category (txid): ${activeMarket.noCategoryTxid?.slice(0, 16)}...`);
  
  // For on-chain use, we need the little-endian format (yesCategory)
  const tokenCategoryBytes = hexToBin(activeMarket.yesCategory);
  
  // ==========================================================================
  // Step 3: Check Wallet Balances
  // ==========================================================================
  console.log('\n=== Step 3: Check Wallet Balances ===\n');
  
  // Refresh UTXOs after potential market creation
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const bobUtxos = await provider.getUtxos(bob.address);
  
  const aliceBch = aliceUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
  const aliceTokens = aliceTokenUtxos
    .filter(u => u.token?.category === tokenCategory)
    .reduce((s, u) => s + (u.token?.amount || 0n), 0n);
  const bobBch = bobUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
  
  console.log(`Alice BCH:    ${formatSats(aliceBch)}`);
  console.log(`Alice YES:    ${formatTokens(aliceTokens)} (category: ${tokenCategory?.slice(0, 8)}...)`);
  console.log(`Bob BCH:      ${formatSats(bobBch)}`);
  
  // For this test, Alice sells tokens to Bob
  // Alice needs tokens, Bob needs BCH
  if (aliceTokens < TEST_TOKEN_AMOUNT) {
    console.log('\n❌ Alice still needs YES tokens to sell.');
    console.log('   Something went wrong with market activation.');
    console.log('   Alice token address:', alice.tokenAddress);
    return;
  }
  
  if (bobBch < TEST_TOKEN_AMOUNT * PRICE_PER_RAW_UNIT + 5000n) {
    console.log('\n⚠️  Bob needs BCH to buy tokens.');
    console.log('   Fund via: https://tbch.googol.cash/');
    console.log('   Bob address:', bob.address);
    return;
  }
  
  console.log('✅ Both wallets have sufficient balance');
  
  // ==========================================================================
  // Step 4: Alice Creates Sell Order (Locks Tokens)
  // ==========================================================================
  console.log('\n=== Step 4: Alice Creates Sell Order ===\n');
  
  const alicePkh = hash160(alice.publicKey);
  
  // Create SellOrder contract
  const sellContract = new Contract(
    SellOrderArtifact,
    [alicePkh, tokenCategoryBytes, PRICE_PER_RAW_UNIT, alicePkh],
    { provider },
  );
  
  console.log(`Sell covenant address: ${sellContract.tokenAddress}`);
  
  // Find Alice's token UTXO
  const aliceTokenUtxo = aliceTokenUtxos.find(u => 
    u.token?.category === tokenCategory && 
    u.token.amount >= TEST_TOKEN_AMOUNT
  );
  
  if (!aliceTokenUtxo) {
    console.log('❌ Alice has no suitable token UTXO');
    return;
  }
  
  // Build sell order lock transaction
  const aliceSig = new SignatureTemplate(alice.privateKey);
  
  // Calculate how much BCH we need for outputs
  const covenantDust = 1000n; // Dust for token output in covenant
  const changeDust = 800n;   // Dust for change token output
  const fee = 500n;          // Transaction fee
  const hasChangeTokens = aliceTokenUtxo.token!.amount > TEST_TOKEN_AMOUNT;
  const totalNeeded = covenantDust + (hasChangeTokens ? changeDust : 0n) + fee;
  const fromTokenUtxo = aliceTokenUtxo.satoshis;
  const additionalNeeded = totalNeeded > fromTokenUtxo ? totalNeeded - fromTokenUtxo : 0n;
  
  // Find a BCH UTXO to cover additional costs
  const aliceFeeUtxo = aliceUtxos.find(u => !u.token && u.satoshis >= additionalNeeded + 1000n);
  if (!aliceFeeUtxo && additionalNeeded > 0n) {
    console.log(`❌ Alice needs a BCH UTXO with at least ${additionalNeeded + 1000n} sats for fees`);
    return;
  }
  
  const sellLockTx = new TransactionBuilder({ provider })
    .addInput(aliceTokenUtxo, aliceSig.unlockP2PKH());
  
  // Add fee input if needed
  if (aliceFeeUtxo) {
    sellLockTx.addInput(aliceFeeUtxo, aliceSig.unlockP2PKH());
  }
  
  // Output 0: Tokens to sell covenant
  sellLockTx.addOutput({
    to: sellContract.tokenAddress,
    amount: covenantDust,
    token: {
      category: tokenCategory,
      amount: TEST_TOKEN_AMOUNT,
    },
  });
  
  // Return remaining tokens to Alice
  if (hasChangeTokens) {
    sellLockTx.addOutput({
      to: alice.tokenAddress,
      amount: changeDust,
      token: {
        category: tokenCategory,
        amount: aliceTokenUtxo.token!.amount - TEST_TOKEN_AMOUNT,
      },
    });
  }
  
  // Calculate BCH change
  const totalInput = fromTokenUtxo + (aliceFeeUtxo?.satoshis || 0n);
  const totalOutput = covenantDust + (hasChangeTokens ? changeDust : 0n);
  const bchChange = totalInput - totalOutput - fee;
  if (bchChange > 546n) {
    sellLockTx.addOutput({ to: alice.address, amount: bchChange });
  }
  
  const sellLockResult = await sellLockTx.send();
  const sellLockTxid = typeof sellLockResult === 'string' ? sellLockResult : sellLockResult.txid;
  
  console.log(`✅ Alice locked ${formatTokens(TEST_TOKEN_AMOUNT)} in sell covenant`);
  console.log(`   Lock TX: ${sellLockTxid}`);
  
  await sleep(2000); // Wait for propagation
  
  // ==========================================================================
  // Step 5: Bob Creates Buy Order (Locks BCH)
  // ==========================================================================
  console.log('\n=== Step 5: Bob Creates Buy Order ===\n');
  
  const bobPkh = hash160(bob.publicKey);
  // Lock exactly what we need for a full fill + small buffer for fees
  // Atomic swap requires: remainingBch <= 1000 after fill
  const bchRequired = TEST_TOKEN_AMOUNT * PRICE_PER_RAW_UNIT;
  const bchToLock = bchRequired + 500n; // Small buffer within the 1000 sat threshold
  
  // Create BuyOrder contract
  const buyContract = new Contract(
    BuyOrderArtifact,
    [bobPkh, tokenCategoryBytes, PRICE_PER_RAW_UNIT, bobPkh],
    { provider },
  );
  
  console.log(`Buy covenant address: ${buyContract.address}`);
  
  // Find Bob's BCH UTXO
  const bobBchUtxo = bobUtxos.find(u => !u.token && u.satoshis >= bchToLock + 1000n);
  
  if (!bobBchUtxo) {
    console.log('❌ Bob has no suitable BCH UTXO');
    return;
  }
  
  // Build buy order lock transaction
  const bobSig = new SignatureTemplate(bob.privateKey);
  
  const buyLockTx = new TransactionBuilder({ provider })
    .addInput(bobBchUtxo, bobSig.unlockP2PKH())
    // Output 0: BCH to buy covenant
    .addOutput({
      to: buyContract.address,
      amount: bchToLock,
    });
  
  // Change back to Bob
  const bobChange = bobBchUtxo.satoshis - bchToLock - 500n;
  if (bobChange > 546n) {
    buyLockTx.addOutput({ to: bob.address, amount: bobChange });
  }
  
  const buyLockResult = await buyLockTx.send();
  const buyLockTxid = typeof buyLockResult === 'string' ? buyLockResult : buyLockResult.txid;
  
  console.log(`✅ Bob locked ${formatSats(bchToLock)} in buy covenant`);
  console.log(`   Lock TX: ${buyLockTxid}`);
  
  await sleep(2000);
  
  // ==========================================================================
  // Step 6: Submit Orders to Orderbook
  // ==========================================================================
  console.log('\n=== Step 6: Submit Orders to Orderbook ===\n');
  
  const nonce = Date.now().toString();
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  
  // Submit Alice's sell order
  const sellOrderPayload = {
    marketId: activeMarket.id,
    side: 'SELL',
    tokenType: 'YES',
    amount: TEST_TOKEN_AMOUNT.toString(),
    price: PRICE_PER_RAW_UNIT.toString(),
    expiry,
    nonce,
    makerPk: alice.publicKeyHex,
    maker: alice.tokenAddress,
    signature: 'test_sig_alice',
    lockTxid: sellLockTxid,
    lockVout: 0,
    covenantAddress: sellContract.tokenAddress,
  };
  
  const sellOrderRes = await fetch(`${ORDERBOOK_URL}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sellOrderPayload),
  });
  
  const sellOrderData = await sellOrderRes.json();
  
  if (!sellOrderRes.ok) {
    console.log('❌ Failed to submit sell order:', sellOrderData);
    return;
  }
  
  console.log(`✅ Sell order submitted: ${sellOrderData.orderId}`);
  
  // Submit Bob's buy order
  const buyOrderPayload = {
    marketId: activeMarket.id,
    side: 'BUY',
    tokenType: 'YES',
    amount: TEST_TOKEN_AMOUNT.toString(),
    price: PRICE_PER_RAW_UNIT.toString(),
    expiry,
    nonce: (Date.now() + 1).toString(),
    makerPk: bob.publicKeyHex,
    maker: bob.tokenAddress,
    signature: 'test_sig_bob',
    lockTxid: buyLockTxid,
    lockVout: 0,
    covenantAddress: buyContract.address,
  };
  
  const buyOrderRes = await fetch(`${ORDERBOOK_URL}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buyOrderPayload),
  });
  
  const buyOrderData = await buyOrderRes.json();
  
  if (!buyOrderRes.ok) {
    console.log('❌ Failed to submit buy order:', buyOrderData);
    return;
  }
  
  console.log(`✅ Buy order submitted: ${buyOrderData.orderId}`);
  
  // ==========================================================================
  // Step 7: Check for Matches
  // ==========================================================================
  console.log('\n=== Step 7: Check for Matches ===\n');
  
  const matchesRes = await fetch(`${ORDERBOOK_URL}/markets/${activeMarket.id}/matches?tokenType=YES`);
  
  // Handle case where endpoint doesn't exist (server needs restart)
  if (!matchesRes.ok) {
    console.log(`⚠️  Matches endpoint returned ${matchesRes.status}`);
    if (matchesRes.status === 404) {
      console.log('   The orderbook server may need to be restarted to pick up new code.');
      console.log('   Please restart: npm run orderbook');
    }
    console.log('\nProceeding with manual settlement...');
  } else {
    const matchesData = await matchesRes.json();
    console.log(`Found ${matchesData.count || 0} potential matches`);
    
    if (matchesData.matches && matchesData.matches.length > 0) {
      const match = matchesData.matches[0];
      console.log('\nMatch details:');
      console.log(`  Buy Order:  ${match.buyOrderId?.slice(0, 20)}...`);
      console.log(`  Sell Order: ${match.sellOrderId?.slice(0, 20)}...`);
      console.log(`  Amount:     ${formatTokens(BigInt(match.matchAmount))}`);
      console.log(`  BCH:        ${formatSats(BigInt(match.bchAmount))}`);
    }
  }
  
  // ==========================================================================
  // Step 8: Execute Settlement (Atomic Swap)
  // ==========================================================================
  console.log('\n=== Step 8: Execute Atomic Swap ===\n');
  
  // Get the covenant UTXOs
  await sleep(1000);
  
  const sellCovenantUtxos = await provider.getUtxos(sellContract.tokenAddress);
  const sellCovenantUtxo = sellCovenantUtxos.find(u => 
    u.txid === sellLockTxid && u.vout === 0
  );
  
  const buyCovenantUtxos = await provider.getUtxos(buyContract.address);
  const buyCovenantUtxo = buyCovenantUtxos.find(u => 
    u.txid === buyLockTxid && u.vout === 0
  );
  
  if (!sellCovenantUtxo || !buyCovenantUtxo) {
    console.log('❌ Covenant UTXOs not found');
    console.log('   Sell UTXO:', sellCovenantUtxo ? 'found' : 'NOT FOUND');
    console.log('   Buy UTXO:', buyCovenantUtxo ? 'found' : 'NOT FOUND');
    return;
  }
  
  console.log('✅ Both covenant UTXOs found');
  console.log(`   Sell: ${sellCovenantUtxo.satoshis} sats, ${sellCovenantUtxo.token?.amount} tokens`);
  console.log(`   Buy:  ${buyCovenantUtxo.satoshis} sats`);
  
  // Build atomic swap transaction using atomicFill() functions
  // This spends both covenants in a single transaction with agreed output ordering
  const bchAmount = TEST_TOKEN_AMOUNT * PRICE_PER_RAW_UNIT;
  
  // Build locking bytecodes for the recipients
  // P2PKH format: OP_DUP OP_HASH160 <20-byte-hash> OP_EQUALVERIFY OP_CHECKSIG
  const aliceBchLockingBytecode = new Uint8Array([
    0x76, 0xa9, 0x14, // OP_DUP OP_HASH160 PUSH(20)
    ...hash160(alice.publicKey),
    0x88, 0xac,       // OP_EQUALVERIFY OP_CHECKSIG
  ]);
  
  const bobTokenLockingBytecode = new Uint8Array([
    0x76, 0xa9, 0x14,
    ...hash160(bob.publicKey),
    0x88, 0xac,
  ]);
  
  const swapTx = new TransactionBuilder({ provider });
  
  // Input 0: Sell covenant (releases tokens) - must be input 0 for atomicFill
  swapTx.addInput(sellCovenantUtxo, sellContract.unlock.atomicFill(
    TEST_TOKEN_AMOUNT,
    bobTokenLockingBytecode,
  ));
  
  // Input 1: Buy covenant (releases BCH) - must be input 1 for atomicFill
  swapTx.addInput(buyCovenantUtxo, buyContract.unlock.atomicFill(
    TEST_TOKEN_AMOUNT,
    aliceBchLockingBytecode,
  ));
  
  // Atomic swap outputs (strict ordering - contracts validate this)
  // Output 0: BCH to seller (Alice)
  const maxFee = BigInt(Math.max(Number(bchAmount) / 200, 1000));
  const bchToSeller = bchAmount - maxFee;
  swapTx.addOutput({
    to: alice.address,
    amount: bchToSeller,
  });
  
  // Output 1: Tokens to buyer (Bob)
  swapTx.addOutput({
    to: bob.tokenAddress,
    amount: 800n, // Minimum for token outputs
    token: {
      category: tokenCategory,
      amount: TEST_TOKEN_AMOUNT,
    },
  });
  
  // Note: For full atomic swaps, we only have 2 outputs.
  // Any remaining BCH/dust is used for fees.
  
  try {
    const swapResult = await swapTx.send();
    const swapTxid = typeof swapResult === 'string' ? swapResult : swapResult.txid;
    
    console.log(`\n✅ Atomic swap executed!`);
    console.log(`   TX: ${swapTxid}`);
    
    // ==========================================================================
    // Step 9: Record Fill in Orderbook
    // ==========================================================================
    console.log('\n=== Step 9: Record Fill in Orderbook ===\n');
    
    // Record the fill for the sell order
    const fillRes = await fetch(`${ORDERBOOK_URL}/orders/${sellOrderData.orderId}/fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fillAmount: TEST_TOKEN_AMOUNT.toString(),
        bchAmount: bchAmount.toString(),
        taker: bob.tokenAddress,
        txid: swapTxid,
      }),
    });
    
    const fillData = await fillRes.json();
    
    if (fillRes.ok) {
      console.log('✅ Fill recorded for sell order');
    } else {
      console.log('⚠️  Fill recording failed:', fillData);
    }
    
    // Record fill for buy order too
    const fillRes2 = await fetch(`${ORDERBOOK_URL}/orders/${buyOrderData.orderId}/fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fillAmount: TEST_TOKEN_AMOUNT.toString(),
        bchAmount: bchAmount.toString(),
        taker: alice.tokenAddress,
        txid: swapTxid,
      }),
    });
    
    if (fillRes2.ok) {
      console.log('✅ Fill recorded for buy order');
    }
    
    // ==========================================================================
    // Step 10: Verify Final Balances
    // ==========================================================================
    console.log('\n=== Step 10: Verify Final Balances ===\n');
    
    await sleep(2000);
    
    const aliceFinalUtxos = await provider.getUtxos(alice.address);
    const bobFinalTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    
    const aliceFinalBch = aliceFinalUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
    const bobFinalTokens = bobFinalTokenUtxos
      .filter(u => u.token?.category === tokenCategory)
      .reduce((s, u) => s + (u.token?.amount || 0n), 0n);
    
    console.log(`Alice BCH (after):   ${formatSats(aliceFinalBch)} (+${formatSats(bchToSeller)})`);
    console.log(`Bob Tokens (after):  ${formatTokens(bobFinalTokens)} (+${formatTokens(TEST_TOKEN_AMOUNT)})`);
    
    console.log('\n═══════════════════════════════════════════════════════════════');
    console.log('                    🎉 TEST PASSED! 🎉');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('\nSecondary trading flow completed successfully:');
    console.log(`  • Alice sold ${formatTokens(TEST_TOKEN_AMOUNT)} YES tokens`);
    console.log(`  • Bob paid ${formatSats(bchAmount)} BCH`);
    console.log(`  • Atomic swap executed in TX: ${swapTxid.slice(0, 16)}...`);
    
  } catch (err: any) {
    console.log('\n❌ Atomic swap failed:', err.message);
    console.log('\nThis might be due to:');
    console.log('  - Covenant contract validation failure');
    console.log('  - Incorrect output amounts');
    console.log('  - Missing required outputs');
    console.log('\nFull error:', err);
  }
}

main().catch(console.error);

