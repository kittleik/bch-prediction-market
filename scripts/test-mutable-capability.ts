/**
 * Test with mutable capability instead of minting
 * This is a diagnostic test to see if the error changes
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { alice } from './common.js';

async function main() {
  console.log('='.repeat(60));
  console.log('TEST: Using mutable capability instead of minting');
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
  console.log('  capability:', mintingNft.token!.nft!.capability);
  
  // Get BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ No BCH for fees');
    process.exit(1);
  }
  
  const category = mintingNft.token!.category;
  
  // Test 1: Try with 'mutable' in output
  console.log('\n--- TEST 1: Output uses capability="mutable" ---');
  try {
    const tx1 = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: NFT with MUTABLE (not minting)
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingNft.satoshis,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'mutable',  // Changed from 'minting'
            commitment: mintingNft.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: Try to create new tokens (should fail - no minting authority)
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: 100n,
        },
      })
      // Output 2: BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 1000n - 500n,
      });
    
    const result = await tx1.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('✅ SUCCESS (unexpected!):', txid);
  } catch (error: any) {
    console.log('❌ Error:', error.message);
    if (error.reason) console.log('   Reason:', error.reason);
  }
  
  // Test 2: Try with 'none' (immutable) in output
  console.log('\n--- TEST 2: Output uses capability="none" (immutable) ---');
  try {
    const tx2 = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: NFT with NONE (immutable)
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingNft.satoshis,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'none',  // Immutable
            commitment: mintingNft.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: Try to create new tokens
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: 100n,
        },
      })
      // Output 2: BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 1000n - 500n,
      });
    
    const result = await tx2.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('✅ SUCCESS (unexpected!):', txid);
  } catch (error: any) {
    console.log('❌ Error:', error.message);
    if (error.reason) console.log('   Reason:', error.reason);
  }
  
  // Test 3: Don't create new tokens, just transfer the minting NFT
  console.log('\n--- TEST 3: Just transfer minting NFT (no new tokens) ---');
  try {
    const tx3 = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Keep minting NFT
      .addOutput({
        to: alice.tokenAddress,
        amount: mintingNft.satoshis,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: mintingNft.token!.nft!.commitment || '',
          },
        },
      })
      // Output 1: BCH change (NO new tokens!)
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 500n,
      });
    
    const result = await tx3.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('✅ SUCCESS! TX:', txid);
    console.log('   This proves we CAN spend the minting NFT!');
    console.log('   Explorer:', `https://chipnet.chaingraph.cash/tx/${txid}`);
  } catch (error: any) {
    console.log('❌ Error:', error.message);
    if (error.reason) console.log('   Reason:', error.reason);
  }
  
  process.exit(0);
}

main().catch(console.error);

