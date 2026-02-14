/**
 * Demo: Complete Market Lifecycle on Chipnet
 * 
 * This script demonstrates the full prediction market lifecycle:
 * 1. Create a new market with YES/NO tokens
 * 2. Mint YES/NO tokens by depositing BCH
 * 3. Resolve the market with oracle signature
 * 4. Redeem winning tokens for BCH
 * 
 * Usage:
 *   npx tsx scripts/demo-market-lifecycle.ts
 * 
 * Prerequisites:
 *   - Fund Alice's wallet: bchtest:qr22waedklejd424gha7m9p7r8gth7e9dqmv53v2dg
 *   - Get tBCH from: https://tbch.googol.cash/
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory } from '../src/sdk/MarketFactory.js';
import { MarketOutcome } from '../src/sdk/types.js';
import { alice, oracle, bob, logWallet } from './common.js';

async function main() {
  console.log('╔════════════════════════════════════════╗');
  console.log('║ BCH Prediction Market - Full Lifecycle ║');
  console.log('╚════════════════════════════════════════╝');
  console.log('\nNetwork: Chipnet');
  console.log('This demo shows: Create → Mint → Resolve → Redeem\n');
  
  // Display test wallets
  logWallet('Alice (Coordinator)', alice);
  logWallet('Bob (User)', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider('chipnet');
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const aliceBalance = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`\nAlice Balance: ${aliceBalance} sats (${aliceUtxos.length} BCH UTXOs, ${aliceTokenUtxos.length} token UTXOs)`);
  
  const bobUtxos = await provider.getUtxos(bob.address);
  const bobBalance = bobUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Bob Balance: ${bobBalance} sats (${bobUtxos.length} UTXOs)`);
  
  // Need enough for market creation + minting
  const requiredBalance = 50000n;
  if (aliceBalance < requiredBalance) {
    console.log('\n⚠️  Insufficient balance!');
    console.log(`Please fund Alice's wallet with at least ${requiredBalance} sats`);
    console.log(`Address: ${alice.address}`);
    console.log(`Faucet: https://tbch.googol.cash/`);
    return;
  }
  
  const factory = createMarketFactory('chipnet', alice);
  
  try {
    // ═══════════════════════════════════════════════════════════════════════
    // STEP 1: CREATE MARKET
    // ═══════════════════════════════════════════════════════════════════════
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
    console.log(`   YES minting NFT: in contract`);
    console.log(`   NO minting NFT: ${market.noMintingNft?.utxo.txid}:${market.noMintingNft?.utxo.vout}`);
    
    // Wait for propagation
    console.log('\n   Waiting for TX propagation...');
    await sleep(4000);
    
    // ═══════════════════════════════════════════════════════════════════════
    // STEP 2: MINT TOKENS
    // ═══════════════════════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 2: Mint YES/NO Tokens            ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const mintAmount = 5000n; // 5000 sats = 5000 YES + 5000 NO tokens
    console.log(`\nMinting ${mintAmount} token pairs for Bob...`);
    
    const mintResult = await factory.mintTokens(
      market,
      mintAmount,
      bob.tokenAddress, // Bob receives the tokens
    );
    
    console.log('\n✅ Tokens Minted!');
    console.log(`   TX: ${mintResult.txid}`);
    console.log(`   YES tokens: ${mintResult.yesMinted}`);
    console.log(`   NO tokens: ${mintResult.noMinted}`);
    console.log(`   Recipient: ${bob.tokenAddress}`);
    
    // Wait for propagation
    console.log('\n   Waiting for TX propagation...');
    await sleep(4000);
    
    // Check market state
    const stateAfterMint = await factory.getMarketState(market);
    console.log(`\n   Contract balance: ${stateAfterMint.balance} sats`);
    
    // ═══════════════════════════════════════════════════════════════════════
    // STEP 3: RESOLVE MARKET
    // ═══════════════════════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 3: Resolve Market (Oracle)       ║');
    console.log('╚═══════════════════════════════════════╝');
    
    // Oracle resolves: YES wins!
    const outcome = MarketOutcome.Yes;
    const blockHeight = 200000; // Arbitrary block height
    
    console.log(`\nOracle resolving market...`);
    console.log(`   Outcome: ${outcome === MarketOutcome.Yes ? 'YES wins!' : 'NO wins!'}`);
    console.log(`   Block Height: ${blockHeight}`);
    
    const resolveTxid = await factory.resolveMarket(
      market,
      oracle,
      blockHeight,
      outcome,
    );
    
    console.log('\n✅ Market Resolved!');
    console.log(`   TX: ${resolveTxid}`);
    console.log(`   Winner: ${outcome === MarketOutcome.Yes ? 'YES' : 'NO'} token holders`);
    
    // Wait for propagation
    console.log('\n   Waiting for TX propagation...');
    await sleep(4000);
    
    // Check resolved state
    const stateAfterResolve = await factory.getMarketState(market);
    console.log(`\n   Resolved: ${stateAfterResolve.state.resolved}`);
    console.log(`   Outcome: ${stateAfterResolve.state.outcome === MarketOutcome.Yes ? 'YES' : 'NO'}`);
    console.log(`   Contract balance: ${stateAfterResolve.balance} sats`);
    
    // ═══════════════════════════════════════════════════════════════════════
    // STEP 4: REDEEM TOKENS
    // ═══════════════════════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 4: Redeem Winning Tokens         ║');
    console.log('╚═══════════════════════════════════════╝');
    
    // Get Bob's token UTXOs
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    console.log(`\nBob's token UTXOs: ${bobTokenUtxos.length}`);
    
    // Find YES tokens (the winning tokens)
    const yesTokenUtxo = bobTokenUtxos.find(u => 
      u.token && 
      u.token.category === market.yesCategory.genesisTxid.split(':')[0]
    );
    
    if (!yesTokenUtxo) {
      console.log('   ⚠️  Bob has no YES tokens to redeem');
      console.log('   (This might happen if the mint TX is not yet confirmed)');
    } else {
      console.log(`   Found YES tokens: ${yesTokenUtxo.token?.amount} tokens`);
      
      const redeemAmount = BigInt(yesTokenUtxo.token?.amount || 0);
      
      console.log(`\nRedeeming ${redeemAmount} YES tokens for BCH...`);
      
      const redeemResult = await factory.redeemTokens(
        market,
        yesTokenUtxo,
        redeemAmount,
        bob.address, // Bob receives BCH
      );
      
      console.log('\n✅ Tokens Redeemed!');
      console.log(`   TX: ${redeemResult.txid}`);
      console.log(`   BCH received: ${redeemResult.bchReceived} sats`);
      console.log(`   Recipient: ${bob.address}`);
    }
    
    // ═══════════════════════════════════════════════════════════════════════
    // SUMMARY
    // ═══════════════════════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ 🎉 Full Lifecycle Complete!           ║');
    console.log('╚═══════════════════════════════════════╝');
    
    console.log('\n📝 Transaction Summary:');
    console.log(`   1. Market Created: ${result.deployTxid}`);
    console.log(`   2. Tokens Minted: ${mintResult.txid}`);
    console.log(`   3. Market Resolved: ${resolveTxid}`);
    
    console.log('\n🔗 Explorer Links:');
    console.log(`   Contract: https://chipnet.chaingraph.cash/address/${market.address}`);
    console.log(`   Deploy TX: https://chipnet.chaingraph.cash/tx/${result.deployTxid}`);
    console.log(`   Mint TX: https://chipnet.chaingraph.cash/tx/${mintResult.txid}`);
    console.log(`   Resolve TX: https://chipnet.chaingraph.cash/tx/${resolveTxid}`);
    
  } catch (error) {
    console.error('\n❌ Error:', error);
    if (error instanceof Error) {
      console.error('Message:', error.message);
      if (error.stack) {
        console.error('Stack:', error.stack.split('\n').slice(0, 5).join('\n'));
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Run the demo
main().catch(console.error);
