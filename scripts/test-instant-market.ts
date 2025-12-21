/**
 * Test Instant Market Creation
 * 
 * This script tests the new instant market creation flow:
 * 1. Creates a market with pre-minted 1B YES + 1B NO tokens
 * 2. Verifies tokens are held by coordinator
 * 3. Tests token distribution via the /distribute endpoint
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { coordinator } from './common.js';

const COORDINATOR_URL = 'http://localhost:3002';

async function main() {
  console.log('=== Testing Instant Market Creation ===\n');
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Step 1: Create a new instant market
  console.log('Step 1: Creating instant market...');
  
  const createResponse = await fetch(`${COORDINATOR_URL}/markets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'Test instant market ' + Date.now(),
      minResolutionBlock: 0,
    }),
  });
  
  if (!createResponse.ok) {
    const error = await createResponse.json();
    console.error('❌ Failed to create market:', error);
    process.exit(1);
  }
  
  const createResult = await createResponse.json();
  console.log('✅ Market created:', createResult.market.id);
  console.log('   Status:', createResult.market.status);
  console.log('   YES category:', createResult.market.yesCategoryTxid);
  console.log('   NO category:', createResult.market.noCategoryTxid);
  console.log('   Total supply:', createResult.market.totalSupply);
  console.log('   Genesis TX:', createResult.market.genesisTxid);
  console.log('   Explorer:', createResult.explorerUrl);
  
  // Wait for propagation
  console.log('\nWaiting 5 seconds for propagation...');
  await new Promise(r => setTimeout(r, 5000));
  
  // Step 2: Verify coordinator holds the tokens
  console.log('\nStep 2: Verifying coordinator token holdings...');
  
  const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
  
  const yesTokenUtxo = tokenUtxos.find(u => 
    u.token?.category === createResult.market.yesCategoryTxid &&
    !u.token?.nft
  );
  
  const noTokenUtxo = tokenUtxos.find(u => 
    u.token?.category === createResult.market.noCategoryTxid &&
    !u.token?.nft
  );
  
  if (yesTokenUtxo) {
    console.log('✅ Coordinator holds YES tokens:', yesTokenUtxo.token?.amount);
  } else {
    console.log('❌ YES tokens not found!');
  }
  
  if (noTokenUtxo) {
    console.log('✅ Coordinator holds NO tokens:', noTokenUtxo.token?.amount);
  } else {
    console.log('❌ NO tokens not found!');
  }
  
  // Step 3: Check market supply endpoint
  console.log('\nStep 3: Checking market supply endpoint...');
  
  const supplyResponse = await fetch(`${COORDINATOR_URL}/markets/${createResult.market.id}/supply`);
  const supplyData = await supplyResponse.json();
  
  console.log('   YES balance:', supplyData.coordinator?.yesBalance || 'N/A');
  console.log('   NO balance:', supplyData.coordinator?.noBalance || 'N/A');
  
  // Step 4: Test distribution (dry run - just check the endpoint works)
  console.log('\nStep 4: Testing distribution endpoint (will fail without real recipients)...');
  
  const distributeResponse = await fetch(`${COORDINATOR_URL}/markets/${createResult.market.id}/distribute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: '100000', // 1 token (TOKEN_SCALE = 100,000)
      yesRecipient: coordinator.tokenAddress, // Use coordinator for test
      noRecipient: coordinator.tokenAddress,
    }),
  });
  
  if (distributeResponse.ok) {
    const distResult = await distributeResponse.json();
    console.log('✅ Distribution successful!');
    console.log('   YES TX:', distResult.yesTxid);
    console.log('   NO TX:', distResult.noTxid);
    console.log('   YES circulating:', distResult.yesCirculating);
    console.log('   NO circulating:', distResult.noCirculating);
  } else {
    const error = await distributeResponse.json();
    console.log('⚠️ Distribution failed (expected if testing):', error.message || error.error);
  }
  
  console.log('\n=== Test Complete ===');
  console.log(`Market ID: ${createResult.market.id}`);
  console.log(`Explorer: ${createResult.explorerUrl}`);
  
  await provider.disconnect();
}

main().catch(console.error);

