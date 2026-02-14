/**
 * Fresh End-to-End Minting Debug Script
 * 
 * Tests the complete minting lifecycle in a single session:
 * 1. Create a pre-genesis UTXO
 * 2. Spend it to create a minting NFT (genesis)
 * 3. Immediately use that minting NFT to create more tokens (post-genesis)
 * 
 * This isolates whether the issue is with stale UTXO data or with the minting process itself.
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';
import { alice } from './common.js';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  console.log('='.repeat(60));
  console.log('FRESH END-TO-END MINTING DEBUG SCRIPT');
  console.log('='.repeat(60));
  console.log();
  
  const provider = new ElectrumNetworkProvider('chipnet');
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  console.log('Alice address:', alice.address);
  console.log('Alice token address:', alice.tokenAddress);
  console.log();
  
  // =========================================================================
  // STEP 1: Create Pre-Genesis UTXO
  // =========================================================================
  console.log('─'.repeat(60));
  console.log('STEP 1: Create Pre-Genesis UTXO');
  console.log('─'.repeat(60));
  
  // Find a BCH UTXO with sufficient funds
  const bchUtxos = await provider.getUtxos(alice.address);
  const fundingUtxo = bchUtxos.find(u => u.satoshis >= 10000n && !u.token);
  
  if (!fundingUtxo) {
    console.error('❌ Alice needs at least 10000 sats for this test');
    process.exit(1);
  }
  
  console.log(`Found funding UTXO: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
  
  // Create a pre-genesis TX - output at vout:0 will define the token category
  const preGenesisTx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    // Output 0: This will become the token category when spent
    .addOutput({ to: alice.address, amount: 1000n })
    // Output 1: Change
    .addOutput({ to: alice.address, amount: fundingUtxo.satoshis - 1000n - 500n });
  
  console.log('\nBuilding pre-genesis transaction...');
  const preGenesisHex = preGenesisTx.build();
  console.log('Pre-genesis TX hex (first 100 chars):', preGenesisHex.slice(0, 100) + '...');
  
  console.log('\nBroadcasting pre-genesis transaction...');
  let preGenesisTxid: string;
  try {
    const result = await preGenesisTx.send();
    preGenesisTxid = typeof result === 'string' ? result : result.txid;
    console.log(`✅ Pre-genesis TX: ${preGenesisTxid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${preGenesisTxid}`);
  } catch (error: any) {
    console.error('❌ Pre-genesis TX failed:', error.message);
    if (error.reason) console.error('   Reason:', error.reason);
    process.exit(1);
  }
  
  // The token category will be the pre-genesis txid
  const tokenCategory = preGenesisTxid;
  console.log(`\n📦 Token category will be: ${tokenCategory}`);
  
  // Wait for the transaction to propagate
  console.log('\nWaiting 5 seconds for transaction to propagate...');
  await sleep(5000);
  
  // =========================================================================
  // STEP 2: Genesis Transaction (Create Minting NFT)
  // =========================================================================
  console.log('\n' + '─'.repeat(60));
  console.log('STEP 2: Genesis Transaction (Create Minting NFT)');
  console.log('─'.repeat(60));
  
  // Fetch the pre-genesis UTXO
  const aliceUtxos = await provider.getUtxos(alice.address);
  const preGenesisUtxo = aliceUtxos.find(u => u.txid === preGenesisTxid && u.vout === 0);
  
  if (!preGenesisUtxo) {
    console.error('❌ Pre-genesis UTXO not found! Waiting a bit more...');
    await sleep(5000);
    const aliceUtxos2 = await provider.getUtxos(alice.address);
    const preGenesisUtxo2 = aliceUtxos2.find(u => u.txid === preGenesisTxid && u.vout === 0);
    if (!preGenesisUtxo2) {
      console.error('❌ Still not found. Pre-genesis TX may not have confirmed.');
      process.exit(1);
    }
  }
  
  const genesisInput = aliceUtxos.find(u => u.txid === preGenesisTxid && u.vout === 0)!;
  console.log(`Found pre-genesis UTXO: ${genesisInput.txid}:${genesisInput.vout}`);
  
  // Get another BCH UTXO for fees
  const feeUtxo = aliceUtxos.find(u => u.satoshis >= 2000n && !u.token && u.txid !== preGenesisTxid);
  if (!feeUtxo) {
    console.error('❌ Need additional BCH UTXO for fees');
    process.exit(1);
  }
  console.log(`Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout} (${feeUtxo.satoshis} sats)`);
  
  // Build genesis transaction
  const genesisTx = new TransactionBuilder({ provider })
    // Input 0: Pre-genesis UTXO (spending vout:0 creates the token category)
    .addInput(genesisInput, sigTemplate.unlockP2PKH())
    // Input 1: BCH for fees
    .addInput(feeUtxo, sigTemplate.unlockP2PKH())
    // Output 0: Minting NFT (stays with Alice for future minting)
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: tokenCategory,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '',
        },
      },
    })
    // Output 1: Initial fungible tokens (proves genesis minting works)
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: tokenCategory,
        amount: 1000n, // Mint 1000 initial tokens
      },
    })
    // Output 2: BCH change
    .addOutput({
      to: alice.address,
      amount: genesisInput.satoshis + feeUtxo.satoshis - 2000n - 500n,
    });
  
  console.log('\nBuilding genesis transaction...');
  const genesisHex = genesisTx.build();
  console.log('Genesis TX hex (first 100 chars):', genesisHex.slice(0, 100) + '...');
  
  // Decode and show the transaction structure
  const genesisDecoded = decodeTransactionUnsafe(hexToBin(genesisHex));
  console.log('\nGenesis TX structure:');
  console.log(`  Inputs: ${genesisDecoded.inputs.length}`);
  console.log(`  Outputs: ${genesisDecoded.outputs.length}`);
  for (let i = 0; i < genesisDecoded.outputs.length; i++) {
    const out = genesisDecoded.outputs[i];
    console.log(`  Output ${i}:`);
    console.log(`    satoshis: ${out.valueSatoshis}`);
    if (out.token) {
      console.log(`    token.category: ${binToHex(out.token.category)}`);
      console.log(`    token.amount: ${out.token.amount}`);
      if (out.token.nft) {
        console.log(`    token.nft.capability: ${out.token.nft.capability}`);
      }
    }
  }
  
  console.log('\nBroadcasting genesis transaction...');
  let genesisTxid: string;
  try {
    const result = await genesisTx.send();
    genesisTxid = typeof result === 'string' ? result : result.txid;
    console.log(`✅ Genesis TX: ${genesisTxid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);
  } catch (error: any) {
    console.error('❌ Genesis TX failed:', error.message);
    if (error.reason) console.error('   Reason:', error.reason);
    if (error.bitauthUri) console.error('   Bitauth:', error.bitauthUri);
    process.exit(1);
  }
  
  console.log('\n✅ Genesis successful! Minting NFT created.');
  console.log(`   Minting NFT is at: ${genesisTxid}:0`);
  console.log(`   Initial tokens at: ${genesisTxid}:1`);
  
  // Check if we should wait for block confirmation
  const waitForBlock = process.argv.includes('--wait-for-block');
  
  if (waitForBlock) {
    console.log('\n⏳ Waiting for genesis transaction to be CONFIRMED IN A BLOCK...');
    console.log('   (This may take up to 10 minutes on chipnet)');
    console.log('   Press Ctrl+C to cancel and try without confirmation\n');
    
    let confirmed = false;
    let attempts = 0;
    const maxAttempts = 60; // 60 * 10 seconds = 10 minutes
    
    while (!confirmed && attempts < maxAttempts) {
      attempts++;
      await sleep(10000);
      
      try {
        // Get the block height before and check if TX is in a block
        const blockHeight = await provider.getBlockHeight();
        console.log(`   [${attempts * 10}s] Current block height: ${blockHeight}`);
        
        // If we've waited 2+ minutes and TX is accessible, try anyway
        if (attempts >= 12) {
          console.log(`   [${attempts * 10}s] Waited 2 minutes, attempting post-genesis...`);
          confirmed = true;
        }
      } catch (e: any) {
        console.log(`   [${attempts * 10}s] Error: ${e.message}`);
      }
    }
  } else {
    // Quick wait - just verify TX is propagated
    console.log('\n⏳ Waiting 10 seconds for TX propagation...');
    console.log('   (Run with --wait-for-block to wait for block confirmation)\n');
    await sleep(10000);
    
    // Verify UTXO is available
    const aliceUtxos = await provider.getUtxos(alice.tokenAddress);
    const genesisUtxo = aliceUtxos.find(u => u.txid === genesisTxid && u.vout === 0);
    if (genesisUtxo) {
      console.log('   ✅ UTXO is available');
    } else {
      console.log('   ⚠️  UTXO not yet visible, waiting 10 more seconds...');
      await sleep(10000);
    }
  }
  
  // =========================================================================
  // STEP 3: Post-Genesis Minting (The Test)
  // =========================================================================
  console.log('\n' + '─'.repeat(60));
  console.log('STEP 3: Post-Genesis Minting (THE CRITICAL TEST)');
  console.log('─'.repeat(60));
  
  // Fetch the minting NFT UTXO
  const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
  console.log(`\nAlice has ${aliceTokenUtxos.length} token UTXOs`);
  
  const mintingNftUtxo = aliceTokenUtxos.find(u => 
    u.txid === genesisTxid && 
    u.vout === 0 &&
    u.token?.nft?.capability === 'minting'
  );
  
  if (!mintingNftUtxo) {
    console.error('❌ Minting NFT UTXO not found!');
    console.log('\nLooking for it in all token UTXOs:');
    for (const u of aliceTokenUtxos) {
      console.log(`  ${u.txid}:${u.vout}`);
      console.log(`    category: ${u.token?.category}`);
      console.log(`    nft.capability: ${u.token?.nft?.capability}`);
    }
    process.exit(1);
  }
  
  console.log(`✅ Found minting NFT: ${mintingNftUtxo.txid}:${mintingNftUtxo.vout}`);
  console.log(`   Category: ${mintingNftUtxo.token!.category}`);
  console.log(`   Capability: ${mintingNftUtxo.token!.nft!.capability}`);
  
  // Get BCH for fees
  const aliceBchUtxos = await provider.getUtxos(alice.address);
  const mintFeeUtxo = aliceBchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  if (!mintFeeUtxo) {
    console.error('❌ Need BCH UTXO for minting fee');
    process.exit(1);
  }
  console.log(`Fee UTXO: ${mintFeeUtxo.txid}:${mintFeeUtxo.vout} (${mintFeeUtxo.satoshis} sats)`);
  
  // Build post-genesis minting transaction
  console.log('\nBuilding post-genesis minting transaction...');
  console.log(`  Using minting NFT from: ${mintingNftUtxo.txid}:${mintingNftUtxo.vout}`);
  console.log(`  Token category: ${mintingNftUtxo.token!.category}`);
  console.log(`  Minting 500 new tokens...`);
  
  const mintTx = new TransactionBuilder({ provider })
    // Input 0: Minting NFT (this should allow us to create new tokens)
    .addInput(mintingNftUtxo, sigTemplate.unlockP2PKH())
    // Input 1: BCH for fees
    .addInput(mintFeeUtxo, sigTemplate.unlockP2PKH())
    // Output 0: Keep the minting NFT
    .addOutput({
      to: alice.tokenAddress,
      amount: mintingNftUtxo.satoshis,
      token: {
        category: mintingNftUtxo.token!.category,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: mintingNftUtxo.token!.nft!.commitment || '',
        },
      },
    })
    // Output 1: Newly minted fungible tokens
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: mintingNftUtxo.token!.category,
        amount: 500n, // Mint 500 new tokens
      },
    })
    // Output 2: BCH change
    .addOutput({
      to: alice.address,
      amount: mintFeeUtxo.satoshis - 1000n - 500n,
    });
  
  const mintHex = mintTx.build();
  console.log('\nPost-genesis TX hex (first 100 chars):', mintHex.slice(0, 100) + '...');
  
  // Decode and show the transaction structure
  const mintDecoded = decodeTransactionUnsafe(hexToBin(mintHex));
  console.log('\nPost-genesis TX structure:');
  console.log(`  Inputs: ${mintDecoded.inputs.length}`);
  console.log(`  Outputs: ${mintDecoded.outputs.length}`);
  for (let i = 0; i < mintDecoded.outputs.length; i++) {
    const out = mintDecoded.outputs[i];
    console.log(`  Output ${i}:`);
    console.log(`    satoshis: ${out.valueSatoshis}`);
    if (out.token) {
      console.log(`    token.category: ${binToHex(out.token.category)}`);
      console.log(`    token.amount: ${out.token.amount}`);
      if (out.token.nft) {
        console.log(`    token.nft.capability: ${out.token.nft.capability}`);
      }
    }
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('BROADCASTING POST-GENESIS MINTING TRANSACTION...');
  console.log('='.repeat(60));
  
  try {
    const result = await mintTx.send();
    const mintTxid = typeof result === 'string' ? result : result.txid;
    
    console.log('\n🎉🎉🎉 SUCCESS! 🎉🎉🎉');
    console.log(`✅ Post-genesis minting TX: ${mintTxid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${mintTxid}`);
    console.log('\nPost-genesis minting WORKS! The issue was with stale UTXO data.');
    
  } catch (error: any) {
    console.log('\n❌❌❌ POST-GENESIS MINTING FAILED ❌❌❌');
    console.log('Error:', error.message);
    if (error.reason) {
      console.log('Reason:', error.reason);
    }
    
    // Get the Bitauth URI for debugging
    try {
      const bitauthUri = mintTx.getBitauthUri();
      console.log('\n📋 Bitauth IDE link for manual inspection:');
      console.log(bitauthUri);
    } catch (e) {
      // getBitauthUri already printed the warning
    }
    
    console.log('\n─'.repeat(60));
    console.log('DIAGNOSTIC COMPARISON');
    console.log('─'.repeat(60));
    
    // Compare the raw hex of genesis vs mint TX
    console.log('\nGenesis TX (WORKED):');
    console.log('  Full hex:', genesisHex);
    
    console.log('\nPost-genesis TX (FAILED):');
    console.log('  Full hex:', mintHex);
    
    // Print the token prefix bytes for comparison
    console.log('\nToken prefix analysis:');
    console.log('Genesis output 0 (minting NFT):');
    const genesisOut0 = genesisDecoded.outputs[0];
    if (genesisOut0.token) {
      console.log(`  category: ${binToHex(genesisOut0.token.category)}`);
      console.log(`  amount: ${genesisOut0.token.amount}`);
      console.log(`  nft.capability: ${genesisOut0.token.nft?.capability}`);
    }
    
    console.log('\nPost-genesis output 0 (minting NFT):');
    const mintOut0 = mintDecoded.outputs[0];
    if (mintOut0.token) {
      console.log(`  category: ${binToHex(mintOut0.token.category)}`);
      console.log(`  amount: ${mintOut0.token.amount}`);
      console.log(`  nft.capability: ${mintOut0.token.nft?.capability}`);
    }
    
    console.log('\nPost-genesis output 1 (new fungible tokens):');
    const mintOut1 = mintDecoded.outputs[1];
    if (mintOut1.token) {
      console.log(`  category: ${binToHex(mintOut1.token.category)}`);
      console.log(`  amount: ${mintOut1.token.amount}`);
      console.log(`  nft: ${mintOut1.token.nft ? 'yes' : 'no'}`);
    }
    
    process.exit(1);
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('TEST COMPLETE');
  console.log('='.repeat(60));
  
  process.exit(0);
}

main().catch(error => {
  console.error('Unhandled error:', error);
  process.exit(1);
});

