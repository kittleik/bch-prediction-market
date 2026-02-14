/**
 * tMUSD Test Stablecoin Minting Script
 * 
 * Creates a test stablecoin (tMUSD) on chipnet for testing prediction markets
 * with stablecoin payments instead of BCH.
 * 
 * Usage:
 *   npm run mint:tmusd           # Create tMUSD and distribute to test wallets
 *   npm run mint:tmusd -- --check # Just check balances
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { 
  coordinator, 
  alice, 
  bob, 
  Wallet,
  reverseHex,
  binToHex,
  hexToBin,
} from './common.js';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

// Get directory of this script
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Config file path
const CONFIG_PATH = path.join(__dirname, 'tmusd-config.json');

// Token specification
const TMUSD_DECIMALS = 6;
const TMUSD_SCALE = 10n ** BigInt(TMUSD_DECIMALS); // 1 tMUSD = 1,000,000 base units

// Initial supply: 1,000,000 tMUSD
const INITIAL_SUPPLY = 1_000_000n * TMUSD_SCALE;

// Distribution amounts (in whole tMUSD)
const ALICE_AMOUNT = 100_000n * TMUSD_SCALE;
const BOB_AMOUNT = 100_000n * TMUSD_SCALE;

interface TmusdConfig {
  category: string;        // Token category (little-endian hex, used in contracts)
  categoryTxid: string;    // Human-readable txid format (big-endian)
  genesisTxid: string;     // Genesis transaction ID
  decimals: number;
  name: string;
  symbol: string;
  createdAt: string;
}

/**
 * Format token amount for display
 */
function formatTmusd(amount: bigint): string {
  const whole = amount / TMUSD_SCALE;
  const fraction = amount % TMUSD_SCALE;
  if (fraction === 0n) {
    return `${whole.toLocaleString()} tMUSD`;
  }
  return `${whole}.${fraction.toString().padStart(TMUSD_DECIMALS, '0')} tMUSD`;
}

/**
 * Load existing config if it exists
 */
function loadConfig(): TmusdConfig | null {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const content = fs.readFileSync(CONFIG_PATH, 'utf-8');
      return JSON.parse(content);
    }
  } catch (e) {
    console.log('Could not load existing config:', e);
  }
  return null;
}

/**
 * Save config to file
 */
function saveConfig(config: TmusdConfig): void {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
  console.log(`\n✅ Config saved to ${CONFIG_PATH}`);
}

/**
 * Get token balance for a wallet
 * 
 * @param categoryTxid - Token category in txid format (big-endian, as returned by Electrum)
 */
async function getTokenBalance(
  provider: ElectrumNetworkProvider,
  wallet: Wallet,
  categoryTxid: string,
): Promise<bigint> {
  const utxos = await provider.getUtxos(wallet.tokenAddress);
  return utxos
    .filter(u => u.token?.category === categoryTxid)
    .reduce((sum, u) => sum + (u.token?.amount || 0n), 0n);
}

/**
 * Check and display balances for all test wallets
 * 
 * @param categoryTxid - Token category in txid format (big-endian)
 */
async function checkBalances(
  provider: ElectrumNetworkProvider,
  categoryTxid: string,
): Promise<void> {
  console.log('\n=== tMUSD Balances ===');
  console.log(`Category (txid): ${categoryTxid}`);
  console.log('');
  
  const wallets = [
    { name: 'Coordinator', wallet: coordinator },
    { name: 'Alice', wallet: alice },
    { name: 'Bob', wallet: bob },
  ];
  
  for (const { name, wallet } of wallets) {
    const balance = await getTokenBalance(provider, wallet, categoryTxid);
    console.log(`${name.padEnd(12)}: ${formatTmusd(balance)}`);
  }
}

/**
 * Create a pre-genesis UTXO at vout 0
 * 
 * CashToken genesis requires the input to be at vout 0 of its parent transaction.
 * This function creates a transaction with output 0 being our genesis-ready UTXO.
 */
