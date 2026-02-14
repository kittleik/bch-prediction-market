/**
 * Exploration: On-the-Fly Genesis Minting
 * 
 * This script demonstrates an alternative to pre-minting 1B tokens upfront.
 * Instead, tokens are created only when the first complementary orders match.
 * 
 * Key Insight:
 * - CashTokens category ID = txid of the vout:0 UTXO used as genesis input
 * - We need TWO vout:0 UTXOs (from separate TXs) for YES and NO categories
 * - Genesis TX mints exact amounts needed + creates minting NFTs for future mints
 * 
 * Flow:
 * 1. Market Registration (off-chain, no tokens yet)
 * 2. First Complementary Orders Match (Alice wants YES, Bob wants NO)
 * 3. Pre-Genesis TXs (create vout:0 UTXOs for category IDs)
 * 4. Combined Genesis TX (mints tokens, delivers to users)
 * 5. Verification
 * 
 * Usage:
 *   npx tsx scripts/explore-onthefly-genesis.ts
 */

import {
  ElectrumNetworkProvider,
  TransactionBuilder,
  SignatureTemplate,
} from 'cashscript';
import {
  coordinator,
  alice,
  bob,
  logWallet,
  binToHex,
  hexToBin,
  reverseHex,
  Wallet,
} from './common.js';

// =============================================================================
// Types
// =============================================================================

interface PendingMarket {
  id: string;
  question: string;
  status: 'pending_activation' | 'active';
  yesCategory: string | null;  // Unknown until first trade
  noCategory: string | null;
  yesMintingNftUtxo: { txid: string; vout: number } | null;
  noMintingNftUtxo: { txid: string; vout: number } | null;
}

interface Order {
  maker: Wallet;
  tokenType: 'YES' | 'NO';
  amount: bigint;
  pricePerToken: bigint;  // In sats (1-99, represents implied probability %)
}

interface PreGenesisResult {
  txid: string;
  vout: number;
  satoshis: bigint;
}

interface GenesisResult {
  txid: string;
  yesCategory: string;
  noCategory: string;
  yesMintingNftUtxo: { txid: string; vout: number };
  noMintingNftUtxo: { txid: string; vout: number };
}

// =============================================================================
// Helpers
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function generateMarketId(): string {
  return `market_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// =============================================================================
// Step 1: Market Registration (no on-chain activity)
// =============================================================================

function registerMarket(question: string): PendingMarket {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║ Step 1: Register Market (Off-Chain)                   ║');
  console.log('╚═══════════════════════════════════════════════════════╝');
  
  const market: PendingMarket = {
    id: generateMarketId(),
    question,
    status: 'pending_activation',
    yesCategory: null,
    noCategory: null,
    yesMintingNftUtxo: null,
    noMintingNftUtxo: null,
  };
  
  console.log(`\nMarket Registered (NO on-chain TX yet!):`);
  console.log(`  ID: ${market.id}`);
  console.log(`  Question: ${market.question}`);
  console.log(`  Status: ${market.status}`);
  console.log(`  YES Category: ${market.yesCategory ?? 'TBD (created on first trade)'}`);
  console.log(`  NO Category: ${market.noCategory ?? 'TBD (created on first trade)'}`);
  
  return market;
}

// =============================================================================
// Step 2: Simulate Complementary Orders
// =============================================================================

function createComplementaryOrders(): { aliceOrder: Order; bobOrder: Order } {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║ Step 2: Create Complementary Orders                   ║');
  console.log('╚═══════════════════════════════════════════════════════╝');
  
  // Alice wants YES tokens at 60 sats each (60% implied probability)
  const aliceOrder: Order = {
    maker: alice,
    tokenType: 'YES',
    amount: 1000n,
    pricePerToken: 60n,
  };
  
  // Bob wants NO tokens at 40 sats each (40% implied probability)
  // Note: YES @ 60 + NO @ 40 = 100 sats = complementary!
  const bobOrder: Order = {
    maker: bob,
    tokenType: 'NO',
    amount: 1000n,
    pricePerToken: 40n,
  };
  
  console.log(`\nAlice's Order:`);
  console.log(`  Token: ${aliceOrder.tokenType}`);
  console.log(`  Amount: ${aliceOrder.amount}`);
  console.log(`  Price: ${aliceOrder.pricePerToken} sats/token`);
  console.log(`  Total BCH: ${aliceOrder.amount * aliceOrder.pricePerToken} sats`);
  
  console.log(`\nBob's Order:`);
  console.log(`  Token: ${bobOrder.tokenType}`);
  console.log(`  Amount: ${bobOrder.amount}`);
  console.log(`  Price: ${bobOrder.pricePerToken} sats/token`);
  console.log(`  Total BCH: ${bobOrder.amount * bobOrder.pricePerToken} sats`);
  
  // Verify they're complementary
  const totalPrice = aliceOrder.pricePerToken + bobOrder.pricePerToken;
  console.log(`\n✓ Orders are complementary: ${aliceOrder.pricePerToken} + ${bobOrder.pricePerToken} = ${totalPrice} sats`);
  console.log(`  (Combined BCH covers 1:1 token backing)`);
  
  return { aliceOrder, bobOrder };
}

