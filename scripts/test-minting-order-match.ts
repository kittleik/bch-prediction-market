/**
 * Test Script: MintingOrder Complementary Match
 * 
 * Tests that placing complementary YES + NO orders triggers market activation:
 * 1. Uses existing market with YES buy order at $0.60
 * 2. Places NO buy order at $0.40 using Bob's wallet
 * 3. Verifies market activation is triggered
 * 
 * Run with: npx tsx scripts/test-minting-order-match.ts [marketId]
 * 
 * Prerequisites:
 * - Coordinator running (npm run coordinator)
 * - Orderbook running (npm run orderbook)
 * - Test wallets funded with MUSD (npm run mint:tmusd)
 * - Existing YES order in a pending market (run test-minting-order.ts first)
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

// Test parameters - complementary to the YES order
const TEST_SHARES = 10n;  // 10 shares (same as YES order)
const NO_PRICE = 40000000n;  // $0.40 per share (complementary to $0.60)

// =============================================================================
// Utility Functions
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function calculateMusdRequired(tokenAmount: bigint, pricePerToken: bigint): bigint {
  return (tokenAmount * pricePerToken) / PRICE_SCALE;
}

// =============================================================================
// Main Test
// =============================================================================

async function main() {
  console.log('='.repeat(60));
  console.log('MintingOrder Complementary Match Test');
  console.log('='.repeat(60));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Get market ID from command line or find one with a YES order
  let marketId = process.argv[2];
  
  // Step 1: Check services and get coordinator config
  console.log('\n[1/7] Checking services...');
  
  let coordinatorPkh: Uint8Array;
  try {
    const coordResponse = await fetch(`${COORDINATOR_URL}/config`);
    if (!coordResponse.ok) throw new Error('Coordinator not responding');
    const coordConfig = await coordResponse.json();
    coordinatorPkh = hexToBin(coordConfig.coordinatorPkh);
    console.log(`  ✅ Coordinator running at ${COORDINATOR_URL}`);
    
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
  
  // Step 2: Find a market with a YES order if not provided
  console.log('\n[2/7] Finding market with YES order...');
  
  if (!marketId) {
    // Query orderbook for pending markets with YES orders
    const marketsResponse = await fetch(`${ORDERBOOK_URL}/markets`);
    if (marketsResponse.ok) {
      const markets = await marketsResponse.json();
      
      // Look for a pending market with YES orders
      for (const market of markets) {
        if (market.status === 'pending') {
          const obResponse = await fetch(`${ORDERBOOK_URL}/markets/${market.marketId}/orderbook/YES`);
          if (obResponse.ok) {
            const orderbook = await obResponse.json();
            if (orderbook.bids && orderbook.bids.length > 0) {
              marketId = market.marketId;
              console.log(`  Found market with YES order: ${marketId}`);
              console.log(`  YES bid: ${orderbook.bids[0].amount} shares @ $${orderbook.bids[0].price / 100000000}`);
              break;
            }
          }
        }
      }
    }
  }
  
  if (!marketId) {
    console.error(`  ❌ No market ID provided and no pending market with YES orders found`);
    console.log('\n  First run: npx tsx scripts/test-minting-order.ts');
    console.log('  Then run: npx tsx scripts/test-minting-order-match.ts <marketId>');
    process.exit(1);
  }
  
  console.log(`  Using market: ${marketId}`);
  
  // Step 3: Check existing YES order
  console.log('\n[3/7] Checking existing YES order...');
  
  const yesObResponse = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/orderbook/YES`);
  if (!yesObResponse.ok) {
    console.error(`  ❌ Failed to get YES orderbook`);
    process.exit(1);
  }
  
  const yesOrderbook = await yesObResponse.json();
  
  // For pending markets, orders are in 'orders' array, not 'bids'
  // For active markets, they're in 'bids' array
  let yesBuyOrders = yesOrderbook.bids || [];
  
  // Check pending market format
  if (yesOrderbook.status === 'pending' && yesOrderbook.orders) {
    yesBuyOrders = yesOrderbook.orders.filter((o: any) => o.side === 'BUY');
  }
  
  if (yesBuyOrders.length === 0) {
    console.error(`  ❌ No YES buy orders found in market ${marketId}`);
    console.log(`  Orderbook response:`, JSON.stringify(yesOrderbook, null, 2));
    console.log(`\n  The orderbook may have been restarted. Re-run the first test:`);
    console.log(`  npx tsx scripts/test-minting-order.ts`);
    process.exit(1);
  }
  
  const yesBid = yesBuyOrders[0];
  console.log(`  YES buy order found:`);
  console.log(`    Amount: ${yesBid.amount} raw units (${Number(yesBid.amount) / 100000} shares)`);
  console.log(`    Price: $${yesBid.price / 100000000}`);
  
  // Calculate complementary NO price
  const yesPrice = BigInt(yesBid.price);
  const complementaryNoPrice = PRICE_SCALE - yesPrice;
  console.log(`  Complementary NO price: $${Number(complementaryNoPrice) / 100000000}`);
  
  // Step 4: Create MintingOrder covenant for NO order
  console.log('\n[4/7] Creating MintingOrder covenant for NO order...');
  
  const tokenAmount = BigInt(yesBid.amount);  // Match the YES order amount
  const musdRequired = calculateMusdRequired(tokenAmount, complementaryNoPrice);
  
  console.log(`  NO Order: ${Number(tokenAmount) / 100000} shares @ $${Number(complementaryNoPrice) / 100000000}`);
  console.log(`  MUSD required: ${formatMusd(musdRequired)} MUSD`);
  
  // Get Bob's MUSD UTXOs
  const bobMusdUtxos = await provider.getUtxos(bob.tokenAddress);
  const musdUtxo = bobMusdUtxos.find(u => 
    u.token?.category === MUSD_CATEGORY_TXID && 
    u.token.amount >= musdRequired
  );
  
  if (!musdUtxo) {
    console.error(`  ❌ Bob needs at least ${formatMusd(musdRequired)} MUSD`);
    console.log(`     Run: npm run mint:tmusd`);
    process.exit(1);
  }
  
  console.log(`  Bob has ${formatMusd(musdUtxo.token!.amount)} MUSD available`);
  
  // Create MintingOrder contract for Bob
  const makerPkh = hash160(bob.publicKey);
  const makerTokenPkh = makerPkh;
  const musdCategoryBytes = getMusdCategoryBytes();
  
  const mintingOrderContract = new Contract(
    MintingOrderArtifact,
    [makerPkh, coordinatorPkh, complementaryNoPrice, makerTokenPkh, musdCategoryBytes],
    { provider },
  );
  
  console.log(`  Covenant address: ${mintingOrderContract.tokenAddress}`);
  
  // Step 5: Lock MUSD in covenant
  console.log('\n[5/7] Locking Bob\'s MUSD in covenant...');
  
  const sigTemplate = new SignatureTemplate(bob.privateKey);
  
  // Get BCH for fees
  const bobBchUtxos = await provider.getUtxos(bob.address);
  const bchUtxo = bobBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  
  if (!bchUtxo) {
    console.error(`  ❌ Bob needs BCH for fees`);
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
      to: bob.tokenAddress,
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
      to: bob.address,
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
  
  // Step 6: Submit NO order to orderbook
  console.log('\n[6/7] Submitting NO order to orderbook...');
  
  const orderPayload = {
    marketId,
    side: 1,  // OrderSide.Buy = 1
    tokenType: 'NO',  // Must be uppercase to match OrderTokenType.NO
    amount: tokenAmount.toString(),
    price: complementaryNoPrice.toString(),
    expiry: Math.floor(Date.now() / 1000) + 3600,
    nonce: Date.now().toString(),
    makerPk: binToHex(bob.publicKey),
    maker: bob.address,
    signature: 'placeholder',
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
    console.log(`  ✅ NO order submitted!`);
    console.log(`     Order ID: ${submitResult.orderId || 'unknown'}`);
    if (submitResult.message) {
      console.log(`     Message: ${submitResult.message}`);
    }
  } else {
    console.log(`  ❌ Order rejected (HTTP ${submitResponse.status})`);
    console.log(`  Response:`, submitResult);
    process.exit(1);
  }
  
  // Step 7: Check if market was activated
  console.log('\n[7/7] Checking market activation...');
  
  // Wait a moment for activation to process
  await sleep(2000);
  
  // Check market status
  const marketResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}`);
  if (marketResponse.ok) {
    const market = await marketResponse.json();
    console.log(`  Market status: ${market.status}`);
    
    if (market.status === 'active') {
      console.log(`  ✅ Market activated!`);
      console.log(`     YES Category: ${market.yesCategory}`);
      console.log(`     NO Category: ${market.noCategory}`);
      console.log(`     Contract: ${market.contractAddress}`);
    } else {
      console.log(`  ⚠️ Market still pending. Activation may be in progress...`);
      console.log(`     Check coordinator logs for activation status.`);
    }
  } else {
    console.log(`  ⚠️ Could not fetch market status`);
  }
  
  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('Test Summary');
  console.log('='.repeat(60));
  console.log(`Market ID: ${marketId}`);
  console.log(`YES Order: ${Number(yesBid.amount) / 100000} shares @ $${yesBid.price / 100000000}`);
  console.log(`NO Order: ${Number(tokenAmount) / 100000} shares @ $${Number(complementaryNoPrice) / 100000000}`);
  console.log(`Sum: $${(yesBid.price + Number(complementaryNoPrice)) / 100000000}`);
  console.log(`Bob's Lock TX: ${lockTxid}:${lockVout}`);
  
  // Check final market status
  const finalMarketResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}`);
  if (finalMarketResponse.ok) {
    const market = await finalMarketResponse.json();
    if (market.status === 'active') {
      console.log('\n🎉 SUCCESS! Market activation triggered!');
      console.log(`   Tokens minted and distributed to Alice (YES) and Bob (NO)`);
    }
  }
}

main().catch(console.error);