async function createPreGenesisUtxo(
  provider: ElectrumNetworkProvider,
): Promise<{ txid: string; vout: number; satoshis: bigint }> {
  console.log('\nCreating pre-genesis UTXO (need vout 0 for token genesis)...');
  
  // Get coordinator UTXOs
  const utxos = await provider.getUtxos(coordinator.address);
  if (utxos.length === 0) {
    throw new Error(`Coordinator wallet has no UTXOs. Fund it first: ${coordinator.address}`);
  }
  
  // Find a UTXO with enough BCH
  const minSats = 10000n;
  const fundingUtxo = utxos.find(u => u.satoshis >= minSats && !u.token);
  if (!fundingUtxo) {
    throw new Error(`No UTXO with at least ${minSats} sats. Available UTXOs: ${utxos.length}`);
  }
  
  const sigTemplate = new SignatureTemplate(coordinator.privateKey);
  
  // Create a transaction where output 0 will be our genesis UTXO
  const genesisAmount = 5000n;
  const fee = 500n;
  const change = fundingUtxo.satoshis - genesisAmount - fee;
  
  let tx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    // Output 0: This will be used for token genesis
    .addOutput({
      to: coordinator.address,
      amount: genesisAmount,
    });
  
  // Output 1: Change (if any)
  if (change > 546n) {
    tx = tx.addOutput({
      to: coordinator.address,
      amount: change,
    });
  }
  
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  console.log(`  Pre-genesis TX: ${txid}`);
  console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
  
  return {
    txid,
    vout: 0,
    satoshis: genesisAmount,
  };
}

/**
 * Create tMUSD genesis transaction
 * 
 * This mints the initial supply of tMUSD tokens and creates a minting NFT
 * for future minting if needed.
 */
async function mintTmusd(
  provider: ElectrumNetworkProvider,
): Promise<TmusdConfig> {
  console.log('\n=== Creating tMUSD Genesis ===');
  console.log(`Initial Supply: ${formatTmusd(INITIAL_SUPPLY)}`);
  
  // Get coordinator UTXOs
  let utxos = await provider.getUtxos(coordinator.address);
  if (utxos.length === 0) {
    throw new Error(`Coordinator wallet has no UTXOs. Fund it first: ${coordinator.address}`);
  }
  
  // For token genesis, we need a UTXO at vout 0
  // Find one or create it
  let genesisUtxo = utxos.find(u => u.vout === 0 && u.satoshis >= 3000n && !u.token);
  
  if (!genesisUtxo) {
    // Create a pre-genesis UTXO at vout 0
    const preGenesis = await createPreGenesisUtxo(provider);
    
    // Wait for it to be visible
    console.log('  Waiting for pre-genesis to propagate...');
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // Refresh UTXOs
    utxos = await provider.getUtxos(coordinator.address);
    genesisUtxo = utxos.find(u => u.txid === preGenesis.txid && u.vout === 0);
    
    if (!genesisUtxo) {
      throw new Error('Pre-genesis UTXO not found after creation');
    }
  }
  
  console.log(`\nUsing genesis UTXO:`);
  console.log(`  txid: ${genesisUtxo.txid}`);
  console.log(`  vout: ${genesisUtxo.vout}`);
  console.log(`  sats: ${genesisUtxo.satoshis}`);
  
  // The token category will be this UTXO's txid (in little-endian format)
  const categoryTxid = genesisUtxo.txid;
  const category = reverseHex(categoryTxid);
  
  console.log(`\nToken category will be:`);
  console.log(`  Txid format: ${categoryTxid}`);
  console.log(`  Category (LE): ${category}`);
  
  // Build genesis transaction
  const sigTemplate = new SignatureTemplate(coordinator.privateKey);
  
  const tx = new TransactionBuilder({ provider })
    .addInput(genesisUtxo, sigTemplate.unlockP2PKH())
    // Output 0: Minting NFT (for future minting capability)
    .addOutput({
      to: coordinator.tokenAddress,
      amount: 1000n,
      token: {
        category: categoryTxid, // Use txid format for TransactionBuilder
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '',
        },
      },
    })
    // Output 1: Initial supply of fungible tokens to coordinator
    .addOutput({
      to: coordinator.tokenAddress,
      amount: 1000n,
      token: {
        category: categoryTxid,
        amount: INITIAL_SUPPLY,
      },
    });
  
  // Add change output if needed
  const fee = 500n;
  const change = genesisUtxo.satoshis - 2000n - fee;
  if (change > 546n) {
    tx.addOutput({
      to: coordinator.address,
      amount: change,
    });
  }
  
  console.log('\nBroadcasting genesis transaction...');
  const result = await tx.send();
  const genesisTxid = typeof result === 'string' ? result : result.txid;
  
  console.log(`\n✅ Genesis successful!`);
  console.log(`  TX: ${genesisTxid}`);
  console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);
  
  const config: TmusdConfig = {
    category,
    categoryTxid,
    genesisTxid,
    decimals: TMUSD_DECIMALS,
    name: 'Test MUSD',
    symbol: 'tMUSD',
    createdAt: new Date().toISOString(),
  };
  
  return config;
}

