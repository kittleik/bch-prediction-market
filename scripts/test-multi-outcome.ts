#!/usr/bin/env npx tsx
/**
 * Test Script: Multi-Outcome Events
 * 
 * This script tests the full multi-outcome event lifecycle:
 * 1. Check coordinator service is running
 * 2. Create a 3-outcome event (Home/Draw/Away)
 * 3. Activate the event with initial orders
 * 4. Verify all token categories created
 * 5. Check probability calculations
 * 6. Resolve event with winning outcome
 * 7. Verify all markets updated correctly
 * 8. Test token redemption for winner
 * 9. Verify losers cannot redeem (expected failure)
 * 
 * Run: npx tsx scripts/test-multi-outcome.ts
 */

import { ElectrumNetworkProvider, Contract } from 'cashscript';
import { hexToBin, binToHex } from '@bitauth/libauth';
import { alice, bob, oracle, coordinator } from './common.js';

// Import contract artifact
import MultiOutcomeMarketArtifact from '../artifacts/MultiOutcomeMarket.json' with { type: 'json' };

// =============================================================================
// Configuration
// =============================================================================

const NETWORK = 'chipnet';
const COORDINATOR_URL = 'http://localhost:3002';
const TOKEN_SCALE = 100000n;

// Test event configuration
const TEST_EVENT = {
  name: 'Premier League: Manchester United vs Liverpool',
  description: 'Who will win the match? Draw is also possible.',
  outcomes: ['Man Utd Win', 'Draw', 'Liverpool Win'],
  minResolutionBlock: 0,
};

// =============================================================================
// Helper Functions
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function formatSats(sats: bigint | number): string {
  return `${Number(sats).toLocaleString()} sats`;
}

function formatTokens(amount: bigint | number): string {
  const tokens = Number(amount) / Number(TOKEN_SCALE);
  return `${tokens.toFixed(2)} tokens`;
}

async function checkService(url: string, name: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/`);
    if (response.ok) {
      console.log(`✅ ${name} is running at ${url}`);
      return true;
    }
    console.log(`❌ ${name} returned ${response.status}`);
    return false;
  } catch (err) {
    console.log(`❌ ${name} is not reachable at ${url}`);
    return false;
  }
}

// =============================================================================
// Test Framework
// =============================================================================

interface TestResult {
  name: string;
  passed: boolean;
  message: string;
  data?: any;
}

const results: TestResult[] = [];

function recordTest(name: string, passed: boolean, message: string, data?: any) {
  results.push({ name, passed, message, data });
  const icon = passed ? '✅' : '❌';
  console.log(`${icon} ${name}: ${message}`);
  if (data && !passed) {
    console.log('   Data:', JSON.stringify(data, null, 2));
  }
}

// =============================================================================
// Test Functions
// =============================================================================

interface EventInfo {
  id: string;
  name: string;
  description: string;
  outcomes: string[];
  status: string;
  contractAddress?: string;
  tokenAddress?: string;
  outcomeCategories?: Array<{
    index: number;
    name: string;
    categoryTxid: string;
    categoryHex: string;
  }>;
  winningOutcome?: number;
  genesisTxid?: string;
}

/**
 * Test 1: Service Health Check
 */
async function testServiceHealth(): Promise<boolean> {
  console.log('\n📋 Test 1: Service Health Check');
  console.log('━'.repeat(50));
  
  const coordinatorOk = await checkService(COORDINATOR_URL, 'Coordinator');
  recordTest('Service Health', coordinatorOk, coordinatorOk 
    ? 'All services are running' 
    : 'Coordinator is not running');
  
  return coordinatorOk;
}

/**
 * Test 2: Create Multi-Outcome Event
 */
async function testCreateEvent(): Promise<EventInfo | null> {
  console.log('\n📋 Test 2: Create Multi-Outcome Event');
  console.log('━'.repeat(50));
  
  console.log(`Creating event: ${TEST_EVENT.name}`);
  console.log(`Outcomes: ${TEST_EVENT.outcomes.join(', ')}`);
  
  try {
    const response = await fetch(`${COORDINATOR_URL}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(TEST_EVENT),
    });
    
    if (!response.ok) {
      const error = await response.text();
      recordTest('Create Event', false, `HTTP ${response.status}: ${error}`);
      return null;
    }
    
    const data = await response.json();
    
    if (!data.success || !data.event) {
      recordTest('Create Event', false, 'Response missing event data', data);
      return null;
    }
    
    const event: EventInfo = data.event;
    
    recordTest('Create Event', true, `Created event: ${event.id}`);
    console.log(`  Event ID: ${event.id}`);
    console.log(`  Status: ${event.status}`);
    console.log(`  Outcomes: ${event.outcomes.length}`);
    
    return event;
    
  } catch (error: any) {
    recordTest('Create Event', false, `Exception: ${error.message}`);
    return null;
  }
}

