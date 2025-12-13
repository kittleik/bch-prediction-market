#!/usr/bin/env npx ts-node
/**
 * Demo: Covenant-Locked Orders
 * 
 * This script demonstrates the full lifecycle of covenant-locked orders:
 * 1. Create a BuyOrder covenant (lock BCH)
 * 2. Create a SellOrder covenant (lock tokens)
 * 3. Fill orders
 * 4. Cancel orders
 * 
 * Run: npx ts-node scripts/demo-covenant-orders.ts
 */

import { ElectrumNetworkProvider, Contract, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { binToHex, hexToBin, hash160 } from '@bitauth/libauth';
import { alice, bob, coordinator, Wallet, reverseHex } from './common.js';

// Import contract artifacts
import BuyOrderArtifact from '../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../artifacts/SellOrder.json' with { type: 'json' };

// =============================================================================
// Configuration
// =============================================================================

const NETWORK = 'chipnet';
const TOKEN_SCALE = 100000n;  // 100,000 raw units = 1 share
const PRICE_SCALE = 100000000n; // 100,000,000 = $1.00

// For the covenant contracts, we use simpler math:
// pricePerToken = sats per raw token unit
// So for ~$0.50/token at BCH=$500: 
//   $0.50 = 100,000 sats, and 1 token = 100,000 raw units
//   Therefore pricePerToken = 1 sat per raw unit
const COVENANT_PRICE_PER_RAW_UNIT = 1n; // 1 sat per raw unit = ~$0.50 per token

// Demo token category (use a real one from an activated market)
// This will be set dynamically if we have an active market
let DEMO_TOKEN_CATEGORY: string | null = null;

// =============================================================================
// Helper Functions
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function formatSats(sats: bigint): string {
  return `${Number(sats).toLocaleString()} sats`;
}

function formatTokens(amount: bigint): string {
  return `${Number(amount / TOKEN_SCALE)} tokens`;
}

// =============================================================================
// Demo Functions
// =============================================================================

async function checkBalances(provider: ElectrumNetworkProvider) {
  console.log('\n=== Wallet Balances ===');
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const bobUtxos = await provider.getUtxos(bob.address);
  const coordUtxos = await provider.getUtxos(coordinator.address);
  
  const aliceBch = aliceUtxos.filter(u => !u.token).reduce((sum, u) => sum + u.satoshis, 0n);
  const bobBch = bobUtxos.filter(u => !u.token).reduce((sum, u) => sum + u.satoshis, 0n);
  const coordBch = coordUtxos.filter(u => !u.token).reduce((sum, u) => sum + u.satoshis, 0n);
  
  console.log(`Alice:       ${formatSats(aliceBch)} (${aliceUtxos.length} UTXOs)`);
  console.log(`Bob:         ${formatSats(bobBch)} (${bobUtxos.length} UTXOs)`);
  console.log(`Coordinator: ${formatSats(coordBch)} (${coordUtxos.length} UTXOs)`);
  
  // Check for tokens
  const aliceTokens = aliceUtxos.filter(u => u.token);
  const bobTokens = bobUtxos.filter(u => u.token);
  
  if (aliceTokens.length > 0) {
    console.log(`\nAlice tokens:`);
    for (const t of aliceTokens) {
      console.log(`  - ${t.token!.category.slice(0, 16)}... : ${formatTokens(t.token!.amount)}`);
      if (!DEMO_TOKEN_CATEGORY) {
        DEMO_TOKEN_CATEGORY = t.token!.category;
      }
    }
  }
  
  if (bobTokens.length > 0) {
    console.log(`\nBob tokens:`);
    for (const t of bobTokens) {
      console.log(`  - ${t.token!.category.slice(0, 16)}... : ${formatTokens(t.token!.amount)}`);
      if (!DEMO_TOKEN_CATEGORY) {
        DEMO_TOKEN_CATEGORY = t.token!.category;
      }
    }
  }
  
  return { aliceUtxos, bobUtxos, coordUtxos };
}

/**
 * Demo 1: Create a BuyOrder covenant
 * Alice wants to buy tokens at $0.50 each
 */
async function demoBuyOrderCreate(provider: ElectrumNetworkProvider): Promise<{
  contract: Contract;
  lockTxid: string;
  lockVout: number;
} | null> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 1: Create Buy Order Covenant');
  console.log('='.repeat(60));
  
  if (!DEMO_TOKEN_CATEGORY) {
    console.log('⚠️  No token category available. Need an activated market first.');
    console.log('   Using a placeholder category for demonstration.');
    DEMO_TOKEN_CATEGORY = '0'.repeat(64);
  }
  
  // Note: Token categories from UTXOs are in display format (reversed byte order)
  // Contract expects actual byte order, so we need to reverse
  const tokenCategory = hexToBin(reverseHex(DEMO_TOKEN_CATEGORY));
  const pricePerToken = 50000000n; // $0.50 in PRICE_SCALE
  const amount = 10n * TOKEN_SCALE; // 10 tokens
  const totalBch = (amount * pricePerToken) / PRICE_SCALE;
  
  console.log(`\nOrder Details:`);
  console.log(`  Maker: Alice (${alice.address.slice(0, 20)}...)`);
  console.log(`  Token: ${DEMO_TOKEN_CATEGORY.slice(0, 16)}...`);
  console.log(`  Amount: ${formatTokens(amount)}`);
  console.log(`  Price: $0.50/token`);
  console.log(`  Total BCH to lock: ${formatSats(totalBch)}`);
  
  // Create contract
  const makerPkh = hash160(alice.publicKey) as Uint8Array;
  const makerTokenPkh = makerPkh;
  
  const contract = new Contract(
    BuyOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerTokenPkh],
    { provider },
  );
  
  console.log(`\nCovenant Address: ${contract.address}`);
  
  // Find funding UTXO
  const utxos = await provider.getUtxos(alice.address);
  const fundingUtxo = utxos.find(u => u.satoshis >= totalBch + 2000n && !u.token);
  
  if (!fundingUtxo) {
    console.log(`❌ Alice needs at least ${formatSats(totalBch + 2000n)} BCH`);
    return null;
  }
  
  console.log(`\nFunding from: ${fundingUtxo.txid}:${fundingUtxo.vout} (${formatSats(fundingUtxo.satoshis)})`);
  
  // Build lock transaction
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  const tx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: contract.address,
      amount: totalBch,
    });
  
  // Change output
  const change = fundingUtxo.satoshis - totalBch - 500n;
  if (change > 546n) {
    tx.addOutput({
      to: alice.address,
      amount: change,
    });
  }
  
  console.log(`\nBroadcasting lock transaction...`);
  
  try {
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Lock TX: ${txid}`);
    console.log(`   Covenant UTXO: ${txid}:0`);
    console.log(`   BCH locked: ${formatSats(totalBch)}`);
    
    return {
      contract,
      lockTxid: txid,
      lockVout: 0,
    };
  } catch (error: any) {
    console.log(`❌ Transaction failed: ${error.message}`);
    return null;
  }
}

/**
 * Demo 2: Cancel a BuyOrder covenant
 * Alice cancels her order and reclaims BCH
 */
async function demoBuyOrderCancel(
  provider: ElectrumNetworkProvider,
  contract: Contract,
  lockTxid: string,
  lockVout: number,
): Promise<boolean> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 2: Cancel Buy Order (Reclaim BCH)');
  console.log('='.repeat(60));
  
  // Wait for transaction to be indexed
  console.log('\nWaiting for UTXO to be indexed...');
  await sleep(3000);
  
  // Get covenant UTXO
  const covenantUtxos = await provider.getUtxos(contract.address);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo) {
    console.log(`❌ Covenant UTXO not found at ${lockTxid}:${lockVout}`);
    console.log(`   Available UTXOs at contract: ${covenantUtxos.length}`);
    return false;
  }
  
  console.log(`\nCovenant UTXO found: ${formatSats(covenantUtxo.satoshis)}`);
  
  // Build cancel transaction
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  const bchReturn = covenantUtxo.satoshis - 500n;
  
  console.log(`\nCancelling order...`);
  console.log(`  BCH to return: ${formatSats(bchReturn)}`);
  
  try {
    // Build the cancel transaction manually using TransactionBuilder
    // The contract.unlock.cancel() provides the unlocking script
    const tx = new TransactionBuilder({ provider })
      .addInput(covenantUtxo, contract.unlock.cancel(alice.publicKey, sigTemplate))
      .addOutput({
        to: alice.address,
        amount: bchReturn,
      });
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Cancel TX: ${txid}`);
    console.log(`   BCH returned to Alice`);
    
    return true;
  } catch (error: any) {
    console.log(`❌ Cancel failed: ${error.message}`);
    return false;
  }
}

