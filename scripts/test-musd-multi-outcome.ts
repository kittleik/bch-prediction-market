/**
 * Test script for MUSD-based multi-outcome market lifecycle
 * 
 * Tests the full flow of a multi-outcome prediction market using MUSD as collateral:
 * 1. Create multi-outcome event via coordinator API
 * 2. Activate event with MUSD collateral (creates outcome tokens)
 * 3. Verify token distribution for each outcome
 * 4. Resolve event with oracle signature
 * 5. Redeem winning tokens for MUSD
 * 
 * Prerequisites:
 * - Run `npm run mint:tmusd` first to create tMUSD tokens
 * - Start coordinator: `npm run coordinator`
 * - Ensure coordinator has sufficient tMUSD
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import {
  NETWORK,
  coordinator,
  alice,
  bob,
  oracle,
  logWallet,
  type Wallet,
} from './common.js';

// Get directory paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Configuration
const COORDINATOR_URL = 'http://localhost:3002';
const MUSD_DECIMALS = 6;

// Test event: 2024 US Presidential Election (hypothetical)
const EVENT_NAME = 'Test Multi-Outcome Event';
const EVENT_DESCRIPTION = 'Who will win the hypothetical election?';
const OUTCOMES = ['Candidate A', 'Candidate B', 'Candidate C', 'Other'];
const WINNING_OUTCOME_INDEX = 1; // Candidate B wins

// Token amounts per outcome
const TOKEN_AMOUNTS = [5000n, 8000n, 3000n, 2000n]; // Different amounts for each outcome
const PRICE_PER_TOKEN = 250000n; // 0.25 tMUSD per token (6 decimals)

// Helper functions
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function formatMusd(amount: bigint): string {
  const wholePart = amount / BigInt(10 ** MUSD_DECIMALS);
  const fracPart = amount % BigInt(10 ** MUSD_DECIMALS);
  return `${wholePart}.${fracPart.toString().padStart(MUSD_DECIMALS, '0')} tMUSD`;
}

interface TmusdConfig {
  category: string;
  categoryTxid: string;
  decimals: number;
  name: string;
}

function loadTmusdConfig(): TmusdConfig {
  const configPath = join(__dirname, 'tmusd-config.json');
  if (!existsSync(configPath)) {
    throw new Error('tMUSD config not found. Run `npm run mint:tmusd` first.');
  }
  return JSON.parse(readFileSync(configPath, 'utf-8'));
}

// Test result tracking
interface TestResult {
  name: string;
  passed: boolean;
  message: string;
}
const results: TestResult[] = [];

function recordTest(name: string, passed: boolean, message: string) {
  results.push({ name, passed, message });
  console.log(`${passed ? '✅' : '❌'} ${name}: ${message}`);
}

async function checkCoordinatorHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${COORDINATOR_URL}/`);
    return response.ok;
  } catch {
    return false;
  }
}

async function getMusdBalance(provider: ElectrumNetworkProvider, wallet: Wallet, musdCategory: string): Promise<bigint> {
  const utxos = await provider.getUtxos(wallet.tokenAddress);
  return utxos
    .filter(u => u.token?.category === musdCategory)
    .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
}

async function main() {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║  BCH Prediction Market - MUSD Multi-Outcome Market Test    ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log('');
  
  // Load tMUSD config
  const musdConfig = loadTmusdConfig();
  console.log(`tMUSD Category: ${musdConfig.categoryTxid}`);
  
  // Check coordinator
  console.log('\n--- Checking Coordinator ---');
  const coordinatorHealthy = await checkCoordinatorHealth();
  if (!coordinatorHealthy) {
    console.error('❌ Coordinator not running. Start with: npm run coordinator');
    process.exit(1);
  }
  console.log('✅ Coordinator is running');
  
  // Show wallets
  console.log('\n--- Wallets ---');
  logWallet('Coordinator', coordinator);
  logWallet('Alice', alice);
  logWallet('Bob', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  console.log('\n--- Checking Balances ---');
  
  // BCH balances
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Coordinator BCH: ${coordBalance} sats (${coordUtxos.length} UTXOs)`);
  
  // MUSD balances
  const coordMusdBalance = await getMusdBalance(provider, coordinator, musdConfig.categoryTxid);
  console.log(`Coordinator tMUSD: ${formatMusd(coordMusdBalance)}`);
  
  // Calculate required MUSD
  const totalTokens = TOKEN_AMOUNTS.reduce((sum, amt) => sum + amt, 0n);
  const requiredMusd = totalTokens * PRICE_PER_TOKEN;
  console.log(`\nTotal tokens across outcomes: ${totalTokens}`);
  console.log(`Required tMUSD for activation: ${formatMusd(requiredMusd)}`);
  
  if (coordMusdBalance < requiredMusd) {
    console.error(`\n❌ Coordinator needs more tMUSD!`);
    console.error(`   Required: ${formatMusd(requiredMusd)}`);
    console.error(`   Available: ${formatMusd(coordMusdBalance)}`);
    console.error(`   Run: npm run mint:tmusd -- distribute`);
    process.exit(1);
  }
  
  // Check BCH for dust outputs (need BCH for transaction fees and dust)
  const bchNeeded = 100000n; // 100k sats for pre-genesis, dust outputs, and fees
  if (coordBalance < bchNeeded) {
    console.error(`\n❌ Coordinator needs more BCH for dust outputs!`);
    console.error(`   Required: ${bchNeeded} sats`);
    console.error(`   Available: ${coordBalance} sats`);
    console.error(`   Fund: ${coordinator.address}`);
    process.exit(1);
  }
  
  // =============================================================================
  // Test 1: Create Multi-Outcome Event
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 1: Create Multi-Outcome Event                        ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  let eventId: string;
  try {
    const createResponse = await fetch(`${COORDINATOR_URL}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: EVENT_NAME,
        description: EVENT_DESCRIPTION,
        outcomes: OUTCOMES,
        minResolutionBlock: 0, // Allow immediate resolution for testing
      }),
    });
    
    if (!createResponse.ok) {
      const error = await createResponse.json();
      throw new Error(`HTTP ${createResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const createData = await createResponse.json();
    eventId = createData.event.id;
    
    console.log(`  Event ID: ${eventId}`);
    console.log(`  Name: ${createData.event.name}`);
    console.log(`  Outcomes: ${OUTCOMES.join(', ')}`);
    console.log(`  Status: ${createData.event.status}`);
    
    recordTest('Create Event', true, `Created event with ${OUTCOMES.length} outcomes`);
  } catch (error: any) {
    recordTest('Create Event', false, error.message);
    process.exit(1);
  }
  
  // =============================================================================
  // Test 2: Activate Event with MUSD
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 2: Activate Event with MUSD Collateral               ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  // Build orders for each outcome
  const orders = OUTCOMES.map((outcome, index) => ({
    outcomeIndex: index,
    amount: TOKEN_AMOUNTS[index].toString(),
    musdAmount: (TOKEN_AMOUNTS[index] * PRICE_PER_TOKEN).toString(),
    // Alternate between Alice and Bob for token recipients
    tokenAddress: index % 2 === 0 ? alice.tokenAddress : bob.tokenAddress,
  }));
  
  console.log('  Orders:');
  for (const order of orders) {
    const recipient = order.tokenAddress === alice.tokenAddress ? 'Alice' : 'Bob';
    console.log(`    ${OUTCOMES[order.outcomeIndex]}: ${order.amount} tokens -> ${recipient}`);
    console.log(`      MUSD: ${formatMusd(BigInt(order.musdAmount))}`);
  }
  
  let event: any;
  try {
    const activateResponse = await fetch(`${COORDINATOR_URL}/events/${eventId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders }),
    });
    
    if (!activateResponse.ok) {
      const error = await activateResponse.json();
      throw new Error(`HTTP ${activateResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const activateData = await activateResponse.json();
    event = activateData.event;
    
    console.log(`\n  ✅ Event activated!`);
    console.log(`  Contract: ${event.contractAddress}`);
    console.log(`  Genesis TX: ${activateData.genesisTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${activateData.genesisTxid}`);
    
    console.log('\n  Outcome Categories:');
    for (const oc of event.outcomeCategories || []) {
      console.log(`    ${oc.name}: ${oc.categoryTxid.slice(0, 20)}...`);
    }
    
    recordTest('Activate Event', true, `Genesis TX: ${activateData.genesisTxid.slice(0, 16)}...`);
  } catch (error: any) {
    recordTest('Activate Event', false, error.message);
    console.error('Activation error:', error);
    process.exit(1);
  }
  
  // Wait for propagation
  console.log('\n  Waiting for transaction propagation...');
  await sleep(5000);
  
  // =============================================================================
  // Test 3: Verify Token Distribution
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 3: Verify Token Distribution                         ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  try {
    // Check Alice's tokens (even outcomes: 0, 2)
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    
    // Check Bob's tokens (odd outcomes: 1, 3)
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    
    let allTokensCorrect = true;
    
    for (let i = 0; i < OUTCOMES.length; i++) {
      const outcomeCategory = event.outcomeCategories?.[i]?.categoryTxid;
      if (!outcomeCategory) continue;
      
      const expectedRecipient = i % 2 === 0 ? 'Alice' : 'Bob';
      const utxosToCheck = i % 2 === 0 ? aliceTokenUtxos : bobTokenUtxos;
      
      const tokens = utxosToCheck
        .filter(u => u.token?.category === outcomeCategory)
        .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
      
      const expected = TOKEN_AMOUNTS[i];
      const isCorrect = tokens >= expected;
      
      console.log(`  ${OUTCOMES[i]}: ${tokens} tokens (expected ${expected}) -> ${expectedRecipient} ${isCorrect ? '✅' : '❌'}`);
      
      if (!isCorrect) allTokensCorrect = false;
    }
    
    if (allTokensCorrect) {
      recordTest('Token Distribution', true, 'All outcomes have correct token distribution');
    } else {
      recordTest('Token Distribution', false, 'Some outcomes have incorrect token amounts');
    }
  } catch (error: any) {
    recordTest('Token Distribution', false, error.message);
  }
  
  // =============================================================================
  // Test 4: Resolve Event
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 4: Resolve Event                                     ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  console.log(`  Winning outcome: ${WINNING_OUTCOME_INDEX} (${OUTCOMES[WINNING_OUTCOME_INDEX]})`);
  
  try {
    const resolveResponse = await fetch(`${COORDINATOR_URL}/events/${eventId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        winningOutcome: WINNING_OUTCOME_INDEX,
      }),
    });
    
    if (!resolveResponse.ok) {
      const error = await resolveResponse.json();
      throw new Error(`HTTP ${resolveResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const resolveData = await resolveResponse.json();
    
    console.log(`  ✅ Event resolved!`);
    console.log(`  Winning outcome: ${resolveData.winningOutcomeName}`);
    console.log(`  Resolution TX: ${resolveData.resolutionTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${resolveData.resolutionTxid}`);
    
    recordTest('Resolve Event', true, `Winner: ${resolveData.winningOutcomeName}`);
  } catch (error: any) {
    recordTest('Resolve Event', false, error.message);
    console.error('Resolution error:', error);
  }
  
  // Wait for propagation
  console.log('\n  Waiting for resolution propagation...');
  await sleep(5000);
  
  // =============================================================================
  // Test 5: Redeem Winning Tokens for MUSD
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 5: Redeem Winning Tokens for MUSD                    ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  // Winning outcome 1 (Candidate B) goes to Bob (odd index)
  const winnerWallet = WINNING_OUTCOME_INDEX % 2 === 0 ? alice : bob;
  const winnerName = WINNING_OUTCOME_INDEX % 2 === 0 ? 'Alice' : 'Bob';
  
  console.log(`  Winner: ${winnerName}`);
  console.log(`  Winning outcome: ${OUTCOMES[WINNING_OUTCOME_INDEX]}`);
  
  try {
    const winningCategory = event.outcomeCategories?.[WINNING_OUTCOME_INDEX]?.categoryTxid;
    if (!winningCategory) {
      throw new Error('Winning category not found');
    }
    
    // Get winner's winning token UTXO
    const winnerTokenUtxos = await provider.getUtxos(winnerWallet.tokenAddress);
    const winningTokenUtxo = winnerTokenUtxos.find(u =>
      u.token?.category === winningCategory &&
      BigInt(u.token?.amount || 0) > 0n
    );
    
    if (!winningTokenUtxo) {
      throw new Error(`${winnerName} does not have any winning tokens to redeem`);
    }
    
    const redeemAmount = BigInt(winningTokenUtxo.token!.amount);
    console.log(`  ${winnerName}'s winning token UTXO: ${winningTokenUtxo.txid}:${winningTokenUtxo.vout}`);
    console.log(`  Amount to redeem: ${redeemAmount} tokens`);
    console.log(`  Expected MUSD payout: ${formatMusd(redeemAmount)}`);
    
    // Check winner's MUSD balance before redemption
    const winnerMusdBefore = await getMusdBalance(provider, winnerWallet, musdConfig.categoryTxid);
    console.log(`  ${winnerName}'s MUSD before: ${formatMusd(winnerMusdBefore)}`);
    
    const redeemResponse = await fetch(`${COORDINATOR_URL}/events/${eventId}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userAddress: winnerWallet.address,
        userTokenAddress: winnerWallet.tokenAddress,
        tokenUtxoTxid: winningTokenUtxo.txid,
        tokenUtxoVout: winningTokenUtxo.vout,
        amount: redeemAmount.toString(),
      }),
    });
    
    if (!redeemResponse.ok) {
      const error = await redeemResponse.json();
      throw new Error(`HTTP ${redeemResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const redeemData = await redeemResponse.json();
    
    console.log(`\n  ✅ Tokens redeemed!`);
    console.log(`  Redemption TX: ${redeemData.txid}`);
    console.log(`  MUSD received: ${redeemData.musdReceived} base units`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${redeemData.txid}`);
    
    recordTest('Redeem Tokens', true, `TX: ${redeemData.txid.slice(0, 16)}...`);
    
    // Wait and verify winner's new MUSD balance
    await sleep(3000);
    const winnerMusdAfter = await getMusdBalance(provider, winnerWallet, musdConfig.categoryTxid);
    console.log(`\n  ${winnerName}'s MUSD after: ${formatMusd(winnerMusdAfter)}`);
    console.log(`  MUSD received: ${formatMusd(winnerMusdAfter - winnerMusdBefore)}`);
    
  } catch (error: any) {
    recordTest('Redeem Tokens', false, error.message);
    console.error('Redemption error:', error);
  }
  
  // =============================================================================
  // Test Summary
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║                     TEST SUMMARY                           ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;
  const total = results.length;
  
  console.log(`\n📊 Results: ${passed}/${total} tests passed\n`);
  
  for (const result of results) {
    const icon = result.passed ? '✅' : '❌';
    console.log(`   ${icon} ${result.name}: ${result.message}`);
  }
  
  console.log('\n' + '═'.repeat(60));
  
  if (failed === 0) {
    console.log('🎉 All tests passed! MUSD multi-outcome market is working correctly.');
  } else {
    console.log(`⚠️  ${failed} test(s) failed. Check logs above for details.`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