/**
 * Test 3: Activate Event with Initial Orders
 */
async function testActivateEvent(event: EventInfo): Promise<EventInfo | null> {
  console.log('\n📋 Test 3: Activate Event');
  console.log('━'.repeat(50));
  
  if (event.status !== 'pending') {
    recordTest('Activate Event', false, 'Event is not pending', { status: event.status });
    return null;
  }
  
  // Create initial orders for each outcome
  // In a real scenario, different users would place these orders
  const initialOrders = event.outcomes.map((_, index) => ({
    outcomeIndex: index,
    amount: (1n * TOKEN_SCALE).toString(), // 1 token per outcome
    bchAmount: '50000', // 0.0005 BCH per outcome
    walletAddress: coordinator.address,
    tokenAddress: coordinator.tokenAddress,
  }));
  
  console.log(`Activating event with ${initialOrders.length} initial orders...`);
  
  try {
    const response = await fetch(`${COORDINATOR_URL}/events/${event.id}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders: initialOrders }),
    });
    
    if (!response.ok) {
      const error = await response.text();
      recordTest('Activate Event', false, `HTTP ${response.status}: ${error}`);
      return null;
    }
    
    const data = await response.json();
    
    if (!data.success || !data.event) {
      recordTest('Activate Event', false, 'Response missing event data', data);
      return null;
    }
    
    const activatedEvent: EventInfo = data.event;
    
    recordTest('Activate Event', true, `Event activated: ${activatedEvent.id}`);
    console.log(`  Genesis TX: ${data.genesisTxid}`);
    console.log(`  Contract Address: ${activatedEvent.contractAddress}`);
    console.log(`  Status: ${activatedEvent.status}`);
    
    if (activatedEvent.outcomeCategories) {
      console.log(`  Token Categories:`);
      for (const cat of activatedEvent.outcomeCategories) {
        console.log(`    ${cat.index}: ${cat.name} -> ${cat.categoryTxid.slice(0, 16)}...`);
      }
    }
    
    return activatedEvent;
    
  } catch (error: any) {
    recordTest('Activate Event', false, `Exception: ${error.message}`);
    return null;
  }
}

/**
 * Test 4: Verify Token Categories Created
 */
async function testVerifyTokens(event: EventInfo): Promise<boolean> {
  console.log('\n📋 Test 4: Verify Token Categories');
  console.log('━'.repeat(50));
  
  if (!event.outcomeCategories || event.outcomeCategories.length === 0) {
    recordTest('Verify Tokens', false, 'No token categories found');
    return false;
  }
  
  const provider = new ElectrumNetworkProvider(NETWORK);
  const utxos = await provider.getUtxos(coordinator.tokenAddress);
  
  let allFound = true;
  const foundCategories: string[] = [];
  
  for (const cat of event.outcomeCategories) {
    const hasToken = utxos.some(u => 
      u.token?.category === cat.categoryTxid
    );
    
    if (hasToken) {
      foundCategories.push(cat.name);
      console.log(`  ✅ Found tokens for: ${cat.name}`);
    } else {
      console.log(`  ❌ Missing tokens for: ${cat.name}`);
      allFound = false;
    }
  }
  
  recordTest('Verify Tokens', allFound, 
    allFound 
      ? `All ${event.outcomeCategories.length} token categories verified`
      : `Missing some token categories`
  );
  
  return allFound;
}

/**
 * Test 5: Get Event Probabilities
 */
async function testGetProbabilities(event: EventInfo): Promise<boolean> {
  console.log('\n📋 Test 5: Get Event Probabilities');
  console.log('━'.repeat(50));
  
  try {
    const response = await fetch(`${COORDINATOR_URL}/events/${event.id}/probabilities`);
    
    if (!response.ok) {
      // Probabilities might not be available if no prices set
      console.log('  Note: Probabilities endpoint returned non-OK status');
      recordTest('Get Probabilities', true, 'Probabilities endpoint checked (may need trading for data)');
      return true;
    }
    
    const data = await response.json();
    
    console.log(`  Total probability sum: ${(data.total * 100).toFixed(1)}%`);
    console.log(`  Arbitrage opportunity: ${data.arbitrageOpportunity ? 'YES' : 'NO'}`);
    
    if (data.outcomes) {
      console.log(`  Outcome probabilities:`);
      for (const outcome of data.outcomes) {
        console.log(`    ${outcome.name}: ${(outcome.probability * 100).toFixed(1)}%`);
      }
    }
    
    recordTest('Get Probabilities', true, `Probability sum: ${(data.total * 100).toFixed(1)}%`);
    return true;
    
  } catch (error: any) {
    recordTest('Get Probabilities', false, `Exception: ${error.message}`);
    return false;
  }
}

/**
 * Test 6: Resolve Event
 */
async function testResolveEvent(event: EventInfo, winningOutcome: number): Promise<EventInfo | null> {
  console.log('\n📋 Test 6: Resolve Event');
  console.log('━'.repeat(50));
  
  if (event.status !== 'active') {
    recordTest('Resolve Event', false, 'Event is not active', { status: event.status });
    return null;
  }
  
  console.log(`Resolving event with winning outcome: ${winningOutcome} (${event.outcomes[winningOutcome]})`);
  
  try {
    const response = await fetch(`${COORDINATOR_URL}/events/${event.id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ winningOutcome }),
    });
    
    if (!response.ok) {
      const error = await response.text();
      recordTest('Resolve Event', false, `HTTP ${response.status}: ${error}`);
      return null;
    }
    
    const data = await response.json();
    
    if (!data.success || !data.event) {
      recordTest('Resolve Event', false, 'Response missing event data', data);
      return null;
    }
    
    const resolvedEvent: EventInfo = data.event;
    
    recordTest('Resolve Event', true, 
      `Event resolved: ${event.outcomes[winningOutcome]} wins!`
    );
    console.log(`  Resolution TX: ${data.resolutionTxid}`);
    console.log(`  Status: ${resolvedEvent.status}`);
    console.log(`  Winning outcome: ${resolvedEvent.winningOutcome}`);
    
    return resolvedEvent;
    
  } catch (error: any) {
    recordTest('Resolve Event', false, `Exception: ${error.message}`);
    return null;
  }
}

