#!/usr/bin/env npx tsx
/**
 * Test Script: Secondary Trading with Covenants
 * 
 * This script tests the full secondary trading flow:
 * 1. Check backend services are running
 * 2. Get or create an activated market
 * 3. Create covenant-locked buy/sell orders
 * 4. Submit orders to the orderbook with covenant metadata
 * 5. Verify orders appear in fillable orders list
 * 6. Test fill execution and recording
 * 7. Test cancel recording
 * 
 * Run: npx tsx scripts/test-secondary-trading.ts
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
const ORDERBOOK_URL = 'http://localhost:3003';
const COORDINATOR_URL = 'http://localhost:3002';

const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;
const COVENANT_PRICE_PER_RAW_UNIT = 1n; // 1 sat per raw token unit

// Test amounts
const TEST_AMOUNT = 10000n; // 0.1 tokens in raw units
const TEST_PRICE = 50000000n; // $0.50 in PRICE_SCALE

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
  const tokens = Number(amount) / Number(TOKEN_SCALE);
  return `${tokens.toFixed(2)} tokens`;
}

async function checkService(url: string, name: string, healthPath: string = '/'): Promise<boolean> {
  try {
    const response = await fetch(`${url}${healthPath}`);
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
// Test Functions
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

async function testBackendServices(): Promise<boolean> {
  console.log('\n=== Test 1: Backend Services ===\n');
  
  const orderBookOk = await checkService(ORDERBOOK_URL, 'Order Book', '/health');
  const coordinatorOk = await checkService(COORDINATOR_URL, 'Coordinator', '/');
  
  if (!orderBookOk || !coordinatorOk) {
    recordTest('Backend Services', false, 'One or more services are not running');
    console.log('\n⚠️  Please start services with:');
    console.log('   npm run orderbook    # Terminal 1');
    console.log('   npm run coordinator  # Terminal 2');
    return false;
  }
  
  recordTest('Backend Services', true, 'All services running');
  return true;
}

interface MarketInfo {
  id: string;
  status: string;
  yesCategory?: string;
  noCategory?: string;
}

async function getOrCreateMarket(): Promise<MarketInfo | null> {
  console.log('\n=== Test 2: Get/Create Market ===\n');
  
  try {
    // First, check the coordinator for active markets
    const coordResponse = await fetch(`${COORDINATOR_URL}/markets`);
    const coordData = await coordResponse.json();
    
    // Find an active market with token categories
    const activeMarket = coordData.find((m: any) => m.status === 'active' && m.yesCategory);
    
    if (activeMarket) {
      console.log(`Found active market in coordinator: ${activeMarket.id}`);
      
      // Check if it's registered in orderbook
      const obResponse = await fetch(`${ORDERBOOK_URL}/markets`);
      const obData = await obResponse.json();
      const registeredMarket = obData.markets?.find((m: any) => m.id === activeMarket.id);
      
      if (!registeredMarket) {
        // Register the market with the orderbook
        console.log('Registering market with orderbook...');
        const registerResponse = await fetch(`${ORDERBOOK_URL}/markets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            marketId: activeMarket.id,
            contractAddress: activeMarket.contractAddress,
            yesCategory: activeMarket.yesCategory,
            noCategory: activeMarket.noCategory,
          }),
        });
        
        if (!registerResponse.ok) {
          const err = await registerResponse.json();
          console.log(`Warning: Could not register market: ${err.message}`);
        } else {
          console.log('Market registered with orderbook');
        }
      }
      
      recordTest('Get Market', true, `Using active market: ${activeMarket.id}`);
      return {
        id: activeMarket.id,
        status: 'active',
        yesCategory: activeMarket.yesCategory,
        noCategory: activeMarket.noCategory,
      };
    }
    
    // Check for pending markets in coordinator
    const pendingMarket = coordData.find((m: any) => m.status === 'pending');
    if (pendingMarket) {
      console.log(`Found pending market: ${pendingMarket.id}`);
      recordTest('Get Market', true, `Found pending market (not activated): ${pendingMarket.id}`, {
        note: 'Market needs activation to test secondary trading'
      });
      return {
        id: pendingMarket.id,
        status: 'pending',
      };
    }
    
    // No markets found - create one via coordinator
    console.log('No markets found, creating one...');
    const createResponse = await fetch(`${COORDINATOR_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Test Market for Secondary Trading' }),
    });
    
    if (!createResponse.ok) {
      const errorText = await createResponse.text();
      recordTest('Create Market', false, `Failed to create market: ${errorText}`);
      return null;
    }
    
    const newMarket = await createResponse.json();
    recordTest('Create Market', true, `Created new market: ${newMarket.market?.id || newMarket.marketId}`);
    return {
      id: newMarket.market?.id || newMarket.marketId,
      status: 'pending',
    };
    
  } catch (err: any) {
    recordTest('Get/Create Market', false, err.message);
    return null;
  }
}

async function testFillableOrdersEndpoint(marketId: string): Promise<boolean> {
  console.log('\n=== Test 3: Fillable Orders Endpoint ===\n');
  
  try {
    const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/fillable`);
    const data = await response.json();
    
    if (response.ok) {
      recordTest('Fillable Orders Endpoint', true, 
        `Endpoint working - ${data.count || 0} fillable orders`, data);
      return true;
    } else {
      recordTest('Fillable Orders Endpoint', false, data.message || 'Request failed');
      return false;
    }
  } catch (err: any) {
    recordTest('Fillable Orders Endpoint', false, err.message);
    return false;
  }
}

async function createAndLockBuyOrder(
  provider: ElectrumNetworkProvider,
  tokenCategory: string,
  wallet: Wallet,
): Promise<{ lockTxid: string; lockVout: number; covenantAddress: string } | null> {
  console.log('\n=== Test 4: Create Buy Order Covenant ===\n');
  
  try {
    // Get wallet's public key hash
    const publicKey = hexToBin(wallet.publicKeyHex);
    const pkh = hash160(publicKey);
    
    // Convert token category to contract format (reverse byte order)
    const tokenCategoryBytes = hexToBin(reverseHex(tokenCategory));
    
    // Create BuyOrder contract
    const contract = new Contract(
      BuyOrderArtifact,
      [pkh, tokenCategoryBytes, COVENANT_PRICE_PER_RAW_UNIT, pkh],
      { provider },
    );
    
    console.log(`Covenant address: ${contract.address}`);
    
    // Calculate BCH to lock
    const bchToLock = TEST_AMOUNT * COVENANT_PRICE_PER_RAW_UNIT + 2000n; // Extra for fees
    console.log(`BCH to lock: ${formatSats(bchToLock)}`);
    
    // Get UTXOs for funding
    const utxos = await provider.getUtxos(wallet.address);
    const bchUtxos = utxos.filter(u => !u.token);
    const totalBch = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
    
    console.log(`${wallet.address.slice(0, 20)}... has ${formatSats(totalBch)}`);
    
    if (bchUtxos.length === 0 || totalBch < bchToLock + 1000n) {
      recordTest('Create Buy Order', false, 
        `Insufficient BCH balance. Need ${formatSats(bchToLock)}, have ${formatSats(totalBch)}. ` +
        `Fund wallet at: https://tbch.googol.cash/`,
        { address: wallet.address }
      );
      return null;
    }
    
    // Use the largest UTXO
    const fundingUtxo = bchUtxos.sort((a, b) => Number(b.satoshis - a.satoshis))[0];
    const change = fundingUtxo.satoshis - bchToLock - 500n; // 500 sats fee
    
    if (change < 546n) {
      recordTest('Create Buy Order', false, 
        'UTXO too small for change output. Need larger UTXO.');
      return null;
    }
    
    // Create SignatureTemplate for P2PKH spending
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    const lockTx = new TransactionBuilder({ provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({ to: contract.address, amount: bchToLock })
      .addOutput({ to: wallet.address, amount: change });
    
    const lockTxResult = await lockTx.send();
    console.log(`Lock TX: ${lockTxResult.txid}`);
    
    await sleep(2000); // Wait for propagation
    
    recordTest('Create Buy Order', true, 
      `Locked ${formatSats(bchToLock)} in covenant`, {
        txid: lockTxResult.txid,
        covenantAddress: contract.address,
      });
    
    return {
      lockTxid: lockTxResult.txid,
      lockVout: 0,
      covenantAddress: contract.address,
    };
    
  } catch (err: any) {
    recordTest('Create Buy Order', false, err.message);
    return null;
  }
}

async function submitOrderWithCovenant(
  marketId: string,
  tokenType: 'yes' | 'no',
  side: 'buy' | 'sell',
  covenant: { lockTxid: string; lockVout: number; covenantAddress: string },
  wallet: Wallet,
): Promise<string | null> {
  console.log('\n=== Test 5: Submit Order with Covenant ===\n');
  
  try {
    const orderId = `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nonce = Date.now().toString();
    const expiry = Math.floor(Date.now() / 1000) + 3600; // 1 hour
    
    // Create a simple signature (in production, this would be via WalletConnect)
    const signature = 'test_signature_' + nonce;
    
    const orderPayload = {
      marketId,
      side: side.toUpperCase(),
      tokenType: tokenType.toUpperCase(),
      amount: TEST_AMOUNT.toString(),
      price: TEST_PRICE.toString(),
      expiry,
      nonce,
      makerPk: wallet.publicKeyHex,
      maker: wallet.address,
      signature,
      // Covenant metadata
      lockTxid: covenant.lockTxid,
      lockVout: covenant.lockVout,
      covenantAddress: covenant.covenantAddress,
      covenantType: side,
    };
    
    console.log('Submitting order:', JSON.stringify(orderPayload, null, 2));
    
    const response = await fetch(`${ORDERBOOK_URL}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderPayload),
    });
    
    const data = await response.json();
    
    if (response.ok) {
      recordTest('Submit Order', true, `Order submitted: ${data.orderId}`, data);
      return data.orderId;
    } else {
      recordTest('Submit Order', false, data.message || 'Submission failed', data);
      return null;
    }
    
  } catch (err: any) {
    recordTest('Submit Order', false, err.message);
    return null;
  }
}

async function verifyOrderInFillableList(marketId: string, orderId: string): Promise<boolean> {
  console.log('\n=== Test 6: Verify Order in Fillable List ===\n');
  
  try {
    const response = await fetch(`${ORDERBOOK_URL}/markets/${marketId}/fillable`);
    const data = await response.json();
    
    const order = data.fillableOrders?.find((o: any) => o.orderId === orderId);
    
    if (order) {
      recordTest('Order in Fillable List', true, 
        `Order ${orderId.slice(0, 16)}... found in fillable orders`, order);
      return true;
    } else {
      recordTest('Order in Fillable List', false, 
        `Order not found in fillable list (${data.count || 0} orders)`, data);
      return false;
    }
    
  } catch (err: any) {
    recordTest('Order in Fillable List', false, err.message);
    return false;
  }
}

async function testFillRecording(orderId: string, wallet: Wallet): Promise<boolean> {
  console.log('\n=== Test 7: Fill Recording ===\n');
  
  try {
    const fillRequest = {
      fillAmount: (TEST_AMOUNT / 2n).toString(), // Partial fill
      bchAmount: ((TEST_AMOUNT / 2n) * COVENANT_PRICE_PER_RAW_UNIT).toString(),
      taker: wallet.address,
      txid: 'test_fill_tx_' + Date.now(),
    };
    
    console.log('Recording fill:', JSON.stringify(fillRequest, null, 2));
    
    const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}/fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fillRequest),
    });
    
    const data = await response.json();
    
    if (response.ok) {
      recordTest('Fill Recording', true, 
        `Fill recorded - new status: ${data.newStatus}`, data);
      return true;
    } else {
      recordTest('Fill Recording', false, data.message || 'Fill recording failed', data);
      return false;
    }
    
  } catch (err: any) {
    recordTest('Fill Recording', false, err.message);
    return false;
  }
}

async function createSecondBuyOrder(
  provider: ElectrumNetworkProvider,
  tokenCategory: string,
  wallet: Wallet,
): Promise<{ lockTxid: string; lockVout: number; covenantAddress: string } | null> {
  console.log('\n=== Test 8: Create Second Buy Order for Cancel Test ===\n');
  
  try {
    const publicKey = hexToBin(wallet.publicKeyHex);
    const pkh = hash160(publicKey);
    const tokenCategoryBytes = hexToBin(reverseHex(tokenCategory));
    
    const contract = new Contract(
      BuyOrderArtifact,
      [pkh, tokenCategoryBytes, COVENANT_PRICE_PER_RAW_UNIT, pkh],
      { provider },
    );
    
    const bchToLock = TEST_AMOUNT * COVENANT_PRICE_PER_RAW_UNIT + 2000n;
    
    const utxos = await provider.getUtxos(wallet.address);
    const bchUtxos = utxos.filter(u => !u.token);
    const totalBch = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
    
    if (totalBch < bchToLock + 1000n) {
      recordTest('Create Second Order', false, 'Insufficient BCH for second order');
      return null;
    }
    
    const fundingUtxo = bchUtxos.sort((a, b) => Number(b.satoshis - a.satoshis))[0];
    const change = fundingUtxo.satoshis - bchToLock - 500n;
    
    const sigTemplate = new SignatureTemplate(wallet.privateKey);
    
    const lockTx = new TransactionBuilder({ provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({ to: contract.address, amount: bchToLock })
      .addOutput({ to: wallet.address, amount: change });
    
    const lockTxResult = await lockTx.send();
    await sleep(2000);
    
    recordTest('Create Second Order', true, `Locked for cancel test: ${lockTxResult.txid.slice(0, 16)}...`);
    
    return {
      lockTxid: lockTxResult.txid,
      lockVout: 0,
      covenantAddress: contract.address,
    };
  } catch (err: any) {
    recordTest('Create Second Order', false, err.message);
    return null;
  }
}

async function testCancelRecording(orderId: string): Promise<boolean> {
  console.log('\n=== Test 9: Cancel Recording ===\n');
  
  try {
    const cancelRequest = {
      txid: 'test_cancel_tx_' + Date.now(),
    };
    
    const response = await fetch(`${ORDERBOOK_URL}/orders/${orderId}/cancel-covenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cancelRequest),
    });
    
    const data = await response.json();
    
    if (response.ok) {
      recordTest('Cancel Recording', true, 'Cancellation recorded', data);
      return true;
    } else {
      recordTest('Cancel Recording', false, data.message || 'Cancel recording failed', data);
      return false;
    }
    
  } catch (err: any) {
    recordTest('Cancel Recording', false, err.message);
    return false;
  }
}

// =============================================================================
// Main Test Runner
// =============================================================================

async function main() {
  console.log('╔════════════════════════════════════════════════════════════════╗');
  console.log('║         Secondary Trading Test Suite                           ║');
  console.log('╚════════════════════════════════════════════════════════════════╝');
  
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  // Test 1: Check backend services
  const servicesOk = await testBackendServices();
  if (!servicesOk) {
    printSummary();
    return;
  }
  
  // Test 2: Get or create market
  const market = await getOrCreateMarket();
  if (!market) {
    printSummary();
    return;
  }
  
  // Test 3: Test fillable orders endpoint
  await testFillableOrdersEndpoint(market.id);
  
  // For the remaining tests, we need an active market with token categories
  if (market.status !== 'active' || !market.yesCategory) {
    console.log('\n⚠️  Market is not activated - skipping covenant tests');
    console.log('   To activate a market, place matching YES and NO orders');
    console.log('   or run: npm run demo:covenant');
    
    // Still test the API endpoints with mock data
    console.log('\n=== Testing API Endpoints with Mock Data ===\n');
    
    // Create a mock order ID to test fill/cancel endpoints
    const mockOrderId = 'mock_test_' + Date.now();
    
    // These will fail but we can verify the endpoints are working
    await testFillRecording(mockOrderId, alice);
    await testCancelRecording(mockOrderId);
    
    printSummary();
    return;
  }
  
  // Full test suite for active markets
  console.log(`\nUsing token category: ${market.yesCategory?.slice(0, 16)}...`);
  
  // Test 4: Create and lock buy order
  const covenant = await createAndLockBuyOrder(provider, market.yesCategory!, alice);
  
  if (covenant) {
    // Test 5: Submit order with covenant metadata
    const orderId = await submitOrderWithCovenant(
      market.id,
      'yes',
      'buy',
      covenant,
      alice,
    );
    
    if (orderId) {
      // Test 6: Verify order appears in fillable list
      await verifyOrderInFillableList(market.id, orderId);
      
      // Test 7: Test fill recording
      await testFillRecording(orderId, bob);
      
      // Test 8: Create another order for cancel test
      const covenant2 = await createSecondBuyOrder(provider, market.yesCategory!, alice);
      if (covenant2) {
        const orderId2 = await submitOrderWithCovenant(market.id, 'yes', 'buy', covenant2, alice);
        if (orderId2) {
          // Test 9: Test cancel recording
          await testCancelRecording(orderId2);
        }
      }
    }
  } else {
    // Run API-only tests without on-chain transactions
    console.log('\n⚠️  Skipping on-chain tests due to insufficient funds');
    console.log('   Running API-only tests with mock data...\n');
    
    await testApiOnlyFlow(market.id, alice, bob);
  }
  
  printSummary();
}

/**
 * Test API endpoints without requiring on-chain transactions
 */