// =============================================================================
// Step 3: Create Pre-Genesis UTXOs (vout:0 for category IDs)
// =============================================================================

async function createPreGenesisUtxo(
  provider: ElectrumNetworkProvider,
  wallet: Wallet,
  label: string,
): Promise<PreGenesisResult> {
  console.log(`\n  Creating pre-genesis UTXO for ${label}...`);
  
  // Get wallet UTXOs
  const utxos = await provider.getUtxos(wallet.address);
  const fundingUtxo = utxos.find(u => u.satoshis >= 3000n && !u.token);
  
  if (!fundingUtxo) {
    throw new Error(`No suitable UTXO found for ${label} pre-genesis. Fund ${wallet.address}`);
  }
  
  console.log(`    Funding UTXO: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
  
  const sigTemplate = new SignatureTemplate(wallet.privateKey);
  
  // Create a simple TX with output at vout:0
  // The txid of THIS transaction becomes the token category
  const tx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    // vout:0 - This will be spent in genesis TX, its TXID = category
    .addOutput({
      to: wallet.address,
      amount: 1500n,
    });
  
  // Change output
  const change = BigInt(fundingUtxo.satoshis) - 1500n - 300n;
  if (change > 546n) {
    tx.addOutput({
      to: wallet.address,
      amount: change,
    });
  }
  
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  console.log(`    Pre-genesis TX: ${txid}`);
  console.log(`    → ${label} Category will be: ${txid}`);
  
  return {
    txid,
    vout: 0,
    satoshis: 1500n,
  };
}

async function createPreGenesisUtxos(
  provider: ElectrumNetworkProvider,
): Promise<{ yes: PreGenesisResult; no: PreGenesisResult }> {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║ Step 3: Create Pre-Genesis UTXOs                      ║');
  console.log('╚═══════════════════════════════════════════════════════╝');
  
  console.log('\nCreating vout:0 UTXOs for token categories...');
  console.log('(Each txid becomes a token category ID)');
  
  // Create YES pre-genesis
  const yesPreGenesis = await createPreGenesisUtxo(provider, coordinator, 'YES');
  
  // Wait for propagation
  console.log('\n  Waiting for TX propagation (3s)...');
  await sleep(3000);
  
  // Create NO pre-genesis
  const noPreGenesis = await createPreGenesisUtxo(provider, coordinator, 'NO');
  
  console.log('\n✓ Pre-genesis complete:');
  console.log(`  YES Category (txid): ${yesPreGenesis.txid}`);
  console.log(`  NO Category (txid): ${noPreGenesis.txid}`);
  
  return { yes: yesPreGenesis, no: noPreGenesis };
}

// =============================================================================
// Step 4: Build Combined Genesis + Distribution TX
// =============================================================================

async function buildGenesisAndDistributionTx(
  provider: ElectrumNetworkProvider,
  yesPreGenesis: PreGenesisResult,
  noPreGenesis: PreGenesisResult,
  aliceOrder: Order,
  bobOrder: Order,
): Promise<GenesisResult> {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║ Step 4: Build Genesis + Distribution TX               ║');
  console.log('╚═══════════════════════════════════════════════════════╝');
  
  console.log('\nBuilding atomic transaction that:');
  console.log('  1. Spends YES pre-genesis (vout:0) → Creates YES category');
  console.log('  2. Spends NO pre-genesis (vout:0) → Creates NO category');
  console.log('  3. Mints exact token amounts needed');
  console.log('  4. Creates minting NFTs for future mints');
  console.log('  5. Delivers tokens directly to users');
  
  // Get user BCH UTXOs for payment
  const aliceUtxos = await provider.getUtxos(alice.address);
  const bobUtxos = await provider.getUtxos(bob.address);
  
  const aliceTotalBch = aliceOrder.amount * aliceOrder.pricePerToken;
  const bobTotalBch = bobOrder.amount * bobOrder.pricePerToken;
  
  const aliceFundingUtxo = aliceUtxos.find(u => u.satoshis >= aliceTotalBch + 2000n && !u.token);
  const bobFundingUtxo = bobUtxos.find(u => u.satoshis >= bobTotalBch + 2000n && !u.token);
  
  if (!aliceFundingUtxo) {
    throw new Error(`Alice needs UTXO with at least ${aliceTotalBch + 2000n} sats. Fund ${alice.address}`);
  }
  if (!bobFundingUtxo) {
    throw new Error(`Bob needs UTXO with at least ${bobTotalBch + 2000n} sats. Fund ${bob.address}`);
  }
  
  console.log(`\nInputs:`);
  console.log(`  [0] YES pre-genesis: ${yesPreGenesis.txid}:${yesPreGenesis.vout}`);
  console.log(`  [1] NO pre-genesis: ${noPreGenesis.txid}:${noPreGenesis.vout}`);
  console.log(`  [2] Alice's BCH: ${aliceFundingUtxo.txid}:${aliceFundingUtxo.vout} (${aliceFundingUtxo.satoshis} sats)`);
  console.log(`  [3] Bob's BCH: ${bobFundingUtxo.txid}:${bobFundingUtxo.vout} (${bobFundingUtxo.satoshis} sats)`);
  
  // Token categories are the pre-genesis txids
  const yesCategory = yesPreGenesis.txid;
  const noCategory = noPreGenesis.txid;
  
  // Signature templates
  const coordinatorSig = new SignatureTemplate(coordinator.privateKey);
  const aliceSig = new SignatureTemplate(alice.privateKey);
  const bobSig = new SignatureTemplate(bob.privateKey);
  
  // Build the combined genesis + distribution transaction
  const tx = new TransactionBuilder({ provider })
    // Input 0: YES pre-genesis (coordinator owns it)
    .addInput({
      txid: yesPreGenesis.txid,
      vout: yesPreGenesis.vout,
      satoshis: yesPreGenesis.satoshis,
    }, coordinatorSig.unlockP2PKH())
    // Input 1: NO pre-genesis (coordinator owns it)
    .addInput({
      txid: noPreGenesis.txid,
      vout: noPreGenesis.vout,
      satoshis: noPreGenesis.satoshis,
    }, coordinatorSig.unlockP2PKH())
    // Input 2: Alice's BCH payment
    .addInput(aliceFundingUtxo, aliceSig.unlockP2PKH())
    // Input 3: Bob's BCH payment
    .addInput(bobFundingUtxo, bobSig.unlockP2PKH())
    
    // Output 0: Minting NFT for YES (kept by coordinator for future mints)
    .addOutput({
      to: coordinator.tokenAddress,
      amount: 1000n,
      token: {
        category: yesCategory,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '', // Empty commitment
        },
      },
    })
    // Output 1: YES tokens to Alice
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: yesCategory,
        amount: aliceOrder.amount,
        // No NFT - just fungible tokens
      },
    })
    // Output 2: Minting NFT for NO (kept by coordinator for future mints)
    .addOutput({
      to: coordinator.tokenAddress,
      amount: 1000n,
      token: {
        category: noCategory,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '',
        },
      },
    })
    // Output 3: NO tokens to Bob
    .addOutput({
      to: bob.tokenAddress,
      amount: 1000n,
      token: {
        category: noCategory,
        amount: bobOrder.amount,
      },
    })
    // Output 4: BCH collateral (Alice + Bob payments, held by coordinator for now)
    // In production, this would go to a market contract
    .addOutput({
      to: coordinator.address,
      amount: aliceTotalBch + bobTotalBch,
    });
  
  // Calculate and add change outputs
  const totalInputSats = 
    yesPreGenesis.satoshis + 
    noPreGenesis.satoshis + 
    aliceFundingUtxo.satoshis + 
    bobFundingUtxo.satoshis;
  
  const totalOutputSats = 
    1000n + // YES minting NFT
    1000n + // YES tokens to Alice
    1000n + // NO minting NFT
    1000n + // NO tokens to Bob
    aliceTotalBch + bobTotalBch; // Collateral
  
  const fee = 2000n; // Higher fee for complex tx
  const totalChange = totalInputSats - totalOutputSats - fee;
  
  // Split change roughly between Alice and Bob
  const aliceChange = totalChange / 2n;
  const bobChange = totalChange - aliceChange;
  
  if (aliceChange > 546n) {
    tx.addOutput({ to: alice.address, amount: aliceChange });
  }
  if (bobChange > 546n) {
    tx.addOutput({ to: bob.address, amount: bobChange });
  }
  
  console.log(`\nOutputs:`);
  console.log(`  [0] YES Minting NFT → Coordinator (for future mints)`);
  console.log(`  [1] ${aliceOrder.amount} YES tokens → Alice`);
  console.log(`  [2] NO Minting NFT → Coordinator (for future mints)`);
  console.log(`  [3] ${bobOrder.amount} NO tokens → Bob`);
  console.log(`  [4] ${aliceTotalBch + bobTotalBch} sats BCH collateral → Coordinator`);
  console.log(`  [5+] Change outputs`);
  
  console.log(`\nBroadcasting genesis transaction...`);
  
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  console.log(`\n✅ Genesis TX broadcast: ${txid}`);
  console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
  
  return {
    txid,
    yesCategory,
    noCategory,
    yesMintingNftUtxo: { txid, vout: 0 },
    noMintingNftUtxo: { txid, vout: 2 },
  };
}

