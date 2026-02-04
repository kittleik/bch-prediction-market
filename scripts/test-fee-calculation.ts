/**
 * Test script for maker/taker fee calculation
 *
 * Run with: npx tsx scripts/test-fee-calculation.ts
 */

import { TRADING_FEES, calculateMakerFee, calculateTakerFee, determineMakerOrTaker } from '../src/config/fees.js';

// Helper function to calculate fee based on maker/taker status
function calculateFee(amount: bigint, isMaker: boolean): bigint {
  return isMaker ? calculateMakerFee(amount) : calculateTakerFee(amount);
}

console.log('='.repeat(60));
console.log('MAKER/TAKER FEE CALCULATION TESTS');
console.log('='.repeat(60));

// Test 1: Fee configuration
console.log('\n1. Fee Configuration:');
console.log(`   Maker fee: ${TRADING_FEES.makerFeeBps} bps (${TRADING_FEES.makerFeeBps / 100}%)`);
console.log(`   Taker fee: ${TRADING_FEES.takerFeeBps} bps (${TRADING_FEES.takerFeeBps / 100}%)`);

// Test 2: Fee calculation for various amounts
console.log('\n2. Fee Calculation Examples:');

const testAmounts = [
  1_000_000n,      // 1 MUSD
  10_000_000n,     // 10 MUSD
  100_000_000n,    // 100 MUSD
  550_000n,        // 0.55 MUSD (typical YES price at 55 cents)
];

for (const amount of testAmounts) {
  const makerFee = calculateFee(amount, true);
  const takerFee = calculateFee(amount, false);
  const amountMusd = Number(amount) / 1_000_000;

  console.log(`\n   Amount: ${amountMusd.toFixed(6)} MUSD (${amount} raw)`);
  console.log(`   - Maker fee (0.5%): ${Number(makerFee) / 1_000_000} MUSD (${makerFee} raw)`);
  console.log(`   - Taker fee (1.5%): ${Number(takerFee) / 1_000_000} MUSD (${takerFee} raw)`);

  // Verify calculation
  const expectedMakerFee = (amount * 50n) / 10000n;
  const expectedTakerFee = (amount * 150n) / 10000n;

  if (makerFee !== expectedMakerFee) {
    console.log(`   ❌ MAKER FEE MISMATCH: expected ${expectedMakerFee}, got ${makerFee}`);
  }
  if (takerFee !== expectedTakerFee) {
    console.log(`   ❌ TAKER FEE MISMATCH: expected ${expectedTakerFee}, got ${takerFee}`);
  }
}

// Test 3: Maker/Taker determination (FIFO)
console.log('\n3. Maker/Taker Determination (FIFO):');

const now = Date.now();
const earlier = now - 10000; // 10 seconds earlier
const later = now + 10000;   // 10 seconds later

const tests = [
  { yesTime: earlier, noTime: later, expectedYes: 'maker', expectedNo: 'taker', desc: 'YES first → YES=maker' },
  { yesTime: later, noTime: earlier, expectedYes: 'taker', expectedNo: 'maker', desc: 'NO first → NO=maker' },
  { yesTime: now, noTime: now, expectedYes: 'maker', expectedNo: 'taker', desc: 'Equal time → YES=maker (<=)' },
];

for (const test of tests) {
  // YES uses determineMakerOrTaker (<=)
  const yesMakerOrTaker = determineMakerOrTaker(test.yesTime, test.noTime);
  // NO uses strict < comparison (only maker if strictly earlier)
  // This matches the actual implementation in OrderBook.ts and db/index.ts
  const noMakerOrTaker = test.noTime < test.yesTime ? 'maker' : 'taker';

  const yesPass = yesMakerOrTaker === test.expectedYes;
  const noPass = noMakerOrTaker === test.expectedNo;

  console.log(`\n   ${test.desc}`);
  console.log(`   - YES: ${yesMakerOrTaker} ${yesPass ? '✓' : '❌ EXPECTED ' + test.expectedYes}`);
  console.log(`   - NO:  ${noMakerOrTaker} ${noPass ? '✓' : '❌ EXPECTED ' + test.expectedNo}`);
}

// Test 4: Real-world scenario
console.log('\n4. Real-World Scenario:');
console.log('   YES BUY at $0.55, NO BUY at $0.50 (sum = $1.05, will match)');

const yesPrice = 55_000_000n;  // $0.55 in PRICE_SCALE
const noPrice = 50_000_000n;   // $0.50 in PRICE_SCALE
const matchAmount = 100_000n;  // 1 share (TOKEN_SCALE = 100,000)

// MUSD calculation: (amount × price) / 10,000,000
const yesMusdAmount = (matchAmount * yesPrice) / 10_000_000n;
const noMusdAmount = (matchAmount * noPrice) / 10_000_000n;

console.log(`\n   Match amount: ${Number(matchAmount) / 100_000} shares`);
console.log(`   YES MUSD: ${Number(yesMusdAmount) / 1_000_000} MUSD (raw: ${yesMusdAmount})`);
console.log(`   NO MUSD:  ${Number(noMusdAmount) / 1_000_000} MUSD (raw: ${noMusdAmount})`);

// Scenario A: YES order placed first (YES = maker, NO = taker)
console.log('\n   Scenario A: YES order placed first');
const yesFeeA = calculateFee(yesMusdAmount, true);  // maker
const noFeeA = calculateFee(noMusdAmount, false);   // taker
const totalFeesA = yesFeeA + noFeeA;

console.log(`   - YES fee (maker 0.5%): ${Number(yesFeeA) / 1_000_000} MUSD`);
console.log(`   - NO fee (taker 1.5%):  ${Number(noFeeA) / 1_000_000} MUSD`);
console.log(`   - Total fees: ${Number(totalFeesA) / 1_000_000} MUSD`);
console.log(`   - Net YES MUSD: ${Number(yesMusdAmount - yesFeeA) / 1_000_000} MUSD`);
console.log(`   - Net NO MUSD:  ${Number(noMusdAmount - noFeeA) / 1_000_000} MUSD`);

// Scenario B: NO order placed first (NO = maker, YES = taker)
console.log('\n   Scenario B: NO order placed first');
const yesFeeB = calculateFee(yesMusdAmount, false); // taker
const noFeeB = calculateFee(noMusdAmount, true);    // maker
const totalFeesB = yesFeeB + noFeeB;

console.log(`   - YES fee (taker 1.5%): ${Number(yesFeeB) / 1_000_000} MUSD`);
console.log(`   - NO fee (maker 0.5%):  ${Number(noFeeB) / 1_000_000} MUSD`);
console.log(`   - Total fees: ${Number(totalFeesB) / 1_000_000} MUSD`);
console.log(`   - Net YES MUSD: ${Number(yesMusdAmount - yesFeeB) / 1_000_000} MUSD`);
console.log(`   - Net NO MUSD:  ${Number(noMusdAmount - noFeeB) / 1_000_000} MUSD`);

console.log('\n' + '='.repeat(60));
console.log('ALL TESTS COMPLETED');
console.log('='.repeat(60));
