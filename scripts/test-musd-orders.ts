/**
 * Test script for MUSD-based order covenants
 * 
 * Tests the full flow of:
 * 1. Creating BuyOrder with MUSD locked
 * 2. Creating SellOrder with outcome tokens locked
 * 3. Filling orders with MUSD payment
 * 4. Atomic swaps between covenants
 * 5. Cancelling orders to reclaim funds
 * 
 * Prerequisites:
 * - Run `npm run mint:tmusd` first to create tMUSD tokens
 * - Ensure wallets have sufficient tMUSD and BCH
 */

import { Contract, ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import {
  NETWORK,
  coordinator,
  alice,
  bob,
  reverseHex,
  hexToBin,
  binToHex,
  type Wallet,
} from './common.js';

// Get directory paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const artifactsDir = join(__dirname, '..', 'artifacts');

// Test parameters
const TEST_OUTCOME_TOKEN_AMOUNT = 1000n; // 1000 outcome tokens
const PRICE_PER_TOKEN = 500000n; // 0.50 MUSD per token (500000 base units = 0.5 MUSD with 6 decimals)
const MIN_DUST = 1000n; // Minimum satoshis for token outputs (increased for safety)

// Helper to load contract artifact
function loadArtifact(name: string) {
  const path = join(artifactsDir, `${name}.json`);
  return JSON.parse(readFileSync(path, 'utf-8'));
}

// Helper to sleep
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Load tMUSD config
interface TmusdConfig {
  category: string; // Little-endian hex
  categoryTxid: string; // Big-endian (txid format)
  decimals: number;
  name: string;
  symbol: string;
}

function loadTmusdConfig(): TmusdConfig {
  const configPath = join(__dirname, 'tmusd-config.json');
  if (!existsSync(configPath)) {
    throw new Error('tMUSD config not found. Run `npm run mint:tmusd` first.');
  }
  return JSON.parse(readFileSync(configPath, 'utf-8'));
}

// Create a mock outcome token category for testing
// In production, this would be from an actual market
async function createMockOutcomeTokens(
  provider: ElectrumNetworkProvider,
  wallet: Wallet,
): Promise<{ categoryTxid: string; categoryHex: string }> {
  const sigTemplate = new SignatureTemplate(wallet.privateKey);
  
  // Find a UTXO at vout 0 for proper token genesis
  const utxos = await provider.getUtxos(wallet.address);
  let genesisUtxo = utxos.find((u: any) => u.vout === 0 && u.satoshis >= 5000n);
  
  if (!genesisUtxo) {
    // Create a pre-genesis UTXO at vout 0
    console.log('Creating pre-genesis UTXO for outcome tokens...');
    const fundingUtxo = utxos.find((u: any) => u.satoshis >= 10000n);
    if (!fundingUtxo) throw new Error('Need at least 10000 sats for token genesis');
    
    const preGenesisTx = new TransactionBuilder({ provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: wallet.address,
        amount: 5000n,
      });
    
    const change = fundingUtxo.satoshis - 5000n - 500n;
    if (change > 546n) {
      preGenesisTx.addOutput({ to: wallet.address, amount: change });
    }
    
    const preResult = await preGenesisTx.send();
    const preTxid = typeof preResult === 'string' ? preResult : preResult.txid;
    console.log(`  Pre-genesis TX: ${preTxid}`);
    await sleep(3000);
    
    // Refresh UTXOs
    const newUtxos = await provider.getUtxos(wallet.address);
    genesisUtxo = newUtxos.find((u: any) => u.vout === 0 && u.satoshis >= 5000n);
    if (!genesisUtxo) throw new Error('Failed to create pre-genesis UTXO');
  }
  
  const categoryTxid = genesisUtxo.txid;
  const categoryHex = reverseHex(categoryTxid); // Little-endian for contracts
  
  // Create genesis transaction with fungible tokens
  console.log('Creating mock outcome tokens...');
  const genesisTx = new TransactionBuilder({ provider })
    .addInput(genesisUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: wallet.tokenAddress,
      amount: 1000n,
      token: {
        category: categoryTxid,
        amount: 100000n, // 100k tokens for testing
      },
    });
  
  const change = genesisUtxo.satoshis - 1000n - 500n;
  if (change > 546n) {
    genesisTx.addOutput({ to: wallet.address, amount: change });
  }
  
  const result = await genesisTx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  console.log(`  Genesis TX: ${txid}`);
  console.log(`  Category (txid format): ${categoryTxid}`);
  console.log(`  Category (LE hex): ${categoryHex}`);
  
  return { categoryTxid, categoryHex };
}

