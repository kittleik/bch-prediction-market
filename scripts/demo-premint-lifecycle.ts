/**
 * Demo: Pre-mint Market Lifecycle on Chipnet
 * 
 * Tests the new pre-mint architecture where token supply is
 * created at genesis time (not minted on demand).
 * 
 * Steps:
 * 1. Create market (genesis YES/NO supplies)
 * 2. Buy tokens (release from supply)
 * 3. Resolve market (oracle signature)
 * 4. Redeem winning tokens
 * 
 * Usage:
 *   npx tsx scripts/demo-premint-lifecycle.ts
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory } from '../src/sdk/MarketFactory.js';
import { alice, bob, oracle, logWallet } from './common.js';
import { MarketOutcome } from '../src/sdk/types.js';

async function main() {
  console.log('═══════════════════════════════════════════════════════');
  console.log('  BCH Prediction Market - Pre-mint Lifecycle Demo');
  console.log('═══════════════════════════════════════════════════════');
  console.log('');
  console.log('Architecture: PRE-MINT model');
  console.log('  • Token supply created at genesis (fixed)');
  console.log('  • Users "buy" from supply, not mint');
  console.log('  • Coordinator signs supply releases');
  console.log('');
  
  // Display wallets
  logWallet('Alice (Coordinator)', alice);
  logWallet('Bob (User)', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider('chipnet');
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceBalance = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`\nAlice BCH Balance: ${aliceBalance} sats (${aliceUtxos.length} UTXOs)`);
  
  if (aliceBalance < 50000n) {
    console.log('\n⚠️  Insufficient balance for Alice!');
    console.log(`Please fund Alice's wallet with at least 50,000 sats`);
    console.log(`Address: ${alice.address}`);
    console.log(`Faucet: https://tbch.googol.cash/`);
    return;
  }
  
  // Create market factory
  const factory = createMarketFactory('chipnet', alice);
  
  try {
    // ═══════════════════════════════════════════════════════
    // Step 1: Create Market
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 1: Create Prediction Market      ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const result = await factory.createMarket({
      question: 'Will BCH reach $1000 by end of 2025?',
      oraclePk: oracle.publicKey,
      minResolutionBlock: 0, // Allow immediate resolution for demo
      initialFunding: 10000n,
    });
    
    const market = result.market;
    
    console.log('\n✅ Market Created!');
    console.log(`   ID: ${market.id}`);
    console.log(`   Contract: ${market.address}`);
    console.log(`   Token Supply: ${market.tokenSupply || 'N/A'}`);
    console.log(`   Deploy TX: ${result.deployTxid}`);
    
    console.log('\n📝 Explorer Links:');
    console.log(`   Deploy: https://chipnet.imaginary.cash/tx/${result.deployTxid}`);
    
    // Wait for propagation
    console.log('\nWaiting for TX propagation (5s)...');
    await sleep(5000);
    
    // ═══════════════════════════════════════════════════════
    // Step 2: Buy Tokens
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 2: Buy YES/NO Tokens             ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const buyAmount = 5000n;
    console.log(`\nBuying ${buyAmount} YES + ${buyAmount} NO tokens for Bob...`);
    
    const buyResult = await factory.buyTokens(
      market,
      buyAmount,
      bob.tokenAddress,
    );
    
    console.log('\n✅ Tokens Purchased!');
    console.log(`   TX: ${buyResult.txid}`);
    console.log(`   YES bought: ${buyResult.yesBought}`);
    console.log(`   NO bought: ${buyResult.noBought}`);
    console.log(`   Explorer: https://chipnet.imaginary.cash/tx/${buyResult.txid}`);
    
    // Wait for propagation
    console.log('\nWaiting for TX propagation (5s)...');
    await sleep(5000);
    
    // ═══════════════════════════════════════════════════════
    // Step 3: Check Market State
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 3: Check Market State            ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const state = await factory.getMarketState(market);
    console.log(`\n   Resolved: ${state.state.resolved}`);
    console.log(`   BCH Balance: ${state.balance} sats`);
    
    // Check Bob's tokens
    const bobTokens = await provider.getUtxos(bob.tokenAddress);
    console.log(`\n   Bob's token UTXOs: ${bobTokens.length}`);
    for (const utxo of bobTokens) {
      if (utxo.token) {
        console.log(`     - ${utxo.token.category.slice(0, 16)}... : ${utxo.token.amount} tokens`);
      }
    }
    
    // ═══════════════════════════════════════════════════════
    // Step 4: Resolve Market (Oracle)
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 4: Resolve Market (Oracle)       ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const blockHeight = await provider.getBlockHeight();
    const outcome = MarketOutcome.Yes; // YES wins!
    
    console.log(`\n   Block Height: ${blockHeight}`);
    console.log(`   Outcome: ${outcome === MarketOutcome.Yes ? 'YES wins!' : 'NO wins!'}`);
    
    const resolveTxid = await factory.resolveMarket(
      market,
      oracle,
      blockHeight,
      outcome,
    );
    
    console.log('\n✅ Market Resolved!');
    console.log(`   TX: ${resolveTxid}`);
    console.log(`   Explorer: https://chipnet.imaginary.cash/tx/${resolveTxid}`);
    
    // Wait for propagation
    console.log('\nWaiting for TX propagation (5s)...');
    await sleep(5000);
    
    // ═══════════════════════════════════════════════════════
    // Step 5: Redeem Winning Tokens
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 5: Redeem Winning Tokens         ║');
    console.log('╚═══════════════════════════════════════╝');
    
    // Get Bob's winning tokens (YES since YES won)
    const bobTokensAfter = await provider.getUtxos(bob.tokenAddress);
    const winningTokenUtxo = bobTokensAfter.find(u =>
      u.token?.category === market.yesCategory.genesisTxid
    );
    
    if (winningTokenUtxo) {
      console.log(`\n   Bob's winning tokens: ${winningTokenUtxo.token?.amount}`);
      
      // Note: Contract requires BCH to go to same address as token input
      // Token owner (Bob) must sign for his tokens
      const redeemResult = await factory.redeemTokens(
        market,
        winningTokenUtxo,
        buyAmount,
        bob, // Bob owns the tokens and must sign
        bob.tokenAddress, // BCH goes to Bob (must match token input per contract)
      );
      
      console.log('\n✅ Tokens Redeemed!');
      console.log(`   TX: ${redeemResult.txid}`);
      console.log(`   BCH received: ${redeemResult.bchReceived} sats`);
      console.log(`   Explorer: https://chipnet.imaginary.cash/tx/${redeemResult.txid}`);
    } else {
      console.log('\n⚠️  No winning tokens found for Bob');
      console.log('   This may happen if the token categories don\'t match');
    }
    
    // ═══════════════════════════════════════════════════════
    // Summary
    // ═══════════════════════════════════════════════════════
    console.log('\n═══════════════════════════════════════════════════════');
    console.log('  Demo Complete!');
    console.log('═══════════════════════════════════════════════════════');
    console.log('\nSummary:');
    console.log(`  • Market created with pre-minted supply`);
    console.log(`  • Bob bought ${buyAmount} YES + NO tokens`);
    console.log(`  • Oracle resolved: YES wins`);
    console.log(`  • Bob redeemed winning YES tokens for BCH`);
    console.log('\nContract Address:');
    console.log(`  ${market.address}`);
    console.log('\nExplorer:');
    console.log(`  https://chipnet.imaginary.cash/address/${market.address}`);
    
  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    if (error.reason) {
      console.error('   Reason:', error.reason);
    }
    if (error.stack) {
      console.error('\nStack trace:');
      console.error(error.stack);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main().catch(console.error);

