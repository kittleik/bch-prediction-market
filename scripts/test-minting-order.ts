/**
 * Test Script: MintingOrder Covenant Flow
 * 
 * Tests the full MintingOrder covenant validation logic:
 * 1. Create a MintingOrder contract instance
 * 2. Lock MUSD in the covenant
 * 3. Submit order to orderbook with covenant proof
 * 4. Verify orderbook validates and accepts the order
 * 
 * Run with: npx ts-node scripts/test-minting-order.ts
 * 
 * Prerequisites:
 * - Coordinator running (npm run coordinator)
 * - Orderbook running (npm run orderbook)
 * - Test wallets funded with MUSD (npm run mint:tmusd)
 */

import { ElectrumNetworkProvider, Contract, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import { alice, bob } from './common.js';
import MintingOrderArtifact from '../artifacts/MintingOrder.json' with { type: 'json' };
import { MUSD_CATEGORY_TXID, getMusdCategoryBytes, formatMusd } from '../src/config/musd.js';

// =============================================================================
// Configuration
// =============================================================================

const ORDERBOOK_URL = 'http://localhost:3003';
const COORDINATOR_URL = 'http://localhost:3002';

// Scale constants
const TOKEN_SCALE = 100000n;  // 100,000 raw units = 1 share
const PRICE_SCALE = 100000000n;  // 100,000,000 = $1.00

// Test parameters
const TEST_SHARES = 10n;  // 10 shares
const TEST_PRICE = 60000000n;  // $0.60 per share (in PRICE_SCALE)

// =============================================================================
// Utility Functions
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function calculateMusdRequired(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // tokenAmount is in TOKEN_SCALE (100k = 1 share)
  // pricePerToken is in PRICE_SCALE (100M = $1.00)
  // Result should be in MUSD units (1M = $1.00)
  return (tokenAmount * pricePerToken) / PRICE_SCALE;
}

// =============================================================================
// Main Test
// =============================================================================

async function main() {
  console.log('='.repeat(60));
  console.log('MintingOrder Covenant Test');
  console.log('='.repeat(60));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Step 1: Check services are running
  console.log('\n[1/6] Checking services...');
  
  try {
    const coordResponse = await fetch(`${COORDINATOR_URL}/config`);
    if (!coordResponse.ok) throw new Error('Coordinator not responding');
    const coordConfig = await coordResponse.json();
    console.log(`  ✅ Coordinator running at ${COORDINATOR_URL}`);
    console.log(`     PKH: ${coordConfig.coordinatorPkh}`);
    
    const obResponse = await fetch(`${ORDERBOOK_URL}/health`);
    if (!obResponse.ok) throw new Error('Orderbook not responding');
    console.log(`  ✅ Orderbook running at ${ORDERBOOK_URL}`);
  } catch (err: any) {
    console.error(`  ❌ Service check failed: ${err.message}`);
    console.log('\nMake sure to start:');
    console.log('  npm run coordinator  (Terminal 1)');
    console.log('  npm run orderbook    (Terminal 2)');
    process.exit(1);
  }
  
  // Step 2: Get coordinator PKH
  console.log('\n[2/6] Getting coordinator config...');
  
  const configResponse = await fetch(`${COORDINATOR_URL}/config`);
  const config = await configResponse.json();
  const coordinatorPkh = hexToBin(config.coordinatorPkh);
  console.log(`  Coordinator PKH: ${config.coordinatorPkh}`);
  console.log(`  MUSD Category: ${config.musdCategory}`);
  
  // Step 3: Create or get test market
  console.log('\n[3/6] Setting up test market...');
  
  const testMarketId = `test_minting_order_${Date.now()}`;
  
  // Register pending market
  const registerResponse = await fetch(`${COORDINATOR_URL}/markets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'MintingOrder Test Market',
      oraclePkHex: binToHex(alice.publicKey), // Use alice as oracle for test
    }),
  });
  
  if (!registerResponse.ok) {
    const err = await registerResponse.json();
    throw new Error(`Failed to register market: ${err.error || err.message}`);
  }
  
  const marketData = await registerResponse.json();
  const marketId = marketData.market.id;
  console.log(`  ✅ Created test market: ${marketId}`);
  
  // Register with orderbook
  try {
    const obRegisterResponse = await fetch(`${ORDERBOOK_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        marketId,
        status: 'pending',
      }),
    });
    
    if (!obRegisterResponse.ok) {
      const errText = await obRegisterResponse.text();
      let errMsg = errText;
      try {
        const errJson = JSON.parse(errText);
        errMsg = errJson.error || errJson.message || errText;
      } catch {}
      // Don't fail if market already exists
      if (errMsg.includes('already') || obRegisterResponse.status === 409) {
        console.log(`  ⚠️ Market may already exist in orderbook, continuing...`);
      } else {
        console.log(`  ⚠️ Orderbook registration returned ${obRegisterResponse.status}: ${errMsg || 'empty response'}`);
        console.log(`  Continuing anyway (orderbook may auto-register on first order)...`);
      }
    } else {
      // Handle potentially empty response
      const obRegisterText = await obRegisterResponse.text();
      if (obRegisterText) {
        const obRegisterResult = JSON.parse(obRegisterText);
        console.log(`  ✅ Registered with orderbook: ${obRegisterResult.marketId || marketId}`);
      } else {
        console.log(`  ✅ Registered with orderbook`);
      }
    }
  } catch (err: any) {
    console.log(`  ⚠️ Orderbook registration error: ${err.message}`);
    console.log(`  Continuing anyway...`);
  }
  
  // Step 4: Create MintingOrder covenant and lock MUSD
  console.log('\n[4/6] Creating MintingOrder covenant...');
  
  const tokenAmount = TEST_SHARES * TOKEN_SCALE;  // Convert shares to raw units
  const musdRequired = calculateMusdRequired(tokenAmount, TEST_PRICE);
  
  console.log(`  Order: ${TEST_SHARES} shares @ $${Number(TEST_PRICE) / 100000000}`);
  console.log(`  Token amount: ${tokenAmount} raw units`);
  console.log(`  MUSD required: ${formatMusd(musdRequired)} MUSD`);
  
  // Get alice's MUSD UTXOs
  const aliceMusdUtxos = await provider.getUtxos(alice.tokenAddress);
  const musdUtxo = aliceMusdUtxos.find(u => 
    u.token?.category === MUSD_CATEGORY_TXID && 
    u.token.amount >= musdRequired
  );
  
  if (!musdUtxo) {
    console.error(`  ❌ Alice needs at least ${formatMusd(musdRequired)} MUSD`);
    console.log(`     Run: npm run mint:tmusd`);
    process.exit(1);
  }
  
  console.log(`  Alice has ${formatMusd(musdUtxo.token!.amount)} MUSD available`);
  
  // Create MintingOrder contract
  const makerPkh = hash160(alice.publicKey);
  const makerTokenPkh = makerPkh;
  const musdCategoryBytes = getMusdCategoryBytes();
  
  const mintingOrderContract = new Contract(
    MintingOrderArtifact,
    [makerPkh, coordinatorPkh, TEST_PRICE, makerTokenPkh, musdCategoryBytes],
    { provider },
  );
  
  console.log(`  Covenant address: ${mintingOrderContract.tokenAddress}`);
  
  // Build lock transaction
  console.log('\n[5/6] Locking MUSD in covenant...');
  
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Get BCH for fees
  const aliceBchUtxos = await provider.getUtxos(alice.address);
  const bchUtxo = aliceBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  
  if (!bchUtxo) {
    console.error(`  ❌ Alice needs BCH for fees`);
    process.exit(1);
  }
  
  const lockTx = new TransactionBuilder({ provider })
    .addInput(musdUtxo, sigTemplate.unlockP2PKH())
    .addInput(bchUtxo, sigTemplate.unlockP2PKH())
    // Output 0: MUSD to covenant
    .addOutput({
      to: mintingOrderContract.tokenAddress,
      amount: 1000n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: musdRequired,
      },
    });
  
  // Return excess MUSD
  const excessMusd = musdUtxo.token!.amount - musdRequired;
  if (excessMusd > 0n) {
    lockTx.addOutput({
      to: alice.tokenAddress,
      amount: 800n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: excessMusd,
      },
    });
  }
  
  // BCH change
  const bchChange = musdUtxo.satoshis + bchUtxo.satoshis - 1000n - (excessMusd > 0n ? 800n : 0n) - 500n;
  if (bchChange > 546n) {
    lockTx.addOutput({
      to: alice.address,
      amount: bchChange,
    });
  }
  
  const lockResult = await lockTx.send();
  const lockTxid = typeof lockResult === 'string' ? lockResult : lockResult.txid;
  const lockVout = 0;
  
  console.log(`  ✅ MUSD locked in covenant`);
  console.log(`     TX: ${lockTxid}`);
  console.log(`     Vout: ${lockVout}`);
  
  // Wait for propagation
  console.log('  Waiting for propagation...');
  await sleep(3000);
  
  // Verify UTXO exists
  const covenantUtxos = await provider.getUtxos(mintingOrderContract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo) {
    console.error(`  ❌ Covenant UTXO not found after lock!`);
    process.exit(1);
  }
  
  console.log(`  ✅ Covenant UTXO verified on-chain`);
  console.log(`     MUSD: ${formatMusd(covenantUtxo.token!.amount)}`);
  
  // Step 6: Submit order to orderbook with covenant proof
  console.log('\n[6/6] Submitting order to orderbook...');
  
  const orderPayload = {
    marketId,
    side: 1,  // OrderSide.Buy = 1
    tokenType: 'YES',  // Must be uppercase to match OrderTokenType.YES
    amount: tokenAmount.toString(),
    price: TEST_PRICE.toString(),
    expiry: Math.floor(Date.now() / 1000) + 3600, // 1 hour
    nonce: Date.now().toString(),
    makerPk: binToHex(alice.publicKey),
    maker: alice.address,
    signature: 'placeholder', // Would be real signature in production
    // MintingOrder covenant proof
    lockTxid,
    lockVout,
    covenantAddress: mintingOrderContract.tokenAddress,
  };
  
  console.log('  Order payload:', JSON.stringify(orderPayload, null, 2));
  
  const submitResponse = await fetch(`${ORDERBOOK_URL}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(orderPayload),
  });
  
  // Parse response safely
  const submitText = await submitResponse.text();
  let submitResult: any = {};
  if (submitText) {
    try {
      submitResult = JSON.parse(submitText);
    } catch {
      submitResult = { rawResponse: submitText };
    }
  }
  
  if (submitResponse.ok) {
    console.log(`  ✅ Order accepted by orderbook!`);
    console.log(`     Order ID: ${submitResult.orderId || 'unknown'}`);
    if (submitResult.message) {
      console.log(`     Message: ${submitResult.message}`);
    }
  } else {
    console.log(`  ❌ Order rejected (HTTP ${submitResponse.status})`);
    console.log(`  Response:`, submitResult);
    
    if (submitResult.code === 'MINTING_ORDER_REQUIRED') {
      console.log('\n  ⚠️  REQUIRE_MINTING_ORDER_COVENANT is enabled but covenant was provided.');
      console.log('     This might mean validation is working but there\'s a bug.');
    } else if (submitResult.code === 'INVALID_MINTING_ORDER') {
      console.log('\n  ⚠️  Covenant validation failed:', submitResult.message);
    } else if (submitResult.code === 'COVENANT_REQUIRED') {
      console.log('\n  ⚠️  Covenant required but not properly detected.');
      console.log('     Check if lockTxid, lockVout, covenantAddress were sent.');
    } else {
      console.log('\n  ℹ️  Order rejected for other reason (not covenant-related)');
    }
  }
  
  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('Test Summary');
  console.log('='.repeat(60));
  console.log(`Market ID: ${marketId}`);
  console.log(`Lock TX: ${lockTxid}:${lockVout}`);
  console.log(`Covenant: ${mintingOrderContract.tokenAddress}`);
  console.log(`MUSD Locked: ${formatMusd(musdRequired)}`);
  console.log(`Order Status: ${submitResponse.ok ? '✅ Accepted' : '❌ Rejected'}`);
  
  if (submitResponse.ok) {
    console.log('\n🎉 MintingOrder covenant flow working!');
    console.log('\nNext steps:');
    console.log('1. Place a complementary NO order to trigger activation');
    console.log('2. Or cancel the order to reclaim MUSD');
  }
}

main().catch(console.error);

