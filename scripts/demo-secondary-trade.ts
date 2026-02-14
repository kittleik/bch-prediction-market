/**
 * Demo: Secondary Trading (CLOB) on Chipnet
 * 
 * Demonstrates peer-to-peer trading of YES/NO tokens using
 * the CLOB (Central Limit Order Book) architecture.
 * 
 * Steps:
 * 1. Create market (or use existing)
 * 2. Alice buys YES/NO tokens from the market
 * 3. Alice creates a SELL order for YES tokens at 60 sats
 * 4. Bob creates a BUY order for YES tokens at 60 sats
 * 5. Match the orders
 * 6. Execute the atomic swap on-chain
 * 
 * Usage:
 *   npx tsx scripts/demo-secondary-trade.ts
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { createMarketFactory } from '../src/sdk/MarketFactory.js';
import { coordinator, alice, bob, oracle, logWallet } from './common.js';
import { OrderSide, OrderTokenType } from '../src/sdk/types.js';

async function main() {
  console.log('═══════════════════════════════════════════════════════');
  console.log('  BCH Prediction Market - Secondary Trading Demo');
  console.log('═══════════════════════════════════════════════════════');
  console.log('');
  console.log('Architecture: CLOB (Central Limit Order Book)');
  console.log('  • Orders signed off-chain');
  console.log('  • Matched by price/time priority');
  console.log('  • Settled atomically on-chain');
  console.log('');
  
  // Display wallets
  logWallet('Coordinator (Market Creator)', coordinator);
  logWallet('Alice (Trader/Seller)', alice);
  logWallet('Bob (Trader/Buyer)', bob);
  logWallet('Oracle', oracle);
  
  // Check balances
  const provider = new ElectrumNetworkProvider('chipnet');
  
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`\nCoordinator BCH Balance: ${coordBalance} sats (${coordUtxos.length} UTXOs)`);
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceBalance = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Alice BCH Balance: ${aliceBalance} sats (${aliceUtxos.length} UTXOs)`);
  
  const bobUtxos = await provider.getUtxos(bob.address);
  const bobBalance = bobUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Bob BCH Balance: ${bobBalance} sats (${bobUtxos.length} UTXOs)`);
  
  if (coordBalance < 50000n) {
    console.log('\n⚠️  Insufficient balance for Coordinator!');
    console.log(`Please fund Coordinator wallet with at least 50,000 sats`);
    console.log(`Address: ${coordinator.address}`);
    console.log(`Faucet: https://tbch.googol.cash/`);
    return;
  }
  
  if (aliceBalance < 20000n) {
    console.log('\n⚠️  Insufficient balance for Alice!');
    console.log(`Please fund Alice's wallet with at least 20,000 sats`);
    console.log(`Address: ${alice.address}`);
    console.log(`Faucet: https://tbch.googol.cash/`);
    return;
  }
  
  if (bobBalance < 10000n) {
    console.log('\n⚠️  Insufficient balance for Bob!');
    console.log(`Please fund Bob's wallet with at least 10,000 sats`);
    console.log(`Address: ${bob.address}`);
    console.log(`Faucet: https://tbch.googol.cash/`);
    return;
  }
  
  // Create market factories for each participant
  const coordinatorFactory = createMarketFactory('chipnet', coordinator);
  const aliceFactory = createMarketFactory('chipnet', alice);
  const bobFactory = createMarketFactory('chipnet', bob);
  
  try {
    // ═══════════════════════════════════════════════════════
    // Step 1: Coordinator Creates Market
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 1: Coordinator Creates Market    ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const result = await coordinatorFactory.createMarket({
      question: 'Demo: Will BCH reach $500 by end of 2025?',
      oraclePk: oracle.publicKey,
      minResolutionBlock: 0,
      initialFunding: 10000n,
    });
    
    const market = result.market;
    
    console.log('\n✅ Market Created by Coordinator!');
    console.log(`   Contract: ${market.address}`);
    console.log(`   YES Category: ${market.yesCategory.categoryHex.slice(0, 16)}...`);
    console.log(`   NO Category: ${market.noCategory.categoryHex.slice(0, 16)}...`);
    console.log(`   Deploy TX: ${result.deployTxid}`);
    
    // Wait for confirmation
    console.log('\n⏳ Waiting for confirmation...');
    await sleep(3000);
    
    // ═══════════════════════════════════════════════════════
    // Step 2: Alice buys tokens from the Coordinator
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 2: Alice Buys Tokens from Market ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const buyAmount = 1000n; // 1,000 tokens
    
    // Coordinator facilitates the buy (releases tokens from supply)
    const buyResult = await coordinatorFactory.buyTokens(
      market,
      buyAmount,
      alice.tokenAddress, // Tokens go to Alice
    );
    
    console.log('\n✅ Alice bought tokens from the market!');
    console.log(`   YES tokens: ${buyResult.yesBought}`);
    console.log(`   NO tokens: ${buyResult.noBought}`);
    console.log(`   Buy TX: ${buyResult.txid}`);
    
    // Wait for confirmation
    console.log('\n⏳ Waiting for confirmation...');
    await sleep(3000);
    
    // Check Alice's token balance
    const aliceTokens = await provider.getUtxos(alice.tokenAddress);
    console.log(`\nAlice token UTXOs:`);
    let aliceYesCount = 0n;
    let aliceNoCount = 0n;
    for (const utxo of aliceTokens) {
      if (utxo.token && !utxo.token.nft) {
        const isYes = utxo.token.category === market.yesCategory.genesisTxid;
        const isNo = utxo.token.category === market.noCategory.genesisTxid;
        if (isYes) aliceYesCount += utxo.token.amount;
        if (isNo) aliceNoCount += utxo.token.amount;
      }
    }
    console.log(`   YES: ${aliceYesCount} tokens`);
    console.log(`   NO: ${aliceNoCount} tokens`);
    
    // ═══════════════════════════════════════════════════════
    // Step 3: Alice creates a SELL order
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 3: Alice Creates SELL Order      ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const sellAmount = 100n;   // Sell 100 YES tokens (small for demo)
    const sellPrice = 60n;     // At 60 sats each (60% implied probability)
    
    const sellOrder = await aliceFactory.createLimitOrder(market, {
      side: OrderSide.Sell,
      tokenType: OrderTokenType.YES,
      amount: sellAmount,
      price: sellPrice,
    });
    
    console.log('\n✅ Sell order created!');
    console.log(`   Side: SELL`);
    console.log(`   Token: YES`);
    console.log(`   Amount: ${sellOrder.amount} tokens`);
    console.log(`   Price: ${sellOrder.price} sats/token`);
    console.log(`   Total: ${sellOrder.amount * sellOrder.price} sats`);
    console.log(`   Implied Prob: ${sellOrder.price}%`);
    
    // ═══════════════════════════════════════════════════════
    // Step 4: Bob creates a BUY order
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 4: Bob Creates BUY Order         ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const buyOrderAmount = 100n;   // Buy 100 YES tokens (matching Alice's offer)
    const buyOrderPrice = 60n;     // At 60 sats each (matching Alice's price)
    
    const buyOrder = await bobFactory.createLimitOrder(market, {
      side: OrderSide.Buy,
      tokenType: OrderTokenType.YES,
      amount: buyOrderAmount,
      price: buyOrderPrice,
    });
    
    console.log('\n✅ Buy order created!');
    console.log(`   Side: BUY`);
    console.log(`   Token: YES`);
    console.log(`   Amount: ${buyOrder.amount} tokens`);
    console.log(`   Price: ${buyOrder.price} sats/token`);
    console.log(`   Total: ${buyOrder.amount * buyOrder.price} sats`);
    
    // ═══════════════════════════════════════════════════════
    // Step 5: Match the orders
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 5: Match Orders                  ║');
    console.log('╚═══════════════════════════════════════╝');
    
    // Use Alice's factory to match (could be any matcher)
    const match = aliceFactory.matchOrders(sellOrder, buyOrder);
    
    if (!match) {
      console.log('\n❌ Orders do not match!');
      console.log('   Check: same token, opposite sides, price overlap');
      return;
    }
    
    console.log('\n✅ Orders matched!');
    console.log(`   Fill Amount: ${match.fillAmount} tokens`);
    console.log(`   BCH Amount: ${match.bchAmount} sats`);
    console.log(`   Partial Fill: ${match.isPartialFill}`);
    
    // ═══════════════════════════════════════════════════════
    // Step 6: Execute the trade
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 6: Execute Trade                 ║');
    console.log('╚═══════════════════════════════════════╝');
    
    const tradeResult = await aliceFactory.executeMatch(
      market,
      match,
      alice,  // Seller (has tokens)
      bob,    // Buyer (has BCH)
    );
    
    console.log('\n✅ Trade executed!');
    console.log(`   TX: ${tradeResult.txid}`);
    console.log(`   Tokens traded: ${tradeResult.tokenAmount}`);
    console.log(`   BCH exchanged: ${tradeResult.bchAmount} sats`);
    
    // ═══════════════════════════════════════════════════════
    // Step 7: Verify the results
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Step 7: Verify Results                ║');
    console.log('╚═══════════════════════════════════════╝');
    
    // Wait for confirmation
    console.log('\n⏳ Waiting for confirmation...');
    await sleep(3000);
    
    // Check final balances
    const aliceTokensFinal = await provider.getUtxos(alice.tokenAddress);
    const bobTokensFinal = await provider.getUtxos(bob.tokenAddress);
    
    console.log('\nAlice final token balances:');
    let aliceYesBalance = 0n;
    for (const utxo of aliceTokensFinal) {
      if (utxo.token?.category === market.yesCategory.genesisTxid && !utxo.token.nft) {
        aliceYesBalance += utxo.token.amount;
      }
    }
    console.log(`   YES: ${aliceYesBalance} tokens`);
    
    console.log('\nBob final token balances:');
    let bobYesBalance = 0n;
    for (const utxo of bobTokensFinal) {
      if (utxo.token?.category === market.yesCategory.genesisTxid && !utxo.token.nft) {
        bobYesBalance += utxo.token.amount;
      }
    }
    console.log(`   YES: ${bobYesBalance} tokens`);
    
    // ═══════════════════════════════════════════════════════
    // Summary
    // ═══════════════════════════════════════════════════════
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║ Summary                               ║');
    console.log('╚═══════════════════════════════════════╝');
    
    console.log('\n📝 Transaction Links:');
    console.log(`   Market Deploy: https://chipnet.chaingraph.cash/tx/${result.deployTxid}`);
    console.log(`   Buy Tokens: https://chipnet.chaingraph.cash/tx/${buyResult.txid}`);
    console.log(`   Trade: https://chipnet.chaingraph.cash/tx/${tradeResult.txid}`);
    
    console.log('\n🎉 Secondary trade completed successfully!');
    console.log('');
    console.log('What happened:');
    console.log(`   1. Coordinator created a market with YES/NO tokens`);
    console.log(`   2. Alice bought ${buyAmount} YES + ${buyAmount} NO from the market`);
    console.log(`   3. Alice offered to SELL ${sellAmount} YES @ ${sellPrice} sats`);
    console.log(`   4. Bob wanted to BUY ${buyOrderAmount} YES @ ${buyOrderPrice} sats`);
    console.log(`   5. Orders matched at ${sellPrice} sats/token`);
    console.log(`   6. Atomic swap: Alice got ${match.bchAmount} sats, Bob got ${match.fillAmount} YES tokens`);
    
    console.log('\nRoles:');
    console.log(`   • Coordinator: Creates markets, holds token supply`);
    console.log(`   • Alice: Regular user, bought tokens, sold some to Bob`);
    console.log(`   • Bob: Regular user, bought tokens from Alice`);
    
    console.log('\nPrice implications:');
    console.log(`   YES token price: ${sellPrice} sats = ${sellPrice}% implied probability`);
    console.log(`   If YES wins, Bob profits: ${100n - sellPrice} sats/token`);
    console.log(`   If NO wins, Alice keeps the BCH and avoided loss`);
    
  } catch (error) {
    console.error('\n❌ Error:', error);
    throw error;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Run
main().catch(console.error);