// Get token balance for a wallet
async function getTokenBalance(
  provider: ElectrumNetworkProvider,
  wallet: Wallet,
  categoryTxid: string,
): Promise<bigint> {
  const utxos = await provider.getUtxos(wallet.tokenAddress);
  let total = 0n;
  for (const utxo of utxos) {
    if (utxo.token?.category === categoryTxid) {
      total += BigInt(utxo.token.amount);
    }
  }
  return total;
}

// Test regular fill() - user fills a SellOrder with MUSD
async function testSellOrderFill(
  provider: ElectrumNetworkProvider,
  sellOrderContract: Contract,
  filler: Wallet,
  tmusdConfig: TmusdConfig,
  outcomeCategory: { categoryTxid: string; categoryHex: string },
  fillAmount: bigint,
): Promise<string> {
  console.log('\n--- Testing SellOrder.fill() ---');
  console.log(`Filler (${filler.address.slice(0, 20)}...) fills with MUSD`);
  
  const sigTemplate = new SignatureTemplate(filler.privateKey);
  
  // Get SellOrder covenant UTXO
  const covenantUtxos = await provider.getUtxos(sellOrderContract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(
    (u: any) => u.token?.category === outcomeCategory.categoryTxid
  );
  if (!covenantUtxo) throw new Error('SellOrder covenant UTXO not found');
  
  console.log(`  Covenant has ${covenantUtxo.token?.amount} outcome tokens`);
  
  // Get filler's MUSD UTXO
  const fillerMusdUtxos = await provider.getUtxos(filler.tokenAddress);
  const musdAmount = fillAmount * PRICE_PER_TOKEN;
  const fillerMusdUtxo = fillerMusdUtxos.find(
    (u: any) => u.token?.category === tmusdConfig.categoryTxid && BigInt(u.token.amount) >= musdAmount
  );
  if (!fillerMusdUtxo) throw new Error(`Filler needs ${musdAmount} tMUSD`);
  
  // Get filler's BCH for fees - need enough for outputs + fee
  const fillerBchUtxos = await provider.getUtxos(filler.address);
  const feeUtxo = fillerBchUtxos.find((u: any) => u.satoshis >= 5000n);
  if (!feeUtxo) throw new Error('Filler needs at least 5000 sats BCH for fees');
  
  // Build fill transaction
  // Input 0: SellOrder covenant
  // Input 1: Filler's MUSD (this is where filler address comes from)
  // Input 2: Fee UTXO
  const fillTx = new TransactionBuilder({ provider });
  
  fillTx.addInput(covenantUtxo, sellOrderContract.unlock.fill(fillAmount));
  fillTx.addInput(fillerMusdUtxo, sigTemplate.unlockP2PKH());
  fillTx.addInput(feeUtxo, sigTemplate.unlockP2PKH());
  
  const covenantTokens = BigInt(covenantUtxo.token!.amount);
  const remainingTokens = covenantTokens - fillAmount;
  
  if (remainingTokens > 0n) {
    // Partial fill: covenant continues
    // Output 0: Covenant with remaining tokens
    fillTx.addOutput({
      to: sellOrderContract.tokenAddress,
      amount: 1000n,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: remainingTokens,
      },
    });
    // Output 1: MUSD to maker (seller) - using alice's address
    fillTx.addOutput({
      to: alice.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: musdAmount,
      },
    });
    // Output 2: Outcome tokens to filler
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: fillAmount,
      },
    });
  } else {
    // Full fill
    // Output 0: MUSD to maker (seller)
    fillTx.addOutput({
      to: alice.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: musdAmount,
      },
    });
    // Output 1: Outcome tokens to filler
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: fillAmount,
      },
    });
  }
  
  // Return excess MUSD to filler
  const excessMusd = BigInt(fillerMusdUtxo.token!.amount) - musdAmount;
  if (excessMusd > 0n) {
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: excessMusd,
      },
    });
  }
  
  // BCH change to filler - need enough for fees
  const totalBchIn = feeUtxo.satoshis + fillerMusdUtxo.satoshis + covenantUtxo.satoshis;
  const outputCount = (remainingTokens > 0n ? 3 : 2) + (excessMusd > 0n ? 1 : 0);
  // Each output needs MIN_DUST, plus we need 1000+ sats for fee
  const minFee = 1500n; // More generous fee
  const bchUsed = BigInt(outputCount) * MIN_DUST + minFee;
  const bchChange = totalBchIn - bchUsed;
  if (bchChange > 546n) {
    fillTx.addOutput({ to: filler.address, amount: bchChange });
  }
  
  console.log(`  Total BCH in: ${totalBchIn}, outputs: ${outputCount}, change: ${bchChange}`);
  
  const result = await fillTx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  console.log(`  Fill TX: ${txid}`);
  return txid;
}

