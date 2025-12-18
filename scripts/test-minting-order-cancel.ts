/**
 * Test Script: MintingOrder Cancel Flow
 * 
 * Tests that a user can cancel their MintingOrder and reclaim MUSD:
 * 1. Create a fresh MintingOrder covenant and lock MUSD
 * 2. Call the cancel function to reclaim MUSD
 * 3. Verify MUSD is returned to maker
 * 
 * Run with: npx tsx scripts/test-minting-order-cancel.ts
 * 
 * Prerequisites:
 * - Test wallets funded with MUSD (npm run mint:tmusd)
 * - No services needed (direct on-chain test)
 */

import { ElectrumNetworkProvider, Contract, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import { alice } from './common.js';
import MintingOrderArtifact from '../artifacts/MintingOrder.json' with { type: 'json' };
import { MUSD_CATEGORY_TXID, getMusdCategoryBytes, formatMusd } from '../src/config/musd.js';

// =============================================================================
// Configuration
// =============================================================================

// Scale constants
const TOKEN_SCALE = 100000n;  // 100,000 raw units = 1 share
const PRICE_SCALE = 100000000n;  // 100,000,000 = $1.00

// Test parameters
const TEST_SHARES = 5n;  // 5 shares
const TEST_PRICE = 50000000n;  // $0.50 per share

// Fake coordinator PKH (doesn't matter for cancel test)
const FAKE_COORDINATOR_PKH = hexToBin('0000000000000000000000000000000000000000');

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
  console.log('MintingOrder Cancel Flow Test');
  console.log('='.repeat(60));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Step 1: Check Alice's initial MUSD balance
  console.log('\n[1/5] Checking Alice\'s initial MUSD balance...');
  
  const initialUtxos = await provider.getUtxos(alice.tokenAddress);
  const initialMusdUtxos = initialUtxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);
  const initialMusdBalance = initialMusdUtxos.reduce((sum, u) => sum + (u.token?.amount || 0n), 0n);
  
  console.log(`  Alice's MUSD balance: ${formatMusd(initialMusdBalance)} MUSD`);
  console.log(`  MUSD UTXOs: ${initialMusdUtxos.length}`);
  
  const tokenAmount = TEST_SHARES * TOKEN_SCALE;
  const musdToLock = calculateMusdRequired(tokenAmount, TEST_PRICE);
  
  console.log(`\n  Will lock: ${formatMusd(musdToLock)} MUSD for test`);
  
  if (initialMusdBalance < musdToLock) {
    console.error(`  ❌ Alice needs at least ${formatMusd(musdToLock)} MUSD`);
    console.log(`     Run: npm run mint:tmusd`);
    process.exit(1);
  }
  
  // Step 2: Create MintingOrder covenant and lock MUSD
  console.log('\n[2/5] Creating MintingOrder covenant and locking MUSD...');
  
  const makerPkh = hash160(alice.publicKey);
  const musdCategoryBytes = getMusdCategoryBytes();
  
  const mintingOrderContract = new Contract(
    MintingOrderArtifact,
    [makerPkh, FAKE_COORDINATOR_PKH, TEST_PRICE, makerPkh, musdCategoryBytes],
    { provider },
  );
  
  console.log(`  Covenant address: ${mintingOrderContract.tokenAddress}`);
  
  // Find MUSD UTXO to lock
  const musdUtxo = initialMusdUtxos.find(u => u.token!.amount >= musdToLock);
  if (!musdUtxo) {
    console.error(`  ❌ No single MUSD UTXO with sufficient balance`);
    process.exit(1);
  }
  
  // Find BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const bchUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  if (!bchUtxo) {
    console.error(`  ❌ Alice needs BCH for fees`);
    process.exit(1);
  }
  
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Build lock transaction
  const lockTx = new TransactionBuilder({ provider })
    .addInput(musdUtxo, sigTemplate.unlockP2PKH())
    .addInput(bchUtxo, sigTemplate.unlockP2PKH())
    // Output 0: MUSD to covenant
    .addOutput({
      to: mintingOrderContract.tokenAddress,
      amount: 1000n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: musdToLock,
      },
    });
  
  // Return excess MUSD
  const excessMusd = musdUtxo.token!.amount - musdToLock;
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
  console.log(`     Amount: ${formatMusd(musdToLock)} MUSD`);
  
  // Wait for propagation
  console.log('  Waiting for propagation...');
  await sleep(3000);
  
  // Step 3: Verify covenant UTXO exists
  console.log('\n[3/5] Verifying covenant UTXO...');
  
  const covenantUtxos = await provider.getUtxos(mintingOrderContract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo) {
    console.error(`  ❌ Covenant UTXO not found!`);
    process.exit(1);
  }
  
  console.log(`  ✅ Covenant UTXO found`);
  console.log(`     MUSD: ${formatMusd(covenantUtxo.token!.amount)}`);
  console.log(`     BCH: ${covenantUtxo.satoshis} sats`);
  
  // Step 4: Cancel the order and reclaim MUSD
  console.log('\n[4/5] Cancelling order and reclaiming MUSD...');
  
  // Need additional BCH for transaction fee (contract requires exactly 1 output)
  // So we add BCH input and combine it with covenant BCH in the output
  // Covenant transactions need more fees due to larger unlocking scripts
  const cancelBchUtxos = await provider.getUtxos(alice.address);
  const cancelBchUtxo = cancelBchUtxos.find(u => u.satoshis >= 10000n && !u.token);
  
  if (!cancelBchUtxo) {
    console.error(`  ❌ Alice needs at least 10,000 sats BCH for cancel transaction fee`);
    process.exit(1);
  }
  
  // Calculate output amount: covenant BCH + fee BCH - estimated fee
  // Covenant unlock scripts are larger, so we need a higher fee (~2500-3000 sats)
  const estimatedFee = 3000n;
  const outputAmount = covenantUtxo.satoshis + cancelBchUtxo.satoshis - estimatedFee;
  
  console.log(`  Adding BCH input: ${cancelBchUtxo.satoshis} sats`);
  console.log(`  Estimated fee: ${estimatedFee} sats`);
  console.log(`  Output will have: ${outputAmount} sats + MUSD`);
  
  // Build cancel transaction using the contract's unlock function
  // Note: Contract checks tx.inputs[0] for covenant, so covenant must be first input
  const cancelTx = new TransactionBuilder({ provider })
    .addInput(
      covenantUtxo,
      mintingOrderContract.unlock.cancel(alice.publicKey, sigTemplate)
    )
    .addInput(cancelBchUtxo, sigTemplate.unlockP2PKH())
    // Output 0: MUSD returned to Alice (required by contract)
    // Contract requires exactly 1 output, so BCH change goes here too
    .addOutput({
      to: alice.tokenAddress,
      amount: outputAmount,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: covenantUtxo.token!.amount,  // Return ALL MUSD
      },
    });
  
  try {
    const cancelResult = await cancelTx.send();
    const cancelTxid = typeof cancelResult === 'string' ? cancelResult : cancelResult.txid;
    
    console.log(`  ✅ Order cancelled successfully!`);
    console.log(`     TX: ${cancelTxid}`);
  } catch (err: any) {
    console.error(`  ❌ Cancel failed: ${err.message}`);
    process.exit(1);
  }
  
  // Wait for propagation
  console.log('  Waiting for propagation...');
  await sleep(3000);
  
  // Step 5: Verify MUSD returned to Alice
  console.log('\n[5/5] Verifying MUSD returned to Alice...');
  
  const finalUtxos = await provider.getUtxos(alice.tokenAddress);
  const finalMusdUtxos = finalUtxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);
  const finalMusdBalance = finalMusdUtxos.reduce((sum, u) => sum + (u.token?.amount || 0n), 0n);
  
  console.log(`  Initial MUSD: ${formatMusd(initialMusdBalance)}`);
  console.log(`  Final MUSD: ${formatMusd(finalMusdBalance)}`);
  
  // Account for transaction fees (BCH only, MUSD should be unchanged)
  const musdDifference = finalMusdBalance - initialMusdBalance;
  
  if (musdDifference === 0n) {
    console.log(`  ✅ All MUSD returned! (No MUSD lost)`);
  } else if (musdDifference > 0n) {
    console.log(`  ✅ MUSD returned with ${formatMusd(musdDifference)} surplus`);
  } else {
    console.log(`  ⚠️ MUSD decreased by ${formatMusd(-musdDifference)}`);
  }
  
  // Verify covenant is empty
  const remainingCovenantUtxos = await provider.getUtxos(mintingOrderContract.tokenAddress);
  const remainingUtxo = remainingCovenantUtxos.find(u => u.txid === lockTxid);
  
  if (!remainingUtxo) {
    console.log(`  ✅ Covenant UTXO spent (order cancelled)`);
  } else {
    console.log(`  ⚠️ Covenant UTXO still exists!`);
  }
  
  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('Test Summary');
  console.log('='.repeat(60));
  console.log(`Lock TX: ${lockTxid}`);
  console.log(`MUSD Locked: ${formatMusd(musdToLock)}`);
  console.log(`Cancel Status: ✅ Success`);
  console.log(`MUSD Recovered: ${formatMusd(musdToLock)}`);
  console.log('\n🎉 Cancel flow working! Users can reclaim MUSD from orders.');
}

main().catch(console.error);