/**
 * Demo 3: Create a SellOrder covenant (if tokens available)
 */
async function demoSellOrderCreate(provider: ElectrumNetworkProvider): Promise<{
  contract: Contract;
  lockTxid: string;
  lockVout: number;
} | null> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 3: Create Sell Order Covenant');
  console.log('='.repeat(60));
  
  // Find Alice's token UTXO
  const utxos = await provider.getUtxos(alice.tokenAddress);
  const tokenUtxo = utxos.find(u => u.token && u.token.amount >= TOKEN_SCALE);
  
  if (!tokenUtxo) {
    console.log('⚠️  Alice has no tokens to sell');
    console.log('   Need to first acquire tokens from a market');
    return null;
  }
  
  // Note: Token categories from UTXOs are in display format (reversed byte order)
  // Contract expects actual byte order, so we need to reverse
  const tokenCategory = hexToBin(reverseHex(tokenUtxo.token!.category));
  const pricePerToken = 60000000n; // $0.60 in PRICE_SCALE
  const amount = tokenUtxo.token!.amount > 5n * TOKEN_SCALE 
    ? 5n * TOKEN_SCALE 
    : tokenUtxo.token!.amount;
  
  console.log(`\nOrder Details:`);
  console.log(`  Maker: Alice`);
  console.log(`  Token: ${tokenUtxo.token!.category.slice(0, 16)}...`);
  console.log(`  Amount: ${formatTokens(amount)}`);
  console.log(`  Price: $0.60/token`);
  console.log(`  Expected BCH: ${formatSats((amount * pricePerToken) / PRICE_SCALE)}`);
  
  // Create contract
  const makerPkh = hash160(alice.publicKey) as Uint8Array;
  const makerBchPkh = makerPkh;
  
  const contract = new Contract(
    SellOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerBchPkh],
    { provider },
  );
  
  console.log(`\nCovenant Address: ${contract.tokenAddress}`);
  
  // Find BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  
  if (!feeUtxo) {
    console.log(`❌ Alice needs BCH for transaction fees`);
    return null;
  }
  
  // Build lock transaction
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  const txBuilder = new TransactionBuilder({ provider })
    .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
    .addInput(feeUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: contract.tokenAddress,
      amount: 2000n, // Need enough for token UTXO + cancel fees
      token: {
        category: tokenUtxo.token!.category,
        amount: amount,
      },
    });
  
  // Return excess tokens (use 1000 sats for token outputs to meet dust requirements)
  if (tokenUtxo.token!.amount > amount) {
    txBuilder.addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: tokenUtxo.token!.category,
        amount: tokenUtxo.token!.amount - amount,
      },
    });
  }
  
  // Change
  const totalInput = tokenUtxo.satoshis + feeUtxo.satoshis;
  const tokenOutputs = 2000n + (tokenUtxo.token!.amount > amount ? 1000n : 0n);
  const change = totalInput - tokenOutputs - 500n;
  if (change > 546n) {
    txBuilder.addOutput({
      to: alice.address,
      amount: change,
    });
  }
  
  console.log(`\nBroadcasting lock transaction...`);
  
  try {
    const result = await txBuilder.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Lock TX: ${txid}`);
    console.log(`   Covenant UTXO: ${txid}:0`);
    console.log(`   Tokens locked: ${formatTokens(amount)}`);
    
    return {
      contract,
      lockTxid: txid,
      lockVout: 0,
    };
  } catch (error: any) {
    console.log(`❌ Transaction failed: ${error.message}`);
    return null;
  }
}

/**
 * Demo 4: Cancel a SellOrder covenant
 */
async function demoSellOrderCancel(
  provider: ElectrumNetworkProvider,
  contract: Contract,
  lockTxid: string,
  lockVout: number,
): Promise<boolean> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 4: Cancel Sell Order (Reclaim Tokens)');
  console.log('='.repeat(60));
  
  // Wait for transaction to be indexed
  console.log('\nWaiting for UTXO to be indexed...');
  await sleep(3000);
  
  // Get covenant UTXO
  const covenantUtxos = await provider.getUtxos(contract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo || !covenantUtxo.token) {
    console.log(`❌ Covenant UTXO not found at ${lockTxid}:${lockVout}`);
    return false;
  }
  
  console.log(`\nCovenant UTXO found: ${formatTokens(covenantUtxo.token.amount)}`);
  
  // Build cancel transaction
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  console.log(`\nCancelling order...`);
  
  try {
    // Build the cancel transaction manually using TransactionBuilder
    // Use 1000 sats for token output to meet dust requirements
    const tx = new TransactionBuilder({ provider })
      .addInput(covenantUtxo, contract.unlock.cancel(alice.publicKey, sigTemplate))
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: covenantUtxo.token.category,
          amount: covenantUtxo.token.amount,
        },
      });
    
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Cancel TX: ${txid}`);
    console.log(`   Tokens returned to Alice`);
    
    return true;
  } catch (error: any) {
    console.log(`❌ Cancel failed: ${error.message}`);
    return false;
  }
}

