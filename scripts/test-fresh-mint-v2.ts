/**
 * Fresh minting test v2 - using the existing minting NFT from the e2e test
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';
import { alice } from './common.js';

async function main() {
  console.log('='.repeat(60));
  console.log('FRESH MINTING TEST V2');
  console.log('='.repeat(60));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Use the minting NFT from the e2e test
  const genesisTxid = 'ebfb3d7f12c062818ff3a8b543781e35d0adddf0fae31e500ef9494e0bbe401e';
  
  console.log('\nLooking for minting NFT from:', genesisTxid);
  
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const mintingNft = tokenUtxos.find(u => 
    u.txid === genesisTxid && 
    u.vout === 0 && 
    u.token?.nft?.capability === 'minting'
  );
  
  if (!mintingNft) {
    console.log('❌ Minting NFT not found or already spent');
    console.log('\nAll token UTXOs with minting capability:');
    for (const u of tokenUtxos.filter(x => x.token?.nft?.capability === 'minting')) {
      console.log(`  ${u.txid}:${u.vout}`);
    }
    process.exit(1);
  }
  
  console.log('✅ Found minting NFT');
  console.log('  category:', mintingNft.token!.category);
  console.log('  capability:', mintingNft.token!.nft!.capability);
  
  // Get BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ No BCH for fees');
    process.exit(1);
  }
  
  console.log('\nFee UTXO:', feeUtxo.txid + ':' + feeUtxo.vout, '(' + feeUtxo.satoshis + ' sats)');
  
  // Build minting transaction with MINIMAL outputs
  console.log('\nBuilding transaction...');
  
  const category = mintingNft.token!.category;
  const mintAmount = 100n; // Mint 100 tokens
  
  const tx = new TransactionBuilder({ provider })
    // Input 0: Minting NFT
    .addInput(mintingNft, sigTemplate.unlockP2PKH())
    // Input 1: BCH for fees
    .addInput(feeUtxo, sigTemplate.unlockP2PKH())
    // Output 0: Keep minting NFT (preserve capability)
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
    // Output 1: New fungible tokens
    .addOutput({
      to: alice.tokenAddress,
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
  
  const txHex = tx.build();
  console.log('TX built successfully');
  console.log('TX hex length:', txHex.length);
  
  // Decode and verify
  const decoded = decodeTransactionUnsafe(hexToBin(txHex));
  console.log('\nVerifying built transaction:');
  console.log('  Inputs:', decoded.inputs.length);
  console.log('  Outputs:', decoded.outputs.length);
  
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
  
  // Verify the input source
  console.log('\nInput 0 references:', binToHex(decoded.inputs[0].outpointTransactionHash) + ':' + decoded.inputs[0].outpointIndex);
  console.log('Expected (genesis TX):      ', genesisTxid + ':0');
  
  // Check if categories match between input and outputs
  const inputCategory = mintingNft.token!.category;
  const out0Category = decoded.outputs[0].token ? binToHex(decoded.outputs[0].token.category) : 'none';
  const out1Category = decoded.outputs[1].token ? binToHex(decoded.outputs[1].token.category) : 'none';
  
  console.log('\nCategory check:');
  console.log('  Input (minting NFT):', inputCategory);
  console.log('  Output 0 (NFT kept):', out0Category);
  console.log('  Output 1 (new FT):', out1Category);
  console.log('  All match:', inputCategory === out0Category && inputCategory === out1Category);
  
  // Try broadcasting
  console.log('\n' + '='.repeat(60));
  console.log('BROADCASTING...');
  console.log('='.repeat(60));
  
  try {
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log('\n🎉 SUCCESS!');
    console.log('TXID:', txid);
    console.log('Explorer:', `https://chipnet.chaingraph.cash/tx/${txid}`);
  } catch (error: any) {
    console.log('\n❌ FAILED');
    console.log('Error:', error.message);
    if (error.reason) console.log('Reason:', error.reason);
  }
  
  process.exit(0);
}

main().catch(console.error);