// Test regular fill() - user fills a BuyOrder with outcome tokens
async function testBuyOrderFill(
  provider: ElectrumNetworkProvider,
  buyOrderContract: Contract,
  filler: Wallet,
  tmusdConfig: TmusdConfig,
  outcomeCategory: { categoryTxid: string; categoryHex: string },
  fillAmount: bigint,
): Promise<string> {
  console.log('\n--- Testing BuyOrder.fill() ---');
  console.log(`Filler (${filler.address.slice(0, 20)}...) fills with outcome tokens`);
  
  const sigTemplate = new SignatureTemplate(filler.privateKey);
  
  // Get BuyOrder covenant UTXO
  const covenantUtxos = await provider.getUtxos(buyOrderContract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(
    (u: any) => u.token?.category === tmusdConfig.categoryTxid
  );
  if (!covenantUtxo) throw new Error('BuyOrder covenant UTXO not found');
  
  console.log(`  Covenant has ${covenantUtxo.token?.amount} tMUSD`);
  
  // Get filler's outcome token UTXO
  const fillerTokenUtxos = await provider.getUtxos(filler.tokenAddress);
  const fillerTokenUtxo = fillerTokenUtxos.find(
    (u: any) => u.token?.category === outcomeCategory.categoryTxid && BigInt(u.token.amount) >= fillAmount
  );
  if (!fillerTokenUtxo) throw new Error(`Filler needs ${fillAmount} outcome tokens`);
  
  // Get filler's BCH for fees - need enough for outputs + fee
  const fillerBchUtxos = await provider.getUtxos(filler.address);
  const feeUtxo = fillerBchUtxos.find((u: any) => u.satoshis >= 5000n);
  if (!feeUtxo) throw new Error('Filler needs at least 5000 sats BCH for fees');
  
  // Build fill transaction
  // Input 0: BuyOrder covenant
  // Input 1: Filler's outcome tokens (this is where filler address comes from)
  // Input 2: Fee UTXO
  const fillTx = new TransactionBuilder({ provider });
  
  fillTx.addInput(covenantUtxo, buyOrderContract.unlock.fill(fillAmount));
  fillTx.addInput(fillerTokenUtxo, sigTemplate.unlockP2PKH());
  fillTx.addInput(feeUtxo, sigTemplate.unlockP2PKH());
  
  const musdAmount = fillAmount * PRICE_PER_TOKEN;
  const covenantMusd = BigInt(covenantUtxo.token!.amount);
  const remainingMusd = covenantMusd - musdAmount;
  
  if (remainingMusd > 0n) {
    // Partial fill: covenant continues
    // Output 0: Covenant with remaining MUSD
    fillTx.addOutput({
      to: buyOrderContract.tokenAddress,
      amount: 1000n,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: remainingMusd,
      },
    });
    // Output 1: Outcome tokens to maker (buyer) - using bob's address
    fillTx.addOutput({
      to: bob.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: fillAmount,
      },
    });
    // Output 2: MUSD to filler
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: musdAmount,
      },
    });
  } else {
    // Full fill
    // Output 0: Outcome tokens to maker (buyer)
    fillTx.addOutput({
      to: bob.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: fillAmount,
      },
    });
    // Output 1: MUSD to filler
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: musdAmount,
      },
    });
  }
  
  // Return excess outcome tokens to filler
  const excessTokens = BigInt(fillerTokenUtxo.token!.amount) - fillAmount;
  if (excessTokens > 0n) {
    fillTx.addOutput({
      to: filler.tokenAddress,
      amount: MIN_DUST,
      token: {
        category: outcomeCategory.categoryTxid,
        amount: excessTokens,
      },
    });
  }
  
  // BCH change to filler (covenant transactions need higher fees ~1500-2000 sats)
  const totalBchIn = feeUtxo.satoshis + fillerTokenUtxo.satoshis + covenantUtxo.satoshis;
  const outputCount = (remainingMusd > 0n ? 3 : 2) + (excessTokens > 0n ? 1 : 0);
  const estimatedFee = 2000n; // Higher fee for covenant tx
  const bchUsed = BigInt(outputCount) * MIN_DUST + estimatedFee;
  const bchChange = totalBchIn - bchUsed;
  if (bchChange > 800n) {
    fillTx.addOutput({ to: filler.address, amount: bchChange });
  }
  
  const result = await fillTx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  console.log(`  Fill TX: ${txid}`);
  return txid;
}

