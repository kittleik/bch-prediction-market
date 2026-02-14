/**
 * Simple test: Can we mint fungible tokens from a minting NFT in a P2PKH UTXO?
 * 
 * This isolates the minting issue from contract complexity.
 * If this works, the problem is with contract-based minting.
 * If this fails, the problem is with how we're using TransactionBuilder for minting.
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { alice, bob, binToHex } from './common.js';

async function main() {
  console.log('=== Simple Minting Test ===\n');
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Get Alice's token UTXOs (she has minting NFTs from previous market creations)
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  
  console.log(`Alice has ${tokenUtxos.length} token UTXOs:`);
  for (const u of tokenUtxos) {
    console.log(`  - ${u.txid}:${u.vout}`);
    console.log(`    sats: ${u.satoshis}`);
    console.log(`    category: ${u.token?.category}`);
    console.log(`    amount: ${u.token?.amount}`);
    console.log(`    nft.capability: ${u.token?.nft?.capability}`);
    console.log(`    nft.commitment: ${u.token?.nft?.commitment}`);
    console.log('');
  }
  
  // Find a minting NFT
  const mintingUtxo = tokenUtxos.find(u => u.token?.nft?.capability === 'minting');
  if (!mintingUtxo) {
    console.log('❌ No minting NFT found in Alice\'s wallet');
    return;
  }
  
  console.log(`\n✅ Found minting NFT: ${mintingUtxo.txid}:${mintingUtxo.vout}`);
  console.log(`   Category: ${mintingUtxo.token!.category}`);
  console.log(`   Capability: ${mintingUtxo.token!.nft!.capability}`);
  
  // Get a BCH UTXO for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ No BCH UTXO found for fees');
    return;
  }
  
  console.log(`\n   Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout} (${feeUtxo.satoshis} sats)`);
  
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  const category = mintingUtxo.token!.category;
  const mintAmount = 1000n; // Mint 1000 fungible tokens
  
  console.log(`\n--- Building transaction to mint ${mintAmount} tokens ---`);
  console.log(`Category: ${category}`);
  
  try {
    const tx = new TransactionBuilder({ provider })
      // Input 0: Minting NFT (this should allow us to create new tokens)
      .addInput(mintingUtxo, sigTemplate.unlockP2PKH())
      // Input 1: BCH for fees
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Keep the minting NFT
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingUtxo.satoshis,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: mintingUtxo.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: Newly minted fungible tokens to Bob
      .addOutput({
        to: bob.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: mintAmount,
        },
      })
      // Output 2: BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 1000n - 500n,
      });
    
    console.log('\nSending transaction...');
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`\n✅ SUCCESS! Minted ${mintAmount} tokens`);
    console.log(`   TX: ${txid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
    
  } catch (error: any) {
    console.log(`\n❌ FAILED: ${error.message}`);
    if (error.reason) {
      console.log(`   Reason: ${error.reason}`);
    }
  }
}

main().catch(console.error);

