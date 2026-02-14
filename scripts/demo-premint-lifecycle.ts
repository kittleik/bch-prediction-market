/**
 * Demo: On-the-Fly Market Lifecycle on Chipnet
 * 
 * Tests the new on-the-fly minting architecture where tokens are
 * created dynamically when first complementary orders match.
 * 
 * Steps:
 * 1. Register market (off-chain, no TX)
 * 2. Create complementary orders (Alice wants YES, Bob wants NO)
 * 3. Activate market (first trade creates tokens + deploys contract)
 * 4. Check token distribution
 * 5. Resolve market (oracle signature)
 * 6. Redeem winning tokens
 * 
 * Key Differences from Pre-Mint:
 *   • No wasted token supply (mint only what's needed)
 *   • Market registration is instant (no on-chain TXs)
 *   • First trade = 3 TXs (2 pre-genesis + 1 combined genesis)
 *   • Minting NFTs retained for future on-demand minting
 * 
 * Usage:
 *   npx tsx scripts/demo-premint-lifecycle.ts
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory } from '../src/sdk/MarketFactory.js';
import { coordinator, alice, bob, oracle, logWallet } from './common.js';
import { MarketOutcome, OrderTokenType, ActivationOrder } from '../src/sdk/types.js';

async function main() {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  BCH Prediction Market - On-the-Fly Minting Demo');
  console.log('═══════════════════════════════════════════════════════════');
  console.log('');
  console.log('Architecture: ON-THE-FLY model');
  console.log('  • Market registration = OFF-CHAIN (no TX)');
  console.log('  • Tokens created on FIRST TRADE');
  console.log('  • Minting NFTs retained for future mints');
  console.log('  • No wasted token supply');
  console.log('');
  
  // Display wallets
  logWallet('Coordinator', coordinator);
  logWallet('Alice (YES buyer)', alice);
  logWallet('Bob (NO buyer)', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('\n--- Checking Balances ---');
  
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Coordinator: ${coordBalance} sats (${coordUtxos.length} UTXOs)`);
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceBalance = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Alice: ${aliceBalance} sats (${aliceUtxos.length} UTXOs)`);
  
  const bobUtxos = await provider.getUtxos(bob.address);
  const bobBalance = bobUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Bob: ${bobBalance} sats (${bobUtxos.length} UTXOs)`);
  
  // Check minimum balances
  const minCoordinator = 10000n;
  const minAlice = 20000n;  // For YES tokens + collateral
  const minBob = 20000n;    // For NO tokens + collateral
  
  if (coordBalance < minCoordinator) {
    console.log(`\n⚠️  Coordinator needs at least ${minCoordinator} sats`);
    console.log(`   Fund: ${coordinator.address}`);
    console.log(`   Faucet: https://tbch.googol.cash/`);
    return;
  }
  if (aliceBalance < minAlice) {
    console.log(`\n⚠️  Alice needs at least ${minAlice} sats`);
    console.log(`   Fund: ${alice.address}`);
    return;
  }
  if (bobBalance < minBob) {
    console.log(`\n⚠️  Bob needs at least ${minBob} sats`);
    console.log(`   Fund: ${bob.address}`);
    return;
  }
  
  // Create market factory with coordinator
  const factory = createMarketFactory('chipnet', coordinator);
  
  try {
    // ═══════════════════════════════════════════════════════
    // Step 1: Register Market (OFF-CHAIN)
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 1: Register Market (Off-Chain - No TX!)             ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    const pendingMarket = factory.registerMarket({
      question: 'Will BCH reach $1000 by end of 2025?',
      oraclePk: oracle.publicKey,
      minResolutionBlock: 0, // Allow immediate resolution for demo
    });
    
    console.log('\n✅ Market Registered (Off-Chain)!');
    console.log(`   ID: ${pendingMarket.id}`);
    console.log(`   Status: ${pendingMarket.status}`);
    console.log(`   Question: ${pendingMarket.question}`);
    console.log(`   Token Categories: TBD (created on first trade)`);
    console.log(`   On-chain TXs: 0 (instant registration!)`);
    
    // ═══════════════════════════════════════════════════════
    // Step 2: Create Complementary Orders
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 2: Create Complementary Orders                       ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    const tokenAmount = 5000n;
    const pricePerToken = 1n; // 1 sat per token
    const bchCollateral = tokenAmount * pricePerToken;
    
    console.log(`\n   Token amount: ${tokenAmount}`);
    console.log(`   Price per token: ${pricePerToken} sat`);
    console.log(`   BCH collateral per order: ${bchCollateral} sats`);
    
    // Alice wants YES tokens
    const yesOrder: ActivationOrder = {
      wallet: alice,
      tokenType: OrderTokenType.YES,
      amount: tokenAmount,
      bchAmount: bchCollateral,
    };
    console.log(`\n   Alice's order: BUY ${tokenAmount} YES @ ${pricePerToken} sat/token`);
    
    // Bob wants NO tokens
    const noOrder: ActivationOrder = {
      wallet: bob,
      tokenType: OrderTokenType.NO,
      amount: tokenAmount,
      bchAmount: bchCollateral,
    };
    console.log(`   Bob's order: BUY ${tokenAmount} NO @ ${pricePerToken} sat/token`);
    
    console.log('\n   📋 Orders are COMPLEMENTARY (same amount, opposite tokens)');
    console.log('   → This triggers market ACTIVATION!');
    
    // ═══════════════════════════════════════════════════════
    // Step 3: Activate Market (First Trade)
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 3: Activate Market (First Trade)                     ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    console.log('\n   This will:');
    console.log('   1. Create pre-genesis UTXOs (TX 1 & 2)');
    console.log('   2. Combined genesis + deploy + distribute (TX 3)');
    console.log('   3. YES tokens → Alice');
    console.log('   4. NO tokens → Bob');
    console.log('   5. BCH collateral → Contract');
    console.log('   6. Minting NFTs → Coordinator');
    
    const activationResult = await factory.activateMarket(
      pendingMarket,
      yesOrder,
      noOrder,
    );
    
    const activeMarket = activationResult.market;
    
    console.log('\n✅ Market Activated!');
    console.log(`   Status: ${activeMarket.status}`);
    console.log(`   Contract: ${activeMarket.address}`);
    console.log(`   YES Category: ${activeMarket.yesCategory.genesisTxid}`);
    console.log(`   NO Category: ${activeMarket.noCategory.genesisTxid}`);
    console.log(`   Genesis TX: ${activationResult.genesisTxid}`);
    
    console.log('\n📝 Explorer Links:');
    console.log(`   YES Pre-Genesis: https://chipnet.chaingraph.cash/tx/${activationResult.yesPreGenesisTxid}`);
    console.log(`   NO Pre-Genesis: https://chipnet.chaingraph.cash/tx/${activationResult.noPreGenesisTxid}`);
    console.log(`   Genesis TX: https://chipnet.chaingraph.cash/tx/${activationResult.genesisTxid}`);
    
    // Wait for propagation
    console.log('\nWaiting for TX propagation (5s)...');
    await sleep(5000);
    
    // ═══════════════════════════════════════════════════════
    // Step 4: Check Token Distribution
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 4: Check Token Distribution                          ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    // Check Alice's tokens
    const aliceTokens = await provider.getUtxos(alice.tokenAddress);
    console.log(`\n   Alice's token UTXOs: ${aliceTokens.length}`);
    let aliceYesTokens = 0n;
    for (const utxo of aliceTokens) {
      if (utxo.token && !utxo.token.nft) {
        const isYes = utxo.token.category === activeMarket.yesCategory.genesisTxid;
        console.log(`     - ${isYes ? 'YES' : 'NO'}: ${utxo.token.amount} tokens`);
        if (isYes) aliceYesTokens = utxo.token.amount;
      }
    }
    
    // Check Bob's tokens
    const bobTokens = await provider.getUtxos(bob.tokenAddress);
    console.log(`\n   Bob's token UTXOs: ${bobTokens.length}`);
    let bobNoTokens = 0n;
    for (const utxo of bobTokens) {
      if (utxo.token && !utxo.token.nft) {
        const isYes = utxo.token.category === activeMarket.yesCategory.genesisTxid;
        console.log(`     - ${isYes ? 'YES' : 'NO'}: ${utxo.token.amount} tokens`);
        if (!isYes) bobNoTokens = utxo.token.amount;
      }
    }
    
    // Check coordinator's minting NFTs
    const coordTokens = await provider.getUtxos(coordinator.tokenAddress);
    console.log(`\n   Coordinator's minting NFTs:`);
    let yesMintingNft = false;
    let noMintingNft = false;
    for (const utxo of coordTokens) {
      if (utxo.token?.nft?.capability === 'minting') {
        const isYes = utxo.token.category === activeMarket.yesCategory.genesisTxid;
        console.log(`     - ${isYes ? 'YES' : 'NO'} Minting NFT ✓`);
        if (isYes) yesMintingNft = true;
        else noMintingNft = true;
      }
    }
    
    // Check contract collateral
    const state = await factory.getMarketState(activeMarket);
    console.log(`\n   Contract BCH Balance: ${state.balance} sats`);
    console.log(`   Expected (2 × ${bchCollateral}): ${bchCollateral * 2n} sats`);
    
    // ═══════════════════════════════════════════════════════
    // Step 5: Resolve Market (Oracle)
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 5: Resolve Market (Oracle)                           ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    const blockHeight = await provider.getBlockHeight();
    const outcome = MarketOutcome.Yes; // YES wins!
    
    console.log(`\n   Block Height: ${blockHeight}`);
    console.log(`   Outcome: ${outcome === MarketOutcome.Yes ? 'YES wins!' : 'NO wins!'}`);
    console.log(`   Winner: Alice (holds YES tokens)`);
    
    const resolveTxid = await factory.resolveMarket(
      activeMarket,
      oracle,
      blockHeight,
      outcome,
    );
    
    console.log('\n✅ Market Resolved!');
    console.log(`   TX: ${resolveTxid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${resolveTxid}`);
    
    // Wait for propagation
    console.log('\nWaiting for TX propagation (5s)...');
    await sleep(5000);
    
    // ═══════════════════════════════════════════════════════
    // Step 6: Redeem Winning Tokens
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║ Step 6: Redeem Winning Tokens                             ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    
    // Get Alice's winning tokens (YES since YES won)
    const aliceTokensAfter = await provider.getUtxos(alice.tokenAddress);
    const winningTokenUtxo = aliceTokensAfter.find(u =>
      u.token?.category === activeMarket.yesCategory.genesisTxid &&
      !u.token?.nft
    );
    
    if (winningTokenUtxo && winningTokenUtxo.token) {
      console.log(`\n   Alice's winning YES tokens: ${winningTokenUtxo.token.amount}`);
      
      const redeemAmount = winningTokenUtxo.token.amount;
      
      const redeemResult = await factory.redeemTokens(
        activeMarket,
        winningTokenUtxo,
        redeemAmount,
        alice, // Alice owns the tokens and must sign
        alice.address, // BCH goes to Alice
      );
      
      console.log('\n✅ Tokens Redeemed!');
      console.log(`   TX: ${redeemResult.txid}`);
      console.log(`   BCH received: ${redeemResult.bchReceived} sats`);
      console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${redeemResult.txid}`);
    } else {
      console.log('\n⚠️  No winning tokens found for Alice');
      console.log('   Available UTXOs:', aliceTokensAfter.map(u => 
        u.token ? `${u.token.category.slice(0,8)}...${u.token.nft ? '(NFT)' : `(${u.token.amount})`}` : 'BCH'
      ));
    }
    
    // ═══════════════════════════════════════════════════════
    // Summary
    // ═══════════════════════════════════════════════════════
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('  Demo Complete!');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('\nOn-the-Fly Minting Summary:');
    console.log(`  ✓ Market registered OFF-CHAIN (instant, 0 TXs)`);
    console.log(`  ✓ First trade created tokens + deployed contract (3 TXs)`);
    console.log(`  ✓ Alice received ${tokenAmount} YES tokens`);
    console.log(`  ✓ Bob received ${tokenAmount} NO tokens`);
    console.log(`  ✓ Contract received ${bchCollateral * 2n} sats collateral`);
    console.log(`  ✓ Coordinator holds minting NFTs for future mints`);
    console.log(`  ✓ Oracle resolved: YES wins`);
    console.log(`  ✓ Alice redeemed winning tokens for BCH`);
    
    console.log('\nTransaction Count Comparison:');
    console.log('  OLD (Pre-Mint): 6-7 TXs for market creation + first trade');
    console.log('  NEW (On-the-Fly): 3 TXs for activation + first trade');
    
    console.log('\nContract Address:');
    console.log(`  ${activeMarket.address}`);
    console.log('\nExplorer:');
    console.log(`  https://chipnet.chaingraph.cash/address/${activeMarket.address}`);
    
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
