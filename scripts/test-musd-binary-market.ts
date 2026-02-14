/**
 * Test script for MUSD-based binary market lifecycle
 * 
 * Tests the full flow of a binary (YES/NO) prediction market using MUSD as collateral:
 * 1. Create pending market via coordinator API
 * 2. Activate market with MUSD collateral (creates YES/NO tokens)
 * 3. Verify token distribution
 * 4. Resolve market with oracle signature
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
const INITIAL_TOKEN_AMOUNT = 10000n; // 10,000 tokens per side
const PRICE_PER_TOKEN = 500000n; // 0.50 tMUSD per token (6 decimals)
const MUSD_DECIMALS = 6;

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
  console.log('║  BCH Prediction Market - MUSD Binary Market Test           ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log('');
  
  // Load tMUSD config
  const musdConfig = loadTmusdConfig();
  console.log(`tMUSD Category: ${musdConfig.categoryTxid}`);
  console.log(`tMUSD Decimals: ${musdConfig.decimals}`);
  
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
  logWallet('Alice (YES buyer)', alice);
  logWallet('Bob (NO buyer)', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  console.log('\n--- Checking Balances ---');
  
  // BCH balances
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Coordinator BCH: ${coordBalance} sats`);
  
  // MUSD balances
  const coordMusdBalance = await getMusdBalance(provider, coordinator, musdConfig.categoryTxid);
  const aliceMusdBalance = await getMusdBalance(provider, alice, musdConfig.categoryTxid);
  const bobMusdBalance = await getMusdBalance(provider, bob, musdConfig.categoryTxid);
  
  console.log(`Coordinator tMUSD: ${formatMusd(coordMusdBalance)}`);
  console.log(`Alice tMUSD: ${formatMusd(aliceMusdBalance)}`);
  console.log(`Bob tMUSD: ${formatMusd(bobMusdBalance)}`);
  
  // Calculate required MUSD
  const requiredMusd = INITIAL_TOKEN_AMOUNT * PRICE_PER_TOKEN * 2n; // For both YES and NO orders
  console.log(`\nRequired tMUSD for activation: ${formatMusd(requiredMusd)}`);
  
  if (coordMusdBalance < requiredMusd) {
    console.error(`\n❌ Coordinator needs more tMUSD!`);
    console.error(`   Required: ${formatMusd(requiredMusd)}`);
    console.error(`   Available: ${formatMusd(coordMusdBalance)}`);
    console.error(`   Run: npm run mint:tmusd -- distribute`);
    process.exit(1);
  }
  
  // =============================================================================
  // Test 1: Create Pending Market
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 1: Create Pending Market                             ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  let marketId: string;
  try {
    const createResponse = await fetch(`${COORDINATOR_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Will Bitcoin Cash reach $500 by June 2026?',
        minResolutionBlock: 0, // Allow immediate resolution for testing
      }),
    });
    
    if (!createResponse.ok) {
      const error = await createResponse.json();
      throw new Error(`HTTP ${createResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const createData = await createResponse.json();
    marketId = createData.market.id;
    
    console.log(`  Market ID: ${marketId}`);
    console.log(`  Question: ${createData.market.question}`);
    console.log(`  Status: ${createData.market.status}`);
    
    recordTest('Create Market', true, `Created market ${marketId}`);
  } catch (error: any) {
    recordTest('Create Market', false, error.message);
    process.exit(1);
  }
  
  // =============================================================================
  // Test 2: Activate Market with MUSD
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 2: Activate Market with MUSD Collateral              ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  const musdPerOrder = INITIAL_TOKEN_AMOUNT * PRICE_PER_TOKEN;
  console.log(`  Token amount per side: ${INITIAL_TOKEN_AMOUNT}`);
  console.log(`  Price per token: ${formatMusd(PRICE_PER_TOKEN)}`);
  console.log(`  MUSD per order: ${formatMusd(musdPerOrder)}`);
  
  let market: any;
  try {
    const activateResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        yesOrder: {
          amount: INITIAL_TOKEN_AMOUNT.toString(),
          musdAmount: musdPerOrder.toString(),
          walletAddress: alice.address,
          tokenAddress: alice.tokenAddress,
        },
        noOrder: {
          amount: INITIAL_TOKEN_AMOUNT.toString(),
          musdAmount: musdPerOrder.toString(),
          walletAddress: bob.address,
          tokenAddress: bob.tokenAddress,
        },
      }),
    });
    
    if (!activateResponse.ok) {
      const error = await activateResponse.json();
      throw new Error(`HTTP ${activateResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const activateData = await activateResponse.json();
    market = activateData.market;
    
    const genesisTxid = activateData.transactions?.genesis || 'N/A';
    console.log(`\n  ✅ Market activated!`);
    console.log(`  Contract: ${market.contractAddress}`);
    console.log(`  YES category: ${market.yesCategoryTxid}`);
    console.log(`  NO category: ${market.noCategoryTxid}`);
    console.log(`  Genesis TX: ${genesisTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);
    
    recordTest('Activate Market', true, `Genesis TX: ${genesisTxid.slice(0, 16)}...`);
  } catch (error: any) {
    recordTest('Activate Market', false, error.message);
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
    // Check Alice's YES tokens
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const aliceYesTokens = aliceTokenUtxos
      .filter(u => u.token?.category === market.yesCategoryTxid)
      .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    
    console.log(`  Alice's YES tokens: ${aliceYesTokens}`);
    
    // Check Bob's NO tokens
    const bobTokenUtxos = await provider.getUtxos(bob.tokenAddress);
    const bobNoTokens = bobTokenUtxos
      .filter(u => u.token?.category === market.noCategoryTxid)
      .reduce((sum, u) => sum + BigInt(u.token?.amount || 0), 0n);
    
    console.log(`  Bob's NO tokens: ${bobNoTokens}`);
    
    if (aliceYesTokens >= INITIAL_TOKEN_AMOUNT && bobNoTokens >= INITIAL_TOKEN_AMOUNT) {
      recordTest('Token Distribution', true, `Alice: ${aliceYesTokens} YES, Bob: ${bobNoTokens} NO`);
    } else {
      recordTest('Token Distribution', false, `Expected ${INITIAL_TOKEN_AMOUNT} each`);
    }
  } catch (error: any) {
    recordTest('Token Distribution', false, error.message);
  }
  
  // =============================================================================
  // Test 4: Resolve Market (YES wins)
  // =============================================================================
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║  Test 4: Resolve Market (YES wins)                         ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  
  try {
    const resolveResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outcome: 1, // 1 = YES wins, so Alice can redeem
      }),
    });
    
    if (!resolveResponse.ok) {
      const error = await resolveResponse.json();
      throw new Error(`HTTP ${resolveResponse.status}: ${JSON.stringify(error)}`);
    }
    
    const resolveData = await resolveResponse.json();
    
    console.log(`  ✅ Market resolved!`);
    console.log(`  Winning outcome: ${resolveData.outcome}`);
    console.log(`  Resolution TX: ${resolveData.txid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${resolveData.txid}`);
    
    recordTest('Resolve Market', true, `Winner: YES, TX: ${resolveData.txid.slice(0, 16)}...`);
  } catch (error: any) {
    recordTest('Resolve Market', false, error.message);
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
  
  try {
    // Get Alice's YES token UTXO
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const yesTokenUtxo = aliceTokenUtxos.find(u =>
      u.token?.category === market.yesCategoryTxid &&
      BigInt(u.token?.amount || 0) > 0n
    );
    
    if (!yesTokenUtxo) {
      throw new Error('Alice does not have any YES tokens to redeem');
    }
    
    const redeemAmount = BigInt(yesTokenUtxo.token!.amount);
    console.log(`  Alice's YES token UTXO: ${yesTokenUtxo.txid}:${yesTokenUtxo.vout}`);
    console.log(`  Amount to redeem: ${redeemAmount} tokens`);
    console.log(`  Expected MUSD payout: ${formatMusd(redeemAmount)}`);
    
    // Check Alice's MUSD balance before redemption
    const aliceMusdBefore = await getMusdBalance(provider, alice, musdConfig.categoryTxid);
    console.log(`  Alice's MUSD before: ${formatMusd(aliceMusdBefore)}`);
    
    const redeemResponse = await fetch(`${COORDINATOR_URL}/markets/${marketId}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userAddress: alice.address,
        tokenUtxoTxid: yesTokenUtxo.txid,
        tokenUtxoVout: yesTokenUtxo.vout,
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
    
    // Wait and verify Alice's new MUSD balance
    await sleep(3000);
    const aliceMusdAfter = await getMusdBalance(provider, alice, musdConfig.categoryTxid);
    console.log(`\n  Alice's MUSD after: ${formatMusd(aliceMusdAfter)}`);
    console.log(`  MUSD received: ${formatMusd(aliceMusdAfter - aliceMusdBefore)}`);
    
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
    console.log('🎉 All tests passed! MUSD binary market is working correctly.');
  } else {
    console.log(`⚠️  ${failed} test(s) failed. Check logs above for details.`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

