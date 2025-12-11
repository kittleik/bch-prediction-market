#!/usr/bin/env bun
/**
 * BCH Prediction Market - Order Book Demo
 * 
 * Demonstrates the full order book flow:
 * 1. Start local order book server
 * 2. Coordinator creates a market
 * 3. Register market with order book
 * 4. Alice submits multiple SELL orders at different prices
 * 5. Bob submits BUY orders that match
 * 6. Watch orders get matched with price-time priority
 * 7. Settle matches on-chain
 * 
 * Usage:
 *   bun run scripts/demo-orderbook.ts
 */

import { coordinator, alice, bob, oracle, logWallet } from './common.js';
import { createMarketFactory } from '../src/sdk/MarketFactory.js';
import { 
  OrderBookManager, 
  PendingMatch,
} from '../src/orderbook/index.js';
import { Order, OrderSide, OrderTokenType, OrderStatus, MatchResult } from '../src/sdk/types.js';
import { ElectrumNetworkProvider } from 'cashscript';

// =============================================================================
// Configuration
// =============================================================================

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// =============================================================================
// Main Demo
// =============================================================================

async function main() {
  console.log(`
╔═══════════════════════════════════════════════════════════════╗
║  BCH Prediction Market - Order Book Demo                      ║
╚═══════════════════════════════════════════════════════════════╝

This demo shows:
  • In-memory order book with price-time priority
  • Multiple orders at different prices
  • Automatic matching when orders cross
  • On-chain atomic settlement

`);

  // ==========================================================================
  // Setup
  // ==========================================================================
  
  logWallet('Coordinator (Market Creator)', coordinator);
  logWallet('Alice (Seller)', alice);
  logWallet('Bob (Buyer)', bob);
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Check balances
  const coordBalance = (await provider.getUtxos(coordinator.address)).reduce((s, u) => s + u.satoshis, 0n);
  const aliceBalance = (await provider.getUtxos(alice.address)).reduce((s, u) => s + u.satoshis, 0n);
  const bobBalance = (await provider.getUtxos(bob.address)).reduce((s, u) => s + u.satoshis, 0n);
  
  console.log(`\nBalances:`);
  console.log(`  Coordinator: ${coordBalance} sats`);
  console.log(`  Alice: ${aliceBalance} sats`);
  console.log(`  Bob: ${bobBalance} sats`);
  
  if (coordBalance < 50000n) {
    console.log(`\n⚠️  Fund Coordinator: ${coordinator.address}`);
    return;
  }
  if (aliceBalance < 10000n) {
    console.log(`\n⚠️  Fund Alice: ${alice.address}`);
    return;
  }
  if (bobBalance < 20000n) {
    console.log(`\n⚠️  Fund Bob: ${bob.address}`);
    return;
  }

  // ==========================================================================
  // Step 1: Create Market
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 1: Create Prediction Market`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const coordinatorFactory = createMarketFactory('chipnet', coordinator);
  
  const marketResult = await coordinatorFactory.createMarket({
    question: 'Will ETH flip BTC by 2026?',
    oraclePk: oracle.publicKey,
    minResolutionBlock: 0,
    initialFunding: 10000n,
  });
  
  const market = marketResult.market;
  console.log(`✅ Market created: ${market.id}`);
  console.log(`   YES: ${market.yesCategory.categoryHex.slice(0, 16)}...`);
  console.log(`   NO: ${market.noCategory.categoryHex.slice(0, 16)}...`);
  
  await sleep(3000);
  
  // ==========================================================================
  // Step 2: Alice Buys Tokens
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 2: Alice Buys Tokens from Market`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const buyAmount = 500n;
  const buyResult = await coordinatorFactory.buyTokens(
    market,
    buyAmount,
    alice.tokenAddress,
  );
  
  console.log(`✅ Alice bought ${buyResult.yesBought} YES + ${buyResult.noBought} NO tokens`);
  
  await sleep(3000);
  
  // ==========================================================================
  // Step 3: Initialize Order Book
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 3: Initialize Order Book`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const orderBook = new OrderBookManager();
  
  // Set up event logging
  orderBook.setEventHandlers({
    onOrderAdded: (order) => {
      const side = order.side === OrderSide.Buy ? 'BUY' : 'SELL';
      console.log(`   📝 Order: ${side} ${order.amount} ${order.tokenType} @ ${order.price} sats`);
    },
    onMatchFound: (match) => {
      console.log(`   🤝 MATCH: ${match.fillAmount} tokens @ ${match.makerOrder.price} sats = ${match.bchAmount} sats`);
    },
  });
  
  // Register market
  orderBook.registerMarket(
    market.id,
    market.address,
    market.yesCategory.categoryHex,
    market.noCategory.categoryHex,
  );
  
  console.log(`✅ Order book initialized for market ${market.id}`);
  
  // ==========================================================================
  // Step 4: Alice Places Multiple SELL Orders
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 4: Alice Places SELL Orders (Ask Side)`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const aliceFactory = createMarketFactory('chipnet', alice);
  
  // Alice places orders at different prices
  const sellOrders: Order[] = [];
  const sellPrices = [55n, 58n, 60n, 65n]; // Different price levels
  const sellAmounts = [100n, 100n, 100n, 100n];
  
  console.log(`Alice placing ${sellPrices.length} SELL orders:\n`);
  
  for (let i = 0; i < sellPrices.length; i++) {
    const order = await aliceFactory.createLimitOrder(market, {
      side: OrderSide.Sell,
      tokenType: OrderTokenType.YES,
      amount: sellAmounts[i],
      price: sellPrices[i],
    });
    
    sellOrders.push(order);
    
    // Submit to order book
    const result = orderBook.submitOrder(market.id, order);
    console.log(`   Order ${i + 1}: SELL ${sellAmounts[i]} YES @ ${sellPrices[i]} sats (ID: ${result.orderId.slice(0, 8)}...)`);
  }
  
  // Show order book state
  const snapshot1 = orderBook.getSnapshot(market.id, OrderTokenType.YES, 10);
  console.log(`\n📊 Order Book (YES) - After Alice's orders:`);
  console.log(`   Asks (sell):`);
  for (const level of snapshot1.asks) {
    console.log(`      ${level.quantity} @ ${level.price} sats (${level.orderCount} orders)`);
  }
  console.log(`   Bids (buy): empty`);
  
  // ==========================================================================
  // Step 5: Bob Places BUY Orders
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 5: Bob Places BUY Orders (Bid Side)`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const bobFactory = createMarketFactory('chipnet', bob);
  
  // Bob places buy orders - some will match, some won't
  const buyOrders: Order[] = [];
  const buyPrices = [50n, 55n, 60n]; // 50 won't match, 55 and 60 will
  const buyAmounts = [50n, 50n, 100n];
  
  console.log(`Bob placing ${buyPrices.length} BUY orders:\n`);
  
  const allMatches: PendingMatch[] = [];
  
  for (let i = 0; i < buyPrices.length; i++) {
    const order = await bobFactory.createLimitOrder(market, {
      side: OrderSide.Buy,
      tokenType: OrderTokenType.YES,
      amount: buyAmounts[i],
      price: buyPrices[i],
    });
    
    buyOrders.push(order);
    
    // Submit to order book
    const result = orderBook.submitOrder(market.id, order);
    console.log(`\n   Order ${i + 1}: BUY ${buyAmounts[i]} YES @ ${buyPrices[i]} sats (ID: ${result.orderId.slice(0, 8)}...)`);
    
    if (result.matches.length > 0) {
      allMatches.push(...result.matches);
      for (const match of result.matches) {
        console.log(`      → Matched ${match.fillAmount} tokens @ ${match.makerOrder.price} sats`);
      }
    } else {
      console.log(`      → No match (resting in book)`);
    }
  }
  
  // Show order book state after matching
  const snapshot2 = orderBook.getSnapshot(market.id, OrderTokenType.YES, 10);
  console.log(`\n📊 Order Book (YES) - After matching:`);
  console.log(`   Asks (sell):`);
  if (snapshot2.asks.length === 0) {
    console.log(`      (empty)`);
  } else {
    for (const level of snapshot2.asks) {
      console.log(`      ${level.quantity} @ ${level.price} sats`);
    }
  }
  console.log(`   Bids (buy):`);
  if (snapshot2.bids.length === 0) {
    console.log(`      (empty)`);
  } else {
    for (const level of snapshot2.bids) {
      console.log(`      ${level.quantity} @ ${level.price} sats`);
    }
  }
  
  // ==========================================================================
  // Step 6: Settle Matches On-Chain
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Step 6: Settle Matches On-Chain`);
  console.log(`${'═'.repeat(60)}\n`);
  
  if (allMatches.length === 0) {
    console.log(`No matches to settle.`);
  } else {
    console.log(`Settling ${allMatches.length} matches...\n`);
    
    const marketBook = orderBook.getMarket(market.id);
    
    for (const match of allMatches) {
      console.log(`\n   Match: ${match.fillAmount} tokens @ ${match.makerOrder.price} sats`);
      
      try {
        // Use SDK's executeMatch directly
        const tradeResult = await aliceFactory.executeMatch(
          market,
          {
            makerOrder: match.makerOrder as Order,
            takerOrder: match.takerOrder as Order,
            fillAmount: match.fillAmount,
            bchAmount: match.bchAmount,
            isPartialFill: false,
          },
          alice, // Seller
          bob,   // Buyer
        );
        
        console.log(`   ✅ Settled: ${tradeResult.txid.slice(0, 16)}...`);
        
        // Record trade in order book
        if (marketBook) {
          marketBook.recordTrade(match, tradeResult.txid);
        }
      } catch (err: any) {
        console.log(`   ❌ Error: ${err.message}`);
      }
      
      // Wait between settlements
      await sleep(2000);
    }
  }
  
  // ==========================================================================
  // Step 7: Summary
  // ==========================================================================
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`Summary`);
  console.log(`${'═'.repeat(60)}\n`);
  
  const marketBook = orderBook.getMarket(market.id);
  if (marketBook) {
    const trades = marketBook.getRecentTrades(10);
    
    console.log(`📈 Trades executed: ${trades.length}`);
    for (const trade of trades) {
      console.log(`   ${trade.amount} ${trade.tokenType} @ ${trade.price} sats = ${trade.bchAmount} sats`);
      if (trade.txid) {
        console.log(`      TX: ${trade.txid.slice(0, 16)}...`);
      }
    }
  }
  
  console.log(`\n📊 Final Order Book State:`);
  const finalSnapshot = orderBook.getSnapshot(market.id, OrderTokenType.YES, 5);
  console.log(`   Best Bid: ${finalSnapshot.bestBid ?? 'none'}`);
  console.log(`   Best Ask: ${finalSnapshot.bestAsk ?? 'none'}`);
  console.log(`   Spread: ${finalSnapshot.spread ?? 'N/A'}`);
  
  console.log(`\n🎉 Order Book Demo Complete!`);
  console.log(`
Key Takeaways:
  • Orders are matched by price-time priority
  • Buy orders fill against lowest asks first
  • Sell orders fill against highest bids first
  • Resting orders stay in the book until matched/cancelled
  • Settlement happens atomically on-chain
  `);
}

// =============================================================================
// Run
// =============================================================================

main().catch(console.error);

