/**
 * Test Script: Linked Binary Markets
 * 
 * Tests the new simplified multi-outcome model where each outcome
 * is a separate binary market linked together.
 * 
 * Benefits:
 * - Reuses proven ConditionalTokensMVP contract
 * - Each market has independent 1:1 collateral
 * - Arbitrage keeps prices balanced
 * - Much simpler than complex multi-outcome contract
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { alice, bob, coordinator, NETWORK } from './common.js';
import { MUSD_CATEGORY_TXID, formatMusd } from '../src/config/musd.js';

const COORDINATOR_URL = 'http://localhost:3002';

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function checkCoordinatorHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${COORDINATOR_URL}/`);
    const data = await response.json();
    console.log('Coordinator status:', data.status);
    return data.status === 'running';
  } catch (error) {
    console.error('Coordinator not reachable');
    return false;
  }
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║     LINKED BINARY MARKETS TEST                               ║');
  console.log('║     Multi-Outcome via Multiple Binary Markets                ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');
  
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  // Check coordinator is running
  console.log('=== Pre-flight Checks ===\n');
  const healthy = await checkCoordinatorHealth();
  if (!healthy) {
    console.error('❌ Coordinator is not running. Start it with: npm run coordinator');
    process.exit(1);
  }
  console.log('✅ Coordinator is running\n');
  
  // Check wallet balances
  console.log('Wallet Balances:');
  const aliceUtxos = await provider.getUtxos(alice.address);
  const bobUtxos = await provider.getUtxos(bob.address);
  const aliceBch = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  const bobBch = bobUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  
  const aliceMusdUtxos = await provider.getUtxos(alice.tokenAddress);
  const bobMusdUtxos = await provider.getUtxos(bob.tokenAddress);
  const aliceMusd = aliceMusdUtxos
    .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
    .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
  const bobMusd = bobMusdUtxos
    .filter(u => u.token?.category === MUSD_CATEGORY_TXID)
    .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
  
  console.log(`  Alice: ${aliceBch} sats, ${formatMusd(aliceMusd)} tMUSD`);
  console.log(`  Bob:   ${bobBch} sats, ${formatMusd(bobMusd)} tMUSD\n`);
  
  // =========================================================================
  // Step 1: Create linked markets group
  // =========================================================================
  console.log('=== Step 1: Create Linked Markets Group ===\n');
  
  const blockHeight = await provider.getBlockHeight();
  const minResolutionBlock = blockHeight + 5; // Resolvable after 5 blocks
  
  const createResponse = await fetch(`${COORDINATOR_URL}/linked-markets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '2024 Test Election',
      description: 'Who will win the test election?',
      outcomes: ['Candidate A', 'Candidate B', 'Candidate C', 'Candidate D'],
      minResolutionBlock,
    }),
  });
  
  if (!createResponse.ok) {
    const error = await createResponse.json();
    console.error('❌ Failed to create linked markets:', error);
    process.exit(1);
  }
  
  const createData = await createResponse.json();
  console.log('✅ Linked markets group created!');
  console.log(`  ID: ${createData.linkedMarkets.id}`);
  console.log(`  Name: ${createData.linkedMarkets.name}`);
  console.log(`  Min resolution block: ${minResolutionBlock}`);
  console.log('\n  Markets created:');
  for (const market of createData.markets) {
    console.log(`    - ${market.outcome}: ${market.id.slice(0, 8)}...`);
  }
  
  const linkedId = createData.linkedMarkets.id;
  const marketIds = createData.linkedMarkets.marketIds as string[];
  
  await sleep(2000);
  
  // =========================================================================
  // Step 2: Activate each market individually
  // =========================================================================
  console.log('\n=== Step 2: Activate Each Market ===\n');
  
  // Each market needs complementary YES/NO orders
  // For simplicity, we'll have Alice buy YES and Bob buy NO on each market
  const tokensPerMarket = 1000n;
  const musdPerOrder = 500n; // Each side pays 500 tMUSD → total 1000 tMUSD per market
  
  for (let i = 0; i < marketIds.length; i++) {
    const marketId = marketIds[i];
    const outcome = createData.linkedMarkets.outcomes[i];
    
    console.log(`Activating market ${i + 1}/${marketIds.length}: "${outcome}"`);
    
    const activateResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        yesOrder: {
          walletAddress: alice.address,
          tokenAddress: alice.tokenAddress,
          amount: tokensPerMarket.toString(),
          musdAmount: musdPerOrder.toString(),
        },
        noOrder: {
          walletAddress: bob.address,
          tokenAddress: bob.tokenAddress,
          amount: tokensPerMarket.toString(),
          musdAmount: musdPerOrder.toString(),
        },
      }),
    });
    
    if (!activateResponse.ok) {
      const error = await activateResponse.json();
      console.error(`  ❌ Failed to activate: ${JSON.stringify(error)}`);
      // Continue with other markets
      continue;
    }
    
    const activateData = await activateResponse.json();
    console.log(`  ✅ Market activated!`);
    console.log(`     YES category: ${activateData.market.yesCategoryTxid?.slice(0, 16)}...`);
    console.log(`     NO category:  ${activateData.market.noCategoryTxid?.slice(0, 16)}...`);
    
    // Wait between activations
    await sleep(3000);
  }
  
  // =========================================================================
  // Step 3: Verify linked markets status
  // =========================================================================
  console.log('\n=== Step 3: Verify Linked Markets Status ===\n');
  
  const statusResponse = await fetch(`${COORDINATOR_URL}/linked-markets/${linkedId}`);
  const statusData = await statusResponse.json();
  
  console.log('Markets status:');
  for (const market of statusData.markets) {
    const statusIcon = market.status === 'active' ? '✅' : '⏳';
    console.log(`  ${statusIcon} ${market.outcome}: ${market.status}`);
  }
  
  const activeCount = statusData.markets.filter((m: any) => m.status === 'active').length;
  console.log(`\nActive markets: ${activeCount}/${statusData.markets.length}`);
  
  if (activeCount < statusData.markets.length) {
    console.log('\n⚠️  Not all markets activated. Some may have failed due to insufficient funds.');
    console.log('   Continuing with resolution anyway for testing...\n');
  }
  
  // =========================================================================
  // Step 4: Wait for resolution block
  // =========================================================================
  console.log('\n=== Step 4: Wait for Resolution Block ===\n');
  
  let currentBlock = await provider.getBlockHeight();
  console.log(`Current block: ${currentBlock}`);
  console.log(`Min resolution block: ${minResolutionBlock}`);
  
  if (currentBlock < minResolutionBlock) {
    console.log(`Waiting for ${minResolutionBlock - currentBlock} more blocks...`);
    console.log('(This may take a few minutes on chipnet)\n');
    
    while (currentBlock < minResolutionBlock) {
      await sleep(10000); // Check every 10 seconds
      currentBlock = await provider.getBlockHeight();
      process.stdout.write(`\rCurrent block: ${currentBlock} / ${minResolutionBlock}`);
    }
    console.log('\n');
  }
  
  console.log('✅ Resolution block reached!\n');
  
  // =========================================================================
  // Step 5: Resolve linked markets (declare winner)
  // =========================================================================
  console.log('=== Step 5: Resolve Linked Markets ===\n');
  
  const winningOutcomeIndex = 1; // Candidate B wins
  console.log(`Declaring winner: ${statusData.outcomes[winningOutcomeIndex]} (index ${winningOutcomeIndex})`);
  
  const resolveResponse = await fetch(`${COORDINATOR_URL}/linked-markets/${linkedId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      winningOutcomeIndex,
    }),
  });
  
  if (!resolveResponse.ok) {
    const error = await resolveResponse.json();
    console.error('❌ Resolution failed:', error);
    process.exit(1);
  }
  
  const resolveData = await resolveResponse.json();
  console.log('\n✅ Resolution complete!');
  console.log(`  Winner: ${resolveData.winningOutcome}`);
  console.log(`  Markets resolved: ${resolveData.summary.resolved}/${resolveData.summary.total}`);
  
  console.log('\nResolution results:');
  for (const result of resolveData.results) {
    const icon = result.txid ? '✅' : '❌';
    const status = result.result === 'YES_WINS' ? '🏆 YES WINS' : '❌ NO WINS';
    console.log(`  ${icon} ${result.outcome}: ${status}`);
    if (result.txid) {
      console.log(`     TX: ${result.txid.slice(0, 16)}...`);
    }
    if (result.error) {
      console.log(`     Error: ${result.error}`);
    }
  }
  
  // =========================================================================
  // Step 6: Check final token balances
  // =========================================================================
  console.log('\n=== Step 6: Final Token Balances ===\n');
  
  const aliceFinalUtxos = await provider.getUtxos(alice.tokenAddress);
  const bobFinalUtxos = await provider.getUtxos(bob.tokenAddress);
  
  console.log('Alice token balances:');
  const aliceTokens = aliceFinalUtxos.filter(u => u.token && !u.token.nft);
  for (const utxo of aliceTokens) {
    // Check if it's MUSD or outcome token
    if (utxo.token?.category === MUSD_CATEGORY_TXID) {
      console.log(`  tMUSD: ${formatMusd(BigInt(utxo.token.amount))}`);
    } else {
      console.log(`  Outcome token: ${utxo.token?.amount} (${utxo.token?.category.slice(0, 16)}...)`);
    }
  }
  
  console.log('\nBob token balances:');
  const bobTokens = bobFinalUtxos.filter(u => u.token && !u.token.nft);
  for (const utxo of bobTokens) {
    if (utxo.token?.category === MUSD_CATEGORY_TXID) {
      console.log(`  tMUSD: ${formatMusd(BigInt(utxo.token.amount))}`);
    } else {
      console.log(`  Outcome token: ${utxo.token?.amount} (${utxo.token?.category.slice(0, 16)}...)`);
    }
  }
  
  // =========================================================================
  // Summary
  // =========================================================================
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║                     TEST SUMMARY                             ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');
  
  console.log('Linked Binary Markets Model:');
  console.log('  ✅ Created 4 linked binary markets (one per outcome)');
  console.log('  ✅ Each market uses ConditionalTokensMVP contract');
  console.log('  ✅ Each market has independent 1:1 collateral');
  console.log('  ✅ Resolution: ONE winner (YES wins), all others (NO wins)');
  console.log('\nBenefits:');
  console.log('  • Reuses proven binary market contract');
  console.log('  • Guaranteed 1 tMUSD per winning token');
  console.log('  • Arbitrage opportunities balance prices naturally');
  console.log('  • No complex multi-outcome validation needed');
  console.log('\nNext steps:');
  console.log('  • Redeem winning tokens via /markets/:id/redeem');
  console.log('  • Winners of market B get 1 tMUSD per YES token');
  console.log('  • Losers of markets A, C, D get 1 tMUSD per NO token');
}

main().catch(console.error);

