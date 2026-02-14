/**
 * Test minting with combined NFT + FT in same output
 * 
 * Hypothesis: Maybe the new tokens need to be in the SAME output as the minting NFT
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';
import { alice, bob } from './common.js';

async function main() {
  console.log('='.repeat(60));
  console.log('TEST: Minting with combined NFT + FT in same output');
  console.log('='.repeat(60));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Find a minting NFT
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const mintingNft = tokenUtxos.find(u => u.token?.nft?.capability === 'minting');
  
  if (!mintingNft) {
    console.log('❌ No minting NFT found');
    process.exit(1);
  }
  
  console.log('\nFound minting NFT:', mintingNft.txid + ':' + mintingNft.vout);
  console.log('  category:', mintingNft.token!.category);
  console.log('  current FT amount:', mintingNft.token!.amount);
  
  // Get BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ No BCH for fees');
    process.exit(1);
  }
  
  const category = mintingNft.token!.category;
  
  // Test: Mint new tokens INTO the minting NFT output (combined)
  console.log('\n--- TEST: Minting NFT + new FT in SAME output ---');
  console.log('Input: Minting NFT with 0 FT');
  console.log('Output: Minting NFT with 100 FT (combined)');
  
  try {
    const tx = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Minting NFT WITH new fungible tokens (combined)
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingNft.satoshis,
        token: {
          category: category,
          amount: 100n,  // NEW! Minting 100 FT into this output
          nft: {
            capability: 'minting',
            commitment: mintingNft.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 500n,
      });
    
    // Show the transaction structure
    const txHex = tx.build();
    const decoded = decodeTransactionUnsafe(hexToBin(txHex));
    console.log('\nBuilt TX:');
    for (let i = 0; i < decoded.outputs.length; i++) {
      const out = decoded.outputs[i];
      console.log(`  Output ${i}:`);
      console.log(`    sats: ${out.valueSatoshis}`);
      if (out.token) {
        console.log(`    category: ${binToHex(out.token.category)}`);
        console.log(`    amount: ${out.token.amount}`);
        if (out.token.nft) {
          console.log(`    nft.capability: ${out.token.nft.capability}`);
        }
      }
    }
    
    console.log('\nBroadcasting...');
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('\n🎉 SUCCESS!');
    console.log('TX:', txid);
    console.log('Explorer:', `https://chipnet.chaingraph.cash/tx/${txid}`);
    console.log('\nThis proves: minting works when FT is in SAME output as NFT!');
    
  } catch (error: any) {
    console.log('\n❌ FAILED');
    console.log('Error:', error.message);
    if (error.reason) console.log('Reason:', error.reason);
  }
  
  // If combined works, try separate outputs again for comparison
  console.log('\n\n--- TEST 2: Same amount but SEPARATE outputs ---');
  console.log('Input: Minting NFT with 0 FT');
  console.log('Output 0: Minting NFT with 0 FT');
  console.log('Output 1: 100 FT only (no NFT)');
  
  // Need to refresh UTXOs since we may have spent the minting NFT
  const tokenUtxos2 = await provider.getUtxos(alice.tokenAddress);
  const mintingNft2 = tokenUtxos2.find(u => u.token?.nft?.capability === 'minting');
  
  if (!mintingNft2) {
    console.log('No minting NFT available for second test (may have been used)');
    process.exit(0);
  }
  
  const bchUtxos2 = await provider.getUtxos(alice.address);
  const feeUtxo2 = bchUtxos2.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo2) {
    console.log('No BCH for fees');
    process.exit(0);
  }
  
  try {
    const tx2 = new TransactionBuilder({ provider })
      .addInput(mintingNft2, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo2, sigTemplate.unlockP2PKH())
      // Output 0: Minting NFT only (no FT)
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingNft2.satoshis,
        token: {
          category: mintingNft2.token!.category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: mintingNft2.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: New FT only (no NFT) - to Bob
      .addOutput({
        to: bob.tokenAddress,
        amount: 1000n,
        token: {
          category: mintingNft2.token!.category,
          amount: 100n,
        },
      })
      // Output 2: BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo2.satoshis - 1000n - 500n,
      });
    
    console.log('\nBroadcasting...');
    const result = await tx2.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('\n🎉 SUCCESS!');
    console.log('TX:', txid);
    
  } catch (error: any) {
    console.log('\n❌ FAILED (as expected)');
    console.log('Error:', error.message);
  }
  
  process.exit(0);
}

main().catch(console.error);