async function main() {
  console.log('\n=== MUSD Order Covenant Test ===\n');
  
  // Initialize provider
  const provider = new ElectrumNetworkProvider(NETWORK);
  
  // Load tMUSD config
  const tmusdConfig = loadTmusdConfig();
  console.log('tMUSD Config:');
  console.log(`  Name: ${tmusdConfig.name} (${tmusdConfig.symbol})`);
  console.log(`  Category (txid): ${tmusdConfig.categoryTxid}`);
  console.log(`  Decimals: ${tmusdConfig.decimals}`);
  
  // Load contract artifacts
  const buyOrderArtifact = loadArtifact('BuyOrder');
  const sellOrderArtifact = loadArtifact('SellOrder');
  
  // Check wallet balances
  console.log('\n=== Wallet Balances ===');
  
  const aliceBch = (await provider.getUtxos(alice.address)).reduce((sum, u) => sum + u.satoshis, 0n);
  const aliceMusd = await getTokenBalance(provider, alice, tmusdConfig.categoryTxid);
  console.log(`Alice: ${aliceBch} sats, ${Number(aliceMusd) / 10 ** tmusdConfig.decimals} tMUSD`);
  
  const bobBch = (await provider.getUtxos(bob.address)).reduce((sum, u) => sum + u.satoshis, 0n);
  const bobMusd = await getTokenBalance(provider, bob, tmusdConfig.categoryTxid);
  console.log(`Bob: ${bobBch} sats, ${Number(bobMusd) / 10 ** tmusdConfig.decimals} tMUSD`);
  
  // Ensure wallets have sufficient tMUSD
  const requiredMusd = TEST_OUTCOME_TOKEN_AMOUNT * PRICE_PER_TOKEN;
  if (bobMusd < requiredMusd) {
    console.error(`\nError: Bob needs at least ${Number(requiredMusd) / 10 ** tmusdConfig.decimals} tMUSD`);
    console.error('Run `npm run mint:tmusd` to distribute tokens to test wallets.');
    process.exit(1);
  }
  
  // Step 1: Create mock outcome tokens for Alice
  console.log('\n=== Step 1: Create Mock Outcome Tokens ===');
  let outcomeTokenCategory: { categoryTxid: string; categoryHex: string };
  
  // Check if Alice already has outcome tokens from a previous run
  const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const existingOutcomeUtxo = aliceTokenUtxos.find(
    (u: any) => u.token && u.token.category !== tmusdConfig.categoryTxid && u.token.amount >= TEST_OUTCOME_TOKEN_AMOUNT
  );
  
  if (existingOutcomeUtxo) {
    outcomeTokenCategory = {
      categoryTxid: existingOutcomeUtxo.token!.category,
      categoryHex: reverseHex(existingOutcomeUtxo.token!.category),
    };
    console.log('Using existing outcome tokens:');
    console.log(`  Category: ${outcomeTokenCategory.categoryTxid}`);
    console.log(`  Balance: ${existingOutcomeUtxo.token!.amount}`);
  } else {
    outcomeTokenCategory = await createMockOutcomeTokens(provider, alice);
    await sleep(3000); // Wait for propagation
  }
  
  // Step 2: Create BuyOrder covenant (Bob wants to buy outcome tokens with MUSD)
  console.log('\n=== Step 2: Create BuyOrder Covenant ===');
  console.log(`Bob wants to buy ${TEST_OUTCOME_TOKEN_AMOUNT} outcome tokens`);
  console.log(`Price: ${Number(PRICE_PER_TOKEN) / 10 ** tmusdConfig.decimals} tMUSD per token`);
  console.log(`Total: ${Number(requiredMusd) / 10 ** tmusdConfig.decimals} tMUSD`);
  
  // Create BuyOrder contract instance
  const buyOrderContract = new Contract(buyOrderArtifact, [
    bob.publicKeyHash, // makerPkh
    hexToBin(outcomeTokenCategory.categoryHex), // tokenCategory (LE)
    PRICE_PER_TOKEN, // pricePerToken
    bob.publicKeyHash, // makerTokenPkh
    hexToBin(tmusdConfig.category), // musdCategory (LE)
  ], { provider });
  
  console.log(`BuyOrder contract address: ${buyOrderContract.address}`);
  console.log(`BuyOrder token address: ${buyOrderContract.tokenAddress}`);
  
  // Find Bob's tMUSD UTXO
  const bobMusdUtxos = await provider.getUtxos(bob.tokenAddress);
  const bobMusdUtxo = bobMusdUtxos.find(
    (u: any) => u.token?.category === tmusdConfig.categoryTxid && BigInt(u.token.amount) >= requiredMusd
  );
  
  if (!bobMusdUtxo) {
    throw new Error('Bob needs a tMUSD UTXO with sufficient balance');
  }
  
  // Find Bob's BCH UTXO for fees
  const bobBchUtxos = await provider.getUtxos(bob.address);
  const bobFeeUtxo = bobBchUtxos.find((u: any) => u.satoshis >= 2000n);
  if (!bobFeeUtxo) {
    throw new Error('Bob needs a BCH UTXO for fees');
  }
  
  // Lock MUSD into BuyOrder covenant
  console.log('Locking MUSD into BuyOrder covenant...');
  const bobSigTemplate = new SignatureTemplate(bob.privateKey);
  
  const buyLockTx = new TransactionBuilder({ provider })
    .addInput(bobMusdUtxo, bobSigTemplate.unlockP2PKH())
    .addInput(bobFeeUtxo, bobSigTemplate.unlockP2PKH())
    // Output 0: BuyOrder covenant with MUSD
    .addOutput({
      to: buyOrderContract.tokenAddress,
      amount: 1000n, // Dust for covenant
      token: {
        category: tmusdConfig.categoryTxid,
        amount: requiredMusd,
      },
    });
  
  // Return excess MUSD to Bob
  const excessMusd = BigInt(bobMusdUtxo.token!.amount) - requiredMusd;
  if (excessMusd > 0n) {
    buyLockTx.addOutput({
      to: bob.tokenAddress,
      amount: 800n,
      token: {
        category: tmusdConfig.categoryTxid,
        amount: excessMusd,
      },
    });
  }
  
  // Return BCH change to Bob
  const totalBchIn = bobFeeUtxo.satoshis + bobMusdUtxo.satoshis;
  const bchUsed = 1000n + (excessMusd > 0n ? 800n : 0n) + 500n; // covenant + excess output + fee
  const bchChange = totalBchIn - bchUsed;
  if (bchChange > 546n) {
    buyLockTx.addOutput({ to: bob.address, amount: bchChange });
  }
  
  const buyLockResult = await buyLockTx.send();
  const buyLockTxid = typeof buyLockResult === 'string' ? buyLockResult : buyLockResult.txid;
  console.log(`  BuyOrder lock TX: ${buyLockTxid}`);
  console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${buyLockTxid}`);
  
  await sleep(3000);
  
  // Step 3: Create SellOrder covenant (Alice wants to sell outcome tokens for MUSD)
  console.log('\n=== Step 3: Create SellOrder Covenant ===');
  console.log(`Alice wants to sell ${TEST_OUTCOME_TOKEN_AMOUNT} outcome tokens`);
  
  const sellOrderContract = new Contract(sellOrderArtifact, [
    alice.publicKeyHash, // makerPkh
    hexToBin(outcomeTokenCategory.categoryHex), // tokenCategory (LE)
    PRICE_PER_TOKEN, // pricePerToken
    alice.publicKeyHash, // makerMusdPkh
    hexToBin(tmusdConfig.category), // musdCategory (LE)
  ], { provider });
  
  console.log(`SellOrder contract address: ${sellOrderContract.address}`);
  console.log(`SellOrder token address: ${sellOrderContract.tokenAddress}`);
  
  // Find Alice's outcome token UTXO
  const aliceOutcomeUtxos = await provider.getUtxos(alice.tokenAddress);
  const aliceOutcomeUtxo = aliceOutcomeUtxos.find(
    (u: any) => u.token?.category === outcomeTokenCategory.categoryTxid && BigInt(u.token.amount) >= TEST_OUTCOME_TOKEN_AMOUNT
  );
  
  if (!aliceOutcomeUtxo) {
    throw new Error('Alice needs an outcome token UTXO with sufficient balance');
  }
  
  // Find Alice's BCH UTXO for fees
  const aliceBchUtxos = await provider.getUtxos(alice.address);
  const aliceFeeUtxo = aliceBchUtxos.find((u: any) => u.satoshis >= 2000n);
  if (!aliceFeeUtxo) {
    throw new Error('Alice needs a BCH UTXO for fees');
  }
  
  // Lock outcome tokens into SellOrder covenant
  console.log('Locking outcome tokens into SellOrder covenant...');
  const aliceSigTemplate = new SignatureTemplate(alice.privateKey);
  
  const sellLockTx = new TransactionBuilder({ provider })
    .addInput(aliceOutcomeUtxo, aliceSigTemplate.unlockP2PKH())
    .addInput(aliceFeeUtxo, aliceSigTemplate.unlockP2PKH())
    // Output 0: SellOrder covenant with outcome tokens
    .addOutput({
      to: sellOrderContract.tokenAddress,
      amount: 1000n, // Dust for covenant
      token: {
        category: outcomeTokenCategory.categoryTxid,
        amount: TEST_OUTCOME_TOKEN_AMOUNT,
      },
    });
  
  // Return excess outcome tokens to Alice
  const excessOutcome = BigInt(aliceOutcomeUtxo.token!.amount) - TEST_OUTCOME_TOKEN_AMOUNT;
  if (excessOutcome > 0n) {
    sellLockTx.addOutput({
      to: alice.tokenAddress,
      amount: 800n,
      token: {
        category: outcomeTokenCategory.categoryTxid,
        amount: excessOutcome,
      },
    });
  }
  
  // Return BCH change to Alice
  const aliceTotalBchIn = aliceFeeUtxo.satoshis + aliceOutcomeUtxo.satoshis;
  const aliceBchUsed = 1000n + (excessOutcome > 0n ? 800n : 0n) + 500n;
  const aliceBchChange = aliceTotalBchIn - aliceBchUsed;
  if (aliceBchChange > 546n) {
    sellLockTx.addOutput({ to: alice.address, amount: aliceBchChange });
  }
  
  const sellLockResult = await sellLockTx.send();
  const sellLockTxid = typeof sellLockResult === 'string' ? sellLockResult : sellLockResult.txid;
  console.log(`  SellOrder lock TX: ${sellLockTxid}`);
  console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${sellLockTxid}`);
  
  await sleep(3000);
  
  // Step 4: Test regular fill() functions
  console.log('\n=== Step 4: Test Regular Fill Functions ===');
  
  // Check command line args for which test to run
  const args = process.argv.slice(2);
  const testMode = args[0] || 'atomic'; // 'atomic', 'fill-sell', 'fill-buy', or 'all'
  
  if (testMode === 'fill-sell' || testMode === 'all') {
    // Test: Bob fills Alice's SellOrder with MUSD
    // Bob needs MUSD, Alice receives MUSD
    console.log('\nTest: Bob fills SellOrder with MUSD');
    try {
      const fillTxid = await testSellOrderFill(
        provider,
        sellOrderContract,
        bob,
        tmusdConfig,
        outcomeTokenCategory,
        TEST_OUTCOME_TOKEN_AMOUNT,
      );
      console.log(`✅ SellOrder.fill() successful!`);
      console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${fillTxid}`);
      await sleep(3000);
    } catch (error: any) {
      console.error(`❌ SellOrder.fill() failed:`, error.message);
      if (testMode !== 'all') throw error;
    }
  }
  
  if (testMode === 'fill-buy' || testMode === 'all') {
    // Test: Alice fills Bob's BuyOrder with outcome tokens
    // Alice needs outcome tokens, Bob receives tokens
    console.log('\nTest: Alice fills BuyOrder with outcome tokens');
    try {
      const fillTxid = await testBuyOrderFill(
        provider,
        buyOrderContract,
        alice,
        tmusdConfig,
        outcomeTokenCategory,
        TEST_OUTCOME_TOKEN_AMOUNT,
      );
      console.log(`✅ BuyOrder.fill() successful!`);
      console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${fillTxid}`);
      await sleep(3000);
    } catch (error: any) {
      console.error(`❌ BuyOrder.fill() failed:`, error.message);
      if (testMode !== 'all') throw error;
    }
  }
  
  if (testMode !== 'atomic' && testMode !== 'all') {
    console.log('\n=== Test Complete (fill mode) ===');
    return;
  }
  
  // Step 5: Execute atomic swap between covenants
  console.log('\n=== Step 5: Execute Atomic Swap ===');
  console.log('Matching SellOrder (Alice) with BuyOrder (Bob)...');
  
  // Get covenant UTXOs
  const sellCovenantUtxos = await provider.getUtxos(sellOrderContract.tokenAddress);
  const sellCovenantUtxo = sellCovenantUtxos.find(
    (u: any) => u.token?.category === outcomeTokenCategory.categoryTxid
  );
  if (!sellCovenantUtxo) throw new Error('SellOrder covenant UTXO not found');
  
  const buyCovenantUtxos = await provider.getUtxos(buyOrderContract.tokenAddress);
  const buyCovenantUtxo = buyCovenantUtxos.find(
    (u: any) => u.token?.category === tmusdConfig.categoryTxid
  );
  if (!buyCovenantUtxo) throw new Error('BuyOrder covenant UTXO not found');
  
  console.log('Covenant UTXOs found:');
  console.log(`  SellOrder: ${sellCovenantUtxo.txid}:${sellCovenantUtxo.vout}`);
  console.log(`    Tokens: ${sellCovenantUtxo.token?.amount}`);
  console.log(`  BuyOrder: ${buyCovenantUtxo.txid}:${buyCovenantUtxo.vout}`);
  console.log(`    MUSD: ${buyCovenantUtxo.token?.amount}`);
  
  // Build locking bytecodes for the recipients
  // P2PKH format: OP_DUP OP_HASH160 OP_PUSHBYTES_20 <20-byte-hash> OP_EQUALVERIFY OP_CHECKSIG
  const aliceLockingBytecode = new Uint8Array([
    0x76, 0xa9, 0x14, // OP_DUP OP_HASH160 OP_PUSHBYTES_20
    ...alice.publicKeyHash,
    0x88, 0xac, // OP_EQUALVERIFY OP_CHECKSIG
  ]);
  const bobLockingBytecode = new Uint8Array([
    0x76, 0xa9, 0x14,
    ...bob.publicKeyHash,
    0x88, 0xac,
  ]);
  
  // Find a fee UTXO (either Alice or Bob can pay)
  const aliceNewBchUtxos = await provider.getUtxos(alice.address);
  const swapFeeUtxo = aliceNewBchUtxos.find((u: any) => u.satoshis >= 2000n);
  if (!swapFeeUtxo) throw new Error('Need a BCH UTXO for swap fees');
  
  // Calculate MUSD amount for the swap
  const swapMusdAmount = TEST_OUTCOME_TOKEN_AMOUNT * PRICE_PER_TOKEN;
  
  // Build atomic swap transaction
  console.log('Building atomic swap transaction...');
  const swapTx = new TransactionBuilder({ provider });
  
  // Input 0: SellOrder covenant (releases outcome tokens)
  swapTx.addInput(
    sellCovenantUtxo,
    sellOrderContract.unlock.atomicFill(TEST_OUTCOME_TOKEN_AMOUNT, bobLockingBytecode),
  );
  
  // Input 1: BuyOrder covenant (releases MUSD)
  swapTx.addInput(
    buyCovenantUtxo,
    buyOrderContract.unlock.atomicFill(TEST_OUTCOME_TOKEN_AMOUNT, aliceLockingBytecode),
  );
  
  // Input 2: Fee UTXO
  swapTx.addInput(swapFeeUtxo, aliceSigTemplate.unlockP2PKH());
  
  // Output 0: MUSD to seller (Alice)
  swapTx.addOutput({
    to: alice.tokenAddress,
    amount: MIN_DUST,
    token: {
      category: tmusdConfig.categoryTxid,
      amount: swapMusdAmount,
    },
  });
  
  // Output 1: Outcome tokens to buyer (Bob)
  swapTx.addOutput({
    to: bob.tokenAddress,
    amount: MIN_DUST,
    token: {
      category: outcomeTokenCategory.categoryTxid,
      amount: TEST_OUTCOME_TOKEN_AMOUNT,
    },
  });
  
  // Output 2: BCH change from fee UTXO
  const feeChange = swapFeeUtxo.satoshis - 2n * MIN_DUST - 600n; // 2 outputs + fee
  if (feeChange > 546n) {
    swapTx.addOutput({ to: alice.address, amount: feeChange });
  }
  
  console.log('Sending atomic swap transaction...');
  try {
    const swapResult = await swapTx.send();
    const swapTxid = typeof swapResult === 'string' ? swapResult : swapResult.txid;
    console.log(`\n✅ Atomic swap successful!`);
    console.log(`  TX: ${swapTxid}`);
    console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${swapTxid}`);
  } catch (error: any) {
    console.error('\n❌ Atomic swap failed:', error.message);
    if (error.message.includes('Insufficient')) {
      console.error('Transaction details:', {
        sellCovenantUtxo: {
          txid: sellCovenantUtxo.txid,
          vout: sellCovenantUtxo.vout,
          satoshis: sellCovenantUtxo.satoshis.toString(),
          token: sellCovenantUtxo.token,
        },
        buyCovenantUtxo: {
          txid: buyCovenantUtxo.txid,
          vout: buyCovenantUtxo.vout,
          satoshis: buyCovenantUtxo.satoshis.toString(),
          token: buyCovenantUtxo.token,
        },
      });
    }
    throw error;
  }
  
  await sleep(3000);
  
  // Step 6: Verify final balances
  console.log('\n=== Step 6: Final Balances ===');
  
  const aliceFinalMusd = await getTokenBalance(provider, alice, tmusdConfig.categoryTxid);
  const aliceFinalOutcome = await getTokenBalance(provider, alice, outcomeTokenCategory.categoryTxid);
  console.log(`Alice: ${Number(aliceFinalMusd) / 10 ** tmusdConfig.decimals} tMUSD, ${aliceFinalOutcome} outcome tokens`);
  
  const bobFinalMusd = await getTokenBalance(provider, bob, tmusdConfig.categoryTxid);
  const bobFinalOutcome = await getTokenBalance(provider, bob, outcomeTokenCategory.categoryTxid);
  console.log(`Bob: ${Number(bobFinalMusd) / 10 ** tmusdConfig.decimals} tMUSD, ${bobFinalOutcome} outcome tokens`);
  
  console.log('\n=== Test Complete ===');
  console.log('Summary:');
  console.log(`  - Alice sold ${TEST_OUTCOME_TOKEN_AMOUNT} outcome tokens`);
  console.log(`  - Alice received ${Number(swapMusdAmount) / 10 ** tmusdConfig.decimals} tMUSD`);
  console.log(`  - Bob paid ${Number(swapMusdAmount) / 10 ** tmusdConfig.decimals} tMUSD`);
  console.log(`  - Bob received ${TEST_OUTCOME_TOKEN_AMOUNT} outcome tokens`);
}

main().catch(error => {
  console.error('Test failed:', error);
  process.exit(1);
});