/**
 * Distribute tMUSD tokens to test wallets
 */
async function distributeTmusd(
  provider: ElectrumNetworkProvider,
  config: TmusdConfig,
): Promise<void> {
  console.log('\n=== Distributing tMUSD ===');
  
  // Check coordinator's token balance (use categoryTxid for Electrum queries)
  const coordBalance = await getTokenBalance(provider, coordinator, config.categoryTxid);
  console.log(`Coordinator balance: ${formatTmusd(coordBalance)}`);
  
  // Check if Alice and Bob already have tokens
  const aliceBalance = await getTokenBalance(provider, alice, config.categoryTxid);
  const bobBalance = await getTokenBalance(provider, bob, config.categoryTxid);
  
  console.log(`Alice balance: ${formatTmusd(aliceBalance)}`);
  console.log(`Bob balance: ${formatTmusd(bobBalance)}`);
  
  // Calculate what needs to be distributed
  const aliceNeeds = aliceBalance < ALICE_AMOUNT ? ALICE_AMOUNT - aliceBalance : 0n;
  const bobNeeds = bobBalance < BOB_AMOUNT ? BOB_AMOUNT - bobBalance : 0n;
  
  if (aliceNeeds === 0n && bobNeeds === 0n) {
    console.log('\n✅ All wallets already have sufficient tMUSD!');
    return;
  }
  
  const totalNeeded = aliceNeeds + bobNeeds;
  if (coordBalance < totalNeeded) {
    throw new Error(`Insufficient coordinator balance. Need ${formatTmusd(totalNeeded)}, have ${formatTmusd(coordBalance)}`);
  }
  
  console.log(`\nDistributing:`);
  if (aliceNeeds > 0n) console.log(`  Alice: ${formatTmusd(aliceNeeds)}`);
  if (bobNeeds > 0n) console.log(`  Bob: ${formatTmusd(bobNeeds)}`);
  
  // Get coordinator's token UTXOs (use categoryTxid for Electrum queries)
  const coordUtxos = await provider.getUtxos(coordinator.tokenAddress);
  const tokenUtxo = coordUtxos.find(
    u => u.token?.category === config.categoryTxid && u.token?.amount && u.token.amount >= totalNeeded
  );
  
  if (!tokenUtxo) {
    throw new Error('Could not find suitable token UTXO for distribution');
  }
  
  // Get a BCH UTXO for fees (need more for multiple outputs)
  const bchUtxos = await provider.getUtxos(coordinator.address);
  const feeUtxo = bchUtxos.find(u => !u.token && u.satoshis >= 10000n);
  
  if (!feeUtxo) {
    throw new Error(`Need BCH for fees (at least 10000 sats). Fund coordinator: ${coordinator.address}`);
  }
  
  console.log(`  Using fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout} (${feeUtxo.satoshis} sats)`);
  
  // Build distribution transaction
  const sigTemplate = new SignatureTemplate(coordinator.privateKey);
  
  let tx = new TransactionBuilder({ provider })
    .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
    .addInput(feeUtxo, sigTemplate.unlockP2PKH());
  
  let outputCount = 0;
  let totalDustNeeded = 0n;
  
  // Output to Alice if needed
  if (aliceNeeds > 0n) {
    tx = tx.addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: config.categoryTxid,
        amount: aliceNeeds,
      },
    });
    outputCount++;
    totalDustNeeded += 1000n;
  }
  
  // Output to Bob if needed
  if (bobNeeds > 0n) {
    tx = tx.addOutput({
      to: bob.tokenAddress,
      amount: 1000n,
      token: {
        category: config.categoryTxid,
        amount: bobNeeds,
      },
    });
    outputCount++;
    totalDustNeeded += 1000n;
  }
  
  // Return remaining tokens to coordinator
  const remainingTokens = tokenUtxo.token!.amount - totalNeeded;
  if (remainingTokens > 0n) {
    tx = tx.addOutput({
      to: coordinator.tokenAddress,
      amount: 1000n,
      token: {
        category: config.categoryTxid,
        amount: remainingTokens,
      },
    });
    outputCount++;
    totalDustNeeded += 1000n;
  }
  
  // Calculate fee (1 sat/byte estimate: ~300 bytes base + 100 per output)
  const estimatedSize = 300n + BigInt(outputCount) * 100n;
  const fee = estimatedSize > 1000n ? estimatedSize : 1000n;
  
  // BCH change (use dust from token UTXO + fee UTXO - outputs - fee)
  const totalInput = tokenUtxo.satoshis + feeUtxo.satoshis;
  const bchChange = totalInput - totalDustNeeded - fee;
  
  console.log(`  Inputs: ${totalInput} sats, Outputs: ${totalDustNeeded} sats, Fee: ${fee} sats`);
  
  if (bchChange > 546n) {
    tx = tx.addOutput({
      to: coordinator.address,
      amount: bchChange,
    });
  }
  
  console.log('\nBroadcasting distribution transaction...');
  const result = await tx.send();
  const distTxid = typeof result === 'string' ? result : result.txid;
  
  console.log(`\n✅ Distribution successful!`);
  console.log(`  TX: ${distTxid}`);
  console.log(`  Explorer: https://chipnet.chaingraph.cash/tx/${distTxid}`);
}