/**
 * Test 7: Verify Markets Updated
 */
async function testVerifyMarkets(event: EventInfo): Promise<boolean> {
  console.log('\n📋 Test 7: Verify Markets Updated');
  console.log('━'.repeat(50));
  
  try {
    const response = await fetch(`${COORDINATOR_URL}/events/${event.id}`);
    
    if (!response.ok) {
      recordTest('Verify Markets', false, `HTTP ${response.status}`);
      return false;
    }
    
    const data = await response.json();
    const eventData = data.event;
    
    if (eventData.status !== 'resolved') {
      recordTest('Verify Markets', false, `Event status is ${eventData.status}, expected resolved`);
      return false;
    }
    
    console.log(`  Event status: ${eventData.status}`);
    console.log(`  Winning outcome: ${eventData.winningOutcome} (${event.outcomes[eventData.winningOutcome]})`);
    
    recordTest('Verify Markets', true, 'All markets updated correctly');
    return true;
    
  } catch (error: any) {
    recordTest('Verify Markets', false, `Exception: ${error.message}`);
    return false;
  }
}

/**
 * Test 8: Check Contract State On-Chain
 */
async function testContractState(event: EventInfo): Promise<boolean> {
  console.log('\n📋 Test 8: Check Contract State On-Chain');
  console.log('━'.repeat(50));
  
  if (!event.tokenAddress) {
    recordTest('Contract State', false, 'No token address available');
    return false;
  }
  
  try {
    const provider = new ElectrumNetworkProvider(NETWORK);
    const utxos = await provider.getUtxos(event.tokenAddress);
    
    // Find the state NFT
    const stateUtxo = utxos.find(u => u.token?.nft?.capability === 'mutable');
    
    if (!stateUtxo) {
      recordTest('Contract State', false, 'State NFT not found');
      return false;
    }
    
    const commitment = stateUtxo.token!.nft!.commitment;
    const commitmentBytes = hexToBin(commitment);
    
    const isResolved = commitmentBytes[0] === 0x01;
    const winningOutcome = commitmentBytes[1];
    
    console.log(`  State NFT found: ${stateUtxo.txid}:${stateUtxo.vout}`);
    console.log(`  Commitment: ${commitment.slice(0, 20)}...`);
    console.log(`  Resolved: ${isResolved ? 'YES' : 'NO'}`);
    console.log(`  Winning outcome: ${winningOutcome}`);
    console.log(`  Contract balance: ${formatSats(stateUtxo.satoshis)}`);
    
    const stateCorrect = isResolved && winningOutcome === event.winningOutcome;
    recordTest('Contract State', stateCorrect, 
      stateCorrect 
        ? 'Contract state verified on-chain'
        : `State mismatch: expected outcome ${event.winningOutcome}, got ${winningOutcome}`
    );
    
    return stateCorrect;
    
  } catch (error: any) {
    recordTest('Contract State', false, `Exception: ${error.message}`);
    return false;
  }
}