async function testApiOnlyFlow(marketId: string, maker: Wallet, taker: Wallet) {
  // Test 5: Submit order with mock covenant metadata
  console.log('\n=== Test 5 (API-only): Submit Order with Mock Covenant ===\n');
  
  const mockCovenant = {
    lockTxid: 'mock_txid_' + Date.now().toString(16),
    lockVout: 0,
    covenantAddress: 'bchtest:pmock_covenant_address_for_testing',
  };
  
  const orderId = await submitOrderWithCovenant(
    marketId,
    'yes',
    'buy',
    mockCovenant,
    maker,
  );
  
  if (orderId) {
    // Test 6: Verify fillable list includes the order
    await verifyOrderInFillableList(marketId, orderId);
    
    // Test 7: Test fill recording
    await testFillRecording(orderId, taker);
  }
}

function printSummary() {
  console.log('\n╔════════════════════════════════════════════════════════════════╗');
  console.log('║                      Test Summary                              ║');
  console.log('╚════════════════════════════════════════════════════════════════╝\n');
  
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;
  
  for (const result of results) {
    const icon = result.passed ? '✅' : '❌';
    console.log(`${icon} ${result.name}`);
  }
  
  console.log('\n────────────────────────────────────────────────────────────────');
  console.log(`Total: ${results.length} tests | ✅ Passed: ${passed} | ❌ Failed: ${failed}`);
  
  if (failed === 0) {
    console.log('\n🎉 All tests passed!');
  } else {
    console.log('\n⚠️  Some tests failed. Check the output above for details.');
  }
}

// Run the tests
main().catch(console.error);