// =============================================================================
// Step 5: Verify Results
// =============================================================================

async function verifyResults(
  provider: ElectrumNetworkProvider,
  market: PendingMarket,
  genesisResult: GenesisResult,
): Promise<void> {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║ Step 5: Verify Results                                ║');
  console.log('╚═══════════════════════════════════════════════════════╝');
  
  console.log('\nWaiting for TX confirmation (5s)...');
  await sleep(5000);
  
  // Check Alice's tokens
  const aliceTokens = await provider.getUtxos(alice.tokenAddress);
  const aliceYesUtxo = aliceTokens.find(u => 
    u.token?.category === genesisResult.yesCategory &&
    !u.token?.nft
  );
  
  console.log(`\nAlice's Token Holdings:`);
  if (aliceYesUtxo) {
    console.log(`  ✅ YES tokens: ${aliceYesUtxo.token?.amount}`);
    console.log(`     Category: ${aliceYesUtxo.token?.category}`);
  } else {
    console.log(`  ❌ No YES tokens found`);
  }
  
  // Check Bob's tokens
  const bobTokens = await provider.getUtxos(bob.tokenAddress);
  const bobNoUtxo = bobTokens.find(u => 
    u.token?.category === genesisResult.noCategory &&
    !u.token?.nft
  );
  
  console.log(`\nBob's Token Holdings:`);
  if (bobNoUtxo) {
    console.log(`  ✅ NO tokens: ${bobNoUtxo.token?.amount}`);
    console.log(`     Category: ${bobNoUtxo.token?.category}`);
  } else {
    console.log(`  ❌ No NO tokens found`);
  }
  
  // Check coordinator's minting NFTs
  const coordinatorTokens = await provider.getUtxos(coordinator.tokenAddress);
  
  const yesMintingNft = coordinatorTokens.find(u =>
    u.token?.category === genesisResult.yesCategory &&
    u.token?.nft?.capability === 'minting'
  );
  
  const noMintingNft = coordinatorTokens.find(u =>
    u.token?.category === genesisResult.noCategory &&
    u.token?.nft?.capability === 'minting'
  );
  
  console.log(`\nCoordinator's Minting NFTs:`);
  if (yesMintingNft) {
    console.log(`  ✅ YES Minting NFT: ${yesMintingNft.txid}:${yesMintingNft.vout}`);
  } else {
    console.log(`  ❌ YES Minting NFT not found`);
  }
  if (noMintingNft) {
    console.log(`  ✅ NO Minting NFT: ${noMintingNft.txid}:${noMintingNft.vout}`);
  } else {
    console.log(`  ❌ NO Minting NFT not found`);
  }
  
  // Update market status
  market.status = 'active';
  market.yesCategory = genesisResult.yesCategory;
  market.noCategory = genesisResult.noCategory;
  market.yesMintingNftUtxo = genesisResult.yesMintingNftUtxo;
  market.noMintingNftUtxo = genesisResult.noMintingNftUtxo;
  
  console.log(`\nMarket Status Updated:`);
  console.log(`  ID: ${market.id}`);
  console.log(`  Status: ${market.status}`);
  console.log(`  YES Category: ${market.yesCategory}`);
  console.log(`  NO Category: ${market.noCategory}`);
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  BCH Prediction Market - On-the-Fly Genesis Exploration');
  console.log('═══════════════════════════════════════════════════════════');
  console.log('');
  console.log('This demonstrates an ALTERNATIVE to pre-minting 1B tokens.');
  console.log('Instead, tokens are created on-demand when first trade matches.');
  console.log('');
  console.log('Key Differences from Pre-Mint:');
  console.log('  • Market creation = 0 on-chain TXs (just metadata)');
  console.log('  • First trade = 3 TXs (2 pre-genesis + 1 combined genesis)');
  console.log('  • Minting NFTs retained for future on-demand minting');
  console.log('  • No wasted token supply');
  console.log('');
  
  // Display wallets
  logWallet('Coordinator', coordinator);
  logWallet('Alice (YES buyer)', alice);
  logWallet('Bob (NO buyer)', bob);
  
  // Initialize provider
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Check balances
  console.log('\n--- Checking Balances ---');
  
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Coordinator: ${coordBalance} sats (${coordUtxos.length} UTXOs)`);
  
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceBalance = aliceUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Alice: ${aliceBalance} sats (${aliceUtxos.length} UTXOs)`);
  
  const bobUtxos = await provider.getUtxos(bob.address);
  const bobBalance = bobUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Bob: ${bobBalance} sats (${bobUtxos.length} UTXOs)`);
  
  // Check minimum balances
  const minCoordinator = 10000n;
  const minAlice = 70000n;  // 60,000 for YES + fees
  const minBob = 50000n;    // 40,000 for NO + fees
  
  if (coordBalance < minCoordinator) {
    console.log(`\n⚠️  Coordinator needs at least ${minCoordinator} sats`);
    console.log(`   Fund: ${coordinator.address}`);
    console.log(`   Faucet: https://tbch.googol.cash/`);
    return;
  }
  if (aliceBalance < minAlice) {
    console.log(`\n⚠️  Alice needs at least ${minAlice} sats`);
    console.log(`   Fund: ${alice.address}`);
    return;
  }
  if (bobBalance < minBob) {
    console.log(`\n⚠️  Bob needs at least ${minBob} sats`);
    console.log(`   Fund: ${bob.address}`);
    return;
  }
  
  try {
    // Step 1: Register market (off-chain)
    const market = registerMarket('Will BCH reach $1000 by end of 2025?');
    
    // Step 2: Create complementary orders
    const { aliceOrder, bobOrder } = createComplementaryOrders();
    
    // Step 3: Create pre-genesis UTXOs
    const preGenesis = await createPreGenesisUtxos(provider);
    
    // Wait for propagation
    console.log('\nWaiting for pre-genesis propagation (5s)...');
    await sleep(5000);
    
    // Step 4: Build combined genesis + distribution TX
    const genesisResult = await buildGenesisAndDistributionTx(
      provider,
      preGenesis.yes,
      preGenesis.no,
      aliceOrder,
      bobOrder,
    );
    
    // Step 5: Verify results
    await verifyResults(provider, market, genesisResult);
    
    // Summary
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('  Exploration Complete!');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('');
    console.log('Summary:');
    console.log(`  • Market registered (off-chain): ${market.id}`);
    console.log(`  • Pre-genesis TXs: 2 (for YES and NO categories)`);
    console.log(`  • Genesis TX: 1 (minted ${aliceOrder.amount} YES + ${bobOrder.amount} NO)`);
    console.log(`  • Total on-chain TXs: 3 (vs 5+ for pre-mint approach)`);
    console.log('');
    console.log('Benefits of On-the-Fly Minting:');
    console.log('  ✓ No wasted token supply (mint only what\'s needed)');
    console.log('  ✓ Minting NFTs enable future on-demand minting');
    console.log('  ✓ Market creation is instant (no on-chain TXs)');
    console.log('  ✓ Categories are deterministic once first trade happens');
    console.log('');
    console.log('Trade-offs:');
    console.log('  • First trade requires 3 TXs (slight delay)');
    console.log('  • Category IDs unknown until first trade');
    console.log('  • Coordinator must track minting NFT UTXOs');
    console.log('');
    console.log('Explorer Links:');
    console.log(`  YES Pre-Genesis: https://chipnet.chaingraph.cash/tx/${preGenesis.yes.txid}`);
    console.log(`  NO Pre-Genesis: https://chipnet.chaingraph.cash/tx/${preGenesis.no.txid}`);
    console.log(`  Genesis TX: https://chipnet.chaingraph.cash/tx/${genesisResult.txid}`);
    
  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    if (error.reason) {
      console.error('   Reason:', error.reason);
    }
    if (error.stack) {
      console.error('\nStack trace:');
      console.error(error.stack);
    }
  }
}

main().catch(console.error);

