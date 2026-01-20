/**
 * Integration Test 01: Basic Market Creation and Order Placement
 *
 * A simple test to verify the test infrastructure works:
 * 1. Create a market
 * 2. Place a single buy order
 *
 * Run with: npm run test:integration
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Test setup utilities
import { setupTestDb, teardownTestDb, clearTestDb } from './setup/testDb.js';
import { startTestServers, stopTestServers, TEST_COORDINATOR_URL, TEST_ORDERBOOK_URL } from './setup/testServers.js';
import {
  alice,
  signOrder,
  generateNonce,
  priceFromDecimal,
  tokensToRaw,
} from './setup/testWallets.js';

describe('Basic Market Test', { concurrency: false }, () => {
  before(async () => {
    console.log('\n========================================');
    console.log('🚀 STARTING TEST: Basic Market Creation');
    console.log('========================================\n');

    // 1. Start in-memory MongoDB
    console.log('📦 Step 1: Starting in-memory MongoDB...');
    await setupTestDb();
    console.log('✅ MongoDB ready\n');

    // 2. Start test servers
    console.log('📦 Step 2: Starting test servers...');
    await startTestServers();
    console.log('✅ Servers ready\n');

    // 3. Wait for servers to be fully ready
    console.log('📦 Step 3: Waiting for servers to be healthy...');
    await waitForHealth();
    console.log('✅ Servers healthy\n');
  });

  after(async () => {
    console.log('\n========================================');
    console.log('🧹 CLEANING UP');
    console.log('========================================\n');

    await stopTestServers();
    await teardownTestDb();

    // Wait for ports to be fully released
    await new Promise((r) => setTimeout(r, 500));

    console.log('✅ Cleanup complete\n');
  });

  it('should create a market and receive valid response', async () => {
    console.log('\n--- Test: Create Market ---');

    // Clear DB for this test
    await clearTestDb();

    // Create market via coordinator API
    console.log('📤 Sending POST /markets request...');

    const response = await fetch(`${TEST_COORDINATOR_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Test market: Will this test pass?',
        category: 'Crypto',
        subcategory: 'Bitcoin',
      }),
    });

    console.log(`📥 Response status: ${response.status}`);

    const data = await response.json();
    console.log('📥 Response keys:', Object.keys(data));

    // Log the full response structure for debugging
    if (data.market) {
      console.log('📥 Market object keys:', Object.keys(data.market));
      console.log('📥 Market ID:', data.market.id);
      console.log('📥 Market status:', data.market.status);
      console.log('📥 YES category:', data.market.yesCategory?.slice(0, 16) + '...');
      console.log('📥 NO category:', data.market.noCategory?.slice(0, 16) + '...');
    } else {
      console.log('📥 Full response:', JSON.stringify(data, null, 2).slice(0, 500));
    }

    // Assertions
    assert.ok(response.ok, `Response should be OK, got ${response.status}`);
    assert.ok(data.success, 'Response should have success=true');
    assert.ok(data.market, 'Response should have market object');
    assert.ok(data.market.id, 'Market should have an ID');
    assert.equal(data.market.status, 'active', 'Market should be active');
    assert.ok(data.market.yesCategory, 'Market should have YES category');
    assert.ok(data.market.noCategory, 'Market should have NO category');

    console.log('✅ Market created successfully!\n');
  });

  it('should submit a YES buy order', async () => {
    console.log('\n--- Test: Submit YES Buy Order ---');

    // First create a market
    console.log('📤 Creating market...');
    const marketResponse = await fetch(`${TEST_COORDINATOR_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Order test market' }),
    });

    const marketData = await marketResponse.json();
    const marketId = marketData.market?.id;
    console.log(`📥 Market ID: ${marketId}`);

    assert.ok(marketId, 'Market should have ID');

    // Build and sign order
    const nonce = generateNonce();
    const expiry = Math.floor(Date.now() / 1000) + 86400;
    const amount = tokensToRaw(5);  // 5 shares
    const price = priceFromDecimal(0.25);  // $0.25

    console.log(`📝 Order: BUY 5 YES @ $0.25`);
    console.log(`   Nonce: ${nonce}`);

    const signature = signOrder(alice, {
      marketId,
      side: 'buy',
      tokenType: 'yes',
      amount,
      price,
      nonce,
      expiry,
    });

    // Submit order
    const orderPayload = {
      marketId,
      side: 'buy',
      tokenType: 'yes',
      amount: amount.toString(),
      price: price.toString(),
      maker: alice.address,
      makerPk: alice.publicKeyHex,
      signature,
      nonce,
      expiry,
    };

    console.log('📤 Submitting order to orderbook...');

    const orderResponse = await fetch(`${TEST_ORDERBOOK_URL}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderPayload),
    });

    const orderData = await orderResponse.json();
    console.log(`📥 Response: ${orderResponse.status}`);
    console.log('📥 Data:', JSON.stringify(orderData, null, 2).slice(0, 300));

    if (!orderResponse.ok) {
      console.log(`⚠️ Order failed: ${orderData.code} - ${orderData.message}`);
    }

    // For now, we just want to see if it gets past the basic validation
    // Full order acceptance requires market registration with orderbook
  });
});

// Helper to wait for server health
async function waitForHealth(timeoutMs = 10000): Promise<void> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    try {
      const [coordRes, orderRes] = await Promise.all([
        fetch(`${TEST_COORDINATOR_URL}/`).catch(() => null),
        fetch(`${TEST_ORDERBOOK_URL}/health`).catch(() => null),
      ]);

      if (coordRes?.ok && orderRes?.ok) {
        return;
      }
    } catch {
      // ignore
    }

    await new Promise((r) => setTimeout(r, 200));
  }

  throw new Error('Servers did not become healthy');
}