/**
 * Demo 5: Bob fills Alice's BuyOrder
 * 
 * Alice has locked BCH wanting tokens.
 * Bob provides tokens and receives BCH.
 */
async function demoBuyOrderFill(
  provider: ElectrumNetworkProvider,
  contract: Contract,
  lockTxid: string,
  lockVout: number,
  tokenCategory: string,
  pricePerToken: bigint,
): Promise<boolean> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 5: Bob Fills Buy Order (Sell Tokens to Alice)');
  console.log('='.repeat(60));
  
  // Wait for transaction to be indexed
  console.log('\nWaiting for UTXO to be indexed...');
  await sleep(3000);
  
  // Get covenant UTXO
  const covenantUtxos = await provider.getUtxos(contract.address);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo) {
    console.log(`❌ Covenant UTXO not found at ${lockTxid}:${lockVout}`);
    return false;
  }
  
  console.log(`\nCovenant UTXO found: ${formatSats(covenantUtxo.satoshis)} BCH`);
  
  // Find Bob's token UTXO that matches the category
  const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
  const bobTokenUtxo = bobTokenUtxos.find(u => 
    u.token && 
    u.token.category === tokenCategory &&
    u.token.amount > 0n
  );
  
  if (!bobTokenUtxo) {
    console.log(`❌ Bob has no tokens of category ${tokenCategory.slice(0, 16)}...`);
    return false;
  }
  
  console.log(`\nBob's token UTXO: ${formatTokens(bobTokenUtxo.token!.amount)}`);
  
  // Calculate fill amount (full fill if possible)
  // The covenant locks BCH for tokens at pricePerToken (sats per raw unit)
  // maxFillAmount = covenantBch / pricePerToken (how many raw tokens the BCH can buy)
  const maxFillAmount = covenantUtxo.satoshis / pricePerToken;
  const fillAmount = bobTokenUtxo.token!.amount < maxFillAmount 
    ? bobTokenUtxo.token!.amount 
    : maxFillAmount;
  
  // BCH for fill = fillAmount * pricePerToken (simple integer math)
  const bchForFill = fillAmount * pricePerToken;
  
  console.log(`\nFill Details:`);
  console.log(`  Fill amount: ${formatTokens(fillAmount)}`);
  console.log(`  BCH Bob receives: ${formatSats(bchForFill)}`);
  console.log(`  Remaining in covenant: ${formatSats(covenantUtxo.satoshis - bchForFill)}`);
  
  // Check if partial or full fill
  const remainingBch = covenantUtxo.satoshis - bchForFill;
  const isPartialFill = remainingBch > 1000n;
  
  console.log(`  Fill type: ${isPartialFill ? 'PARTIAL' : 'FULL'}`);
  
  // Build maker's token address (Alice's P2PKH for tokens)
  const alicePkh = hash160(alice.publicKey) as Uint8Array;
  
  const bobSigTemplate = new SignatureTemplate(bob.privateKey);
  
  try {
    let tx: TransactionBuilder;
    
    if (isPartialFill) {
      // PARTIAL FILL:
      // Output 0: Covenant continues with remaining BCH
      // Output 1: Tokens to maker (Alice)
      // Output 2: BCH to filler (Bob)
      tx = new TransactionBuilder({ provider })
        .addInput(covenantUtxo, contract.unlock.fill(fillAmount))
        .addInput(bobTokenUtxo, bobSigTemplate.unlockP2PKH())
        // Output 0: Covenant continues
        .addOutput({
          to: contract.address,
          amount: remainingBch - 500n, // minus fee portion
        })
        // Output 1: Tokens to Alice
        .addOutput({
          to: alice.tokenAddress,
          amount: 1000n,
          token: {
            category: tokenCategory,
            amount: fillAmount,
          },
        })
        // Output 2: BCH to Bob
        .addOutput({
          to: bob.address,
          amount: bchForFill - 500n, // minus fee portion
        });
      
      // Return excess tokens to Bob if any
      if (bobTokenUtxo.token!.amount > fillAmount) {
        tx.addOutput({
          to: bob.tokenAddress,
          amount: 1000n,
          token: {
            category: tokenCategory,
            amount: bobTokenUtxo.token!.amount - fillAmount,
          },
        });
      }
    } else {
      // FULL FILL:
      // Output 0: Tokens to maker (Alice)
      // Output 1: BCH to filler (Bob)
      tx = new TransactionBuilder({ provider })
        .addInput(covenantUtxo, contract.unlock.fill(fillAmount))
        .addInput(bobTokenUtxo, bobSigTemplate.unlockP2PKH())
        // Output 0: Tokens to Alice
        .addOutput({
          to: alice.tokenAddress,
          amount: 1000n,
          token: {
            category: tokenCategory,
            amount: fillAmount,
          },
        })
        // Output 1: BCH to Bob (all covenant BCH minus fees)
        .addOutput({
          to: bob.address,
          amount: covenantUtxo.satoshis - 1000n, // minus fee
        });
      
      // Return excess tokens to Bob if any
      if (bobTokenUtxo.token!.amount > fillAmount) {
        tx.addOutput({
          to: bob.tokenAddress,
          amount: 1000n,
          token: {
            category: tokenCategory,
            amount: bobTokenUtxo.token!.amount - fillAmount,
          },
        });
      }
    }
    
    console.log(`\nBroadcasting fill transaction...`);
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Fill TX: ${txid}`);
    console.log(`   Alice received: ${formatTokens(fillAmount)}`);
    console.log(`   Bob received: ${formatSats(bchForFill)}`);
    
    return true;
  } catch (error: any) {
    console.log(`❌ Fill failed: ${error.message}`);
    if (error.message.includes('Bitauth URI')) {
      // Print just the error, not the full debug URI
      const lines = error.message.split('\n');
      console.log(`   ${lines[0]}`);
    }
    return false;
  }
}

/**
 * Demo 6: Bob fills Alice's SellOrder
 * 
 * Alice has locked tokens wanting BCH.
 * Bob provides BCH and receives tokens.
 */
async function demoSellOrderFill(
  provider: ElectrumNetworkProvider,
  contract: Contract,
  lockTxid: string,
  lockVout: number,
  tokenCategory: string,
  pricePerToken: bigint,
): Promise<boolean> {
  console.log('\n' + '='.repeat(60));
  console.log('DEMO 6: Bob Fills Sell Order (Buy Tokens from Alice)');
  console.log('='.repeat(60));
  
  // Wait for transaction to be indexed
  console.log('\nWaiting for UTXO to be indexed...');
  await sleep(3000);
  
  // Get covenant UTXO
  const covenantUtxos = await provider.getUtxos(contract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === lockVout);
  
  if (!covenantUtxo || !covenantUtxo.token) {
    console.log(`❌ Covenant UTXO not found at ${lockTxid}:${lockVout}`);
    return false;
  }
  
  console.log(`\nCovenant UTXO found: ${formatTokens(covenantUtxo.token.amount)}`);
  
  // Find Bob's BCH UTXO for payment
  const bobBchUtxos = await provider.getUtxos(bob.address);
  const fillAmount = covenantUtxo.token.amount; // Full fill
  // BCH needed = fillAmount * pricePerToken (simple integer math)
  const bchNeeded = fillAmount * pricePerToken;
  
  const bobBchUtxo = bobBchUtxos.find(u => u.satoshis >= bchNeeded + 2000n && !u.token);
  
  if (!bobBchUtxo) {
    console.log(`❌ Bob needs at least ${formatSats(bchNeeded + 2000n)} BCH`);
    return false;
  }
  
  console.log(`\nBob's BCH UTXO: ${formatSats(bobBchUtxo.satoshis)}`);
  
  console.log(`\nFill Details:`);
  console.log(`  Fill amount: ${formatTokens(fillAmount)}`);
  console.log(`  BCH Bob pays: ${formatSats(bchNeeded)}`);
  
  const bobSigTemplate = new SignatureTemplate(bob.privateKey);
  
  try {
    // FULL FILL for SellOrder:
    // Output 0: BCH to maker (Alice)
    // Output 1: Tokens to filler (Bob)
    const tx = new TransactionBuilder({ provider })
      .addInput(covenantUtxo, contract.unlock.fill(fillAmount))
      .addInput(bobBchUtxo, bobSigTemplate.unlockP2PKH())
      // Output 0: BCH to Alice
      .addOutput({
        to: alice.address,
        amount: bchNeeded - 500n, // minus fee portion
      })
      // Output 1: Tokens to Bob
      .addOutput({
        to: bob.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenCategory,
          amount: fillAmount,
        },
      });
    
    // Change back to Bob
    const change = bobBchUtxo.satoshis - bchNeeded - 500n;
    if (change > 1000n) {
      tx.addOutput({
        to: bob.address,
        amount: change,
      });
    }
    
    console.log(`\nBroadcasting fill transaction...`);
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`✅ Fill TX: ${txid}`);
    console.log(`   Alice received: ${formatSats(bchNeeded)}`);
    console.log(`   Bob received: ${formatTokens(fillAmount)}`);
    
    return true;
  } catch (error: any) {
    console.log(`❌ Fill failed: ${error.message}`);
    if (error.message.includes('Bitauth URI')) {
      const lines = error.message.split('\n');
      console.log(`   ${lines[0]}`);
    }
    return false;
  }
}