/**
 * Main function
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  
  console.log('=== tMUSD Test Stablecoin ===');
  console.log('Network: Chipnet');
  console.log('');
  
  // Initialize provider
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Load or create config
  let config = loadConfig();
  
  if (config) {
    console.log('Found existing tMUSD config:');
    console.log(`  Category: ${config.category}`);
    console.log(`  Genesis TX: ${config.genesisTxid}`);
    console.log(`  Created: ${config.createdAt}`);
    
    // Verify tokens exist on-chain (use categoryTxid for Electrum queries)
    const balance = await getTokenBalance(provider, coordinator, config.categoryTxid);
    if (balance === 0n) {
      // Check Alice and Bob too
      const aliceBal = await getTokenBalance(provider, alice, config.categoryTxid);
      const bobBal = await getTokenBalance(provider, bob, config.categoryTxid);
      
      if (aliceBal === 0n && bobBal === 0n) {
        console.log('\n⚠️  No tokens found on-chain. Config may be stale.');
        console.log('Creating new tMUSD...');
        config = null;
      }
    }
  }
  
  if (!config) {
    if (checkOnly) {
      console.log('\n❌ No tMUSD config found. Run without --check to create tokens.');
      return;
    }
    
    // Create new tMUSD
    config = await mintTmusd(provider);
    saveConfig(config);
    
    // Wait for transaction to propagate
    console.log('\nWaiting for transaction to propagate...');
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  
  // Check balances (use categoryTxid for Electrum queries)
  await checkBalances(provider, config.categoryTxid);
  
  // Distribute if not check-only mode
  if (!checkOnly) {
    await distributeTmusd(provider, config);
    
    // Show final balances
    console.log('\nWaiting for distribution to propagate...');
    await new Promise(resolve => setTimeout(resolve, 3000));
    await checkBalances(provider, config.categoryTxid);
  }
  
  console.log('\n=== Done ===');
  console.log(`\nTo use this token in contracts:`);
  console.log(`  Category (LE hex): ${config.category}`);
  console.log(`  Category (txid):   ${config.categoryTxid}`);
}

// Run
main().catch(console.error);