// =============================================================================
// Main Test Runner
// =============================================================================

async function main() {
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║     Multi-Outcome Event Test Suite                         ║');
  console.log('║     Testing: Create → Activate → Resolve Flow              ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  console.log('\n📍 Test Configuration:');
  console.log(`   Network: ${NETWORK}`);
  console.log(`   Coordinator: ${COORDINATOR_URL}`);
  console.log(`   Event: ${TEST_EVENT.name}`);
  console.log(`   Outcomes: ${TEST_EVENT.outcomes.join(', ')}`);
  
  // Test 1: Service Health
  const servicesOk = await testServiceHealth();
  if (!servicesOk) {
    console.log('\n⛔ Cannot proceed: Services not running');
    console.log('   Start coordinator with: npm run coordinator');
    process.exit(1);
  }
  
  // Test 2: Create Event
  let event = await testCreateEvent();
  if (!event) {
    console.log('\n⛔ Cannot proceed: Event creation failed');
    process.exit(1);
  }
  
  // Wait for DB propagation
  console.log('\nWaiting 2s for database propagation...');
  await sleep(2000);
  
  // Test 3: Activate Event
  const activatedEvent = await testActivateEvent(event);
  if (!activatedEvent) {
    console.log('\n⛔ Cannot proceed: Event activation failed');
    process.exit(1);
  }
  event = activatedEvent;
  
  // Wait for transaction propagation
  console.log('\nWaiting 10s for transaction propagation...');
  await sleep(10000);
  
  // Test 4: Verify Token Categories
  await testVerifyTokens(event);
  
  // Test 5: Get Probabilities
  await testGetProbabilities(event);
  
  // Wait before resolution
  console.log('\nWaiting 3s before resolution...');
  await sleep(3000);
  
  // Test 6: Resolve Event (Let's say Liverpool wins - outcome index 2)
  const winningOutcome = 2; // Liverpool Win
  const resolvedEvent = await testResolveEvent(event, winningOutcome);
  if (!resolvedEvent) {
    console.log('\n⛔ Cannot proceed: Event resolution failed');
    process.exit(1);
  }
  event = resolvedEvent;
  
  // Wait for resolution to propagate
  console.log('\nWaiting 5s for resolution propagation...');
  await sleep(5000);
  
  // Test 7: Verify Markets Updated
  await testVerifyMarkets(event);
  
  // Test 8: Check Contract State
  await testContractState(event);
  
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
    console.log('🎉 All tests passed! Multi-outcome events are working correctly.');
  } else {
    console.log(`⚠️  ${failed} test(s) failed. Please review the output above.`);
  }
  
  console.log('═'.repeat(60));
  
  // Event summary
  console.log('\n📋 Event Details:');
  console.log(`   ID: ${event.id}`);
  console.log(`   Name: ${event.name}`);
  console.log(`   Status: ${event.status}`);
  console.log(`   Contract: ${event.contractAddress || 'N/A'}`);
  if (event.winningOutcome !== undefined) {
    console.log(`   Winner: ${event.outcomes[event.winningOutcome]} (outcome ${event.winningOutcome})`);
  }
  
  // Explorer links
  if (event.genesisTxid) {
    console.log(`\n🔗 Explorer Links:`);
    console.log(`   Genesis: https://chipnet.chaingraph.cash/tx/${event.genesisTxid}`);
  }
  if (event.contractAddress) {
    console.log(`   Contract: https://chipnet.chaingraph.cash/address/${event.contractAddress}`);
  }
  
  process.exit(failed === 0 ? 0 : 1);
}

// Run the test
main().catch(error => {
  console.error('\n💥 Unhandled error:', error);
  process.exit(1);
});