// =============================================================================
// Main Demo
// =============================================================================

async function main() {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║     BCH Prediction Market - Covenant Orders Demo           ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log(`\nNetwork: ${NETWORK}`);
  console.log(`Time: ${new Date().toISOString()}`);
  
  // Check for command line args
  const args = process.argv.slice(2);
  const testCancel = args.includes('--cancel');
  const testFill = args.includes('--fill') || args.length === 0; // Default to fill
  
  console.log(`\nMode: ${testCancel ? 'CANCEL' : 'FILL'} tests`);
  
  // Initialize provider
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  // Check initial balances
  await checkBalances(provider);
  
  if (testCancel) {
    // ===== CANCEL TESTS =====
    console.log('\n' + '█'.repeat(60));
    console.log('█  TESTING CREATE + CANCEL FLOW');
    console.log('█'.repeat(60));
    
    // Demo 1: Create BuyOrder
    const buyOrder = await demoBuyOrderCreate(provider);
    
    if (buyOrder) {
      // Demo 2: Cancel BuyOrder
      await demoBuyOrderCancel(provider, buyOrder.contract, buyOrder.lockTxid, buyOrder.lockVout);
    }
    
    // Demo 3: Create SellOrder (if tokens available)
    const sellOrder = await demoSellOrderCreate(provider);
    
    if (sellOrder) {
      // Demo 4: Cancel SellOrder
      await demoSellOrderCancel(provider, sellOrder.contract, sellOrder.lockTxid, sellOrder.lockVout);
    }
  }
  
  if (testFill) {
    // ===== FILL TESTS =====
    console.log('\n' + '█'.repeat(60));
    console.log('█  TESTING CREATE + FILL FLOW (Bob fills Alice\'s orders)');
    console.log('█'.repeat(60));
    
    // First, find a token category that Bob has (to fill Alice's buy order)
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    const bobToken = bobTokenUtxos.find(u => u.token && u.token.amount >= TOKEN_SCALE);
    
    if (!bobToken) {
      console.log('\n⚠️  Bob has no tokens. Cannot test BuyOrder fill.');
      console.log('   Bob needs tokens to sell to Alice\'s BuyOrder.');
    } else {
      // Use Bob's token category for the BuyOrder
      const tokenCategory = bobToken.token!.category;
      console.log(`\nUsing token category: ${tokenCategory.slice(0, 16)}...`);
      console.log(`Bob has: ${formatTokens(bobToken.token!.amount)} of this token`);
      
      // Demo 1 & 5: Create BuyOrder and have Bob fill it
      // Alice creates a buy order for the same token Bob has
      // Use simple math: 1 sat per raw unit = ~$0.50 per displayable token
      const pricePerToken = COVENANT_PRICE_PER_RAW_UNIT;
      const amount = bobToken.token!.amount; // Buy exactly what Bob has
      const totalBch = amount * pricePerToken; // Simple multiplication, no scaling
      
      console.log('\n' + '='.repeat(60));
      console.log('DEMO 1: Create Buy Order Covenant (for FILL test)');
      console.log('='.repeat(60));
      console.log(`\nOrder Details:`);
      console.log(`  Maker: Alice`);
      console.log(`  Token: ${tokenCategory.slice(0, 16)}...`);
      console.log(`  Amount: ${formatTokens(amount)} (${amount} raw units)`);
      console.log(`  Price: ${pricePerToken} sat/raw unit (~$0.50/token)`);
      console.log(`  Total BCH to lock: ${formatSats(totalBch)}`);
      
      // Create the contract
      const makerPkh = hash160(alice.publicKey) as Uint8Array;
      // Reverse token category from display format to actual byte order
      const buyContract = new Contract(
        BuyOrderArtifact,
        [makerPkh, hexToBin(reverseHex(tokenCategory)), pricePerToken, makerPkh],
        { provider },
      );
      
      console.log(`\nCovenant Address: ${buyContract.address}`);
      
      // Fund the contract
      const aliceUtxos = await provider.getUtxos(alice.address);
      const fundingUtxo = aliceUtxos.find(u => u.satoshis >= totalBch + 2000n && !u.token);
      
      if (fundingUtxo) {
        const sigTemplate = new SignatureTemplate(alice.privateKey);
        const tx = new TransactionBuilder({ provider })
          .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
          .addOutput({ to: buyContract.address, amount: totalBch });
        
        const change = fundingUtxo.satoshis - totalBch - 500n;
        if (change > 1000n) {
          tx.addOutput({ to: alice.address, amount: change });
        }
        
        console.log(`\nBroadcasting lock transaction...`);
        try {
          const result = await tx.send();
          const lockTxid = typeof result === 'string' ? result : result.txid;
          
          console.log(`✅ Lock TX: ${lockTxid}`);
          console.log(`   BCH locked: ${formatSats(totalBch)}`);
          
          // Now Bob fills it
          await demoBuyOrderFill(
            provider, 
            buyContract, 
            lockTxid, 
            0,
            tokenCategory,
            pricePerToken,
          );
        } catch (error: any) {
          console.log(`❌ Lock failed: ${error.message}`);
        }
      } else {
        console.log(`❌ Alice needs BCH for buy order`);
      }
    }
    
    // Now test SellOrder fill
    // Check if Alice has tokens to sell (she might have received some from the buy order fill)
    await sleep(3000); // Wait for previous tx to be indexed
    
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const aliceToken = aliceTokenUtxos.find(u => u.token && u.token.amount >= TOKEN_SCALE);
    
    if (!aliceToken) {
      console.log('\n⚠️  Alice has no tokens. Cannot test SellOrder fill.');
    } else {
      const tokenCategory = aliceToken.token!.category;
      // Use simple math: 1 sat per raw unit
      const pricePerToken = COVENANT_PRICE_PER_RAW_UNIT;
      const amount = aliceToken.token!.amount; // Sell all tokens Alice has
      
      console.log('\n' + '='.repeat(60));
      console.log('DEMO 3: Create Sell Order Covenant (for FILL test)');
      console.log('='.repeat(60));
      console.log(`\nOrder Details:`);
      console.log(`  Maker: Alice`);
      console.log(`  Token: ${tokenCategory.slice(0, 16)}...`);
      console.log(`  Amount: ${formatTokens(amount)} (${amount} raw units)`);
      console.log(`  Price: ${pricePerToken} sat/raw unit (~$0.50/token)`);
      console.log(`  Expected BCH: ${formatSats(amount * pricePerToken)}`);
      
      // Create the contract
      const makerPkh = hash160(alice.publicKey) as Uint8Array;
      // Reverse token category from display format to actual byte order
      const sellContract = new Contract(
        SellOrderArtifact,
        [makerPkh, hexToBin(reverseHex(tokenCategory)), pricePerToken, makerPkh],
        { provider },
      );
      
      console.log(`\nCovenant Address: ${sellContract.tokenAddress}`);
      
      // Find BCH for fees
      const aliceBchUtxos = await provider.getUtxos(alice.address);
      const feeUtxo = aliceBchUtxos.find(u => u.satoshis >= 3000n && !u.token);
      
      if (feeUtxo) {
        const sigTemplate = new SignatureTemplate(alice.privateKey);
        const txBuilder = new TransactionBuilder({ provider })
          .addInput(aliceToken, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo, sigTemplate.unlockP2PKH())
          .addOutput({
            to: sellContract.tokenAddress,
            amount: 2000n,
            token: { category: tokenCategory, amount: amount },
          });
        
        // Return excess tokens
        if (aliceToken.token!.amount > amount) {
          txBuilder.addOutput({
            to: alice.tokenAddress,
            amount: 1000n,
            token: { category: tokenCategory, amount: aliceToken.token!.amount - amount },
          });
        }
        
        // Change
        const totalInput = aliceToken.satoshis + feeUtxo.satoshis;
        const outputs = 2000n + (aliceToken.token!.amount > amount ? 1000n : 0n);
        const change = totalInput - outputs - 500n;
        if (change > 1000n) {
          txBuilder.addOutput({ to: alice.address, amount: change });
        }
        
        console.log(`\nBroadcasting lock transaction...`);
        try {
          const result = await txBuilder.send();
          const lockTxid = typeof result === 'string' ? result : result.txid;
          
          console.log(`✅ Lock TX: ${lockTxid}`);
          console.log(`   Tokens locked: ${formatTokens(amount)}`);
          
          // Now Bob fills it
          await demoSellOrderFill(
            provider,
            sellContract,
            lockTxid,
            0,
            tokenCategory,
            pricePerToken,
          );
        } catch (error: any) {
          console.log(`❌ Lock failed: ${error.message}`);
        }
      } else {
        console.log(`❌ Alice needs BCH for fees`);
      }
    }
  }
  
  // Final balances
  console.log('\n' + '='.repeat(60));
  console.log('Final Balances');
  console.log('='.repeat(60));
  await checkBalances(provider);
  
  console.log('\n✅ Demo complete!');
  console.log('\nUsage:');
  console.log('  npm run demo:covenant          # Test fill flow (default)');
  console.log('  npm run demo:covenant -- --cancel   # Test cancel flow');
  console.log('  npm run demo:covenant -- --fill     # Test fill flow');
}

main().catch(console.error);
