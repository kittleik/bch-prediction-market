/**
 * Debug script: Print the exact UTXO token data to understand the minting issue
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { alice, binToHex, hexToBin } from './common.js';
import { encodeTransaction, decodeTransactionUnsafe } from '@bitauth/libauth';

async function main() {
  console.log('=== Debug Minting ===\n');
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Get Alice's token UTXOs
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  
  // Find a minting NFT
  const mintingUtxo = tokenUtxos.find(u => u.token?.nft?.capability === 'minting');
  if (!mintingUtxo) {
    console.log('❌ No minting NFT found');
    return;
  }
  
  console.log('Minting UTXO found:');
  console.log('  txid:', mintingUtxo.txid);
  console.log('  vout:', mintingUtxo.vout);
  console.log('  satoshis:', mintingUtxo.satoshis);
  console.log('  token:', JSON.stringify(mintingUtxo.token, (key, value) => 
    typeof value === 'bigint' ? value.toString() : value
  , 2));
  
  // Get a BCH UTXO for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ No BCH UTXO for fees');
    return;
  }
  
  console.log('\nFee UTXO:');
  console.log('  txid:', feeUtxo.txid);
  console.log('  satoshis:', feeUtxo.satoshis);
  
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  const category = mintingUtxo.token!.category;
  const mintAmount = 1000n;
  
  console.log('\n--- Building transaction ---');
  
  // Build transaction
  const tx = new TransactionBuilder({ provider })
    .addInput(mintingUtxo, sigTemplate.unlockP2PKH())
    .addInput(feeUtxo, sigTemplate.unlockP2PKH())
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
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: category,
        amount: mintAmount,
      },
    })
    .addOutput({
      to: alice.address,
      amount: feeUtxo.satoshis - 1000n - 500n,
    });
  
  // Get the raw transaction hex
  const rawTxHex = tx.build();
  console.log('\nRaw TX hex:', rawTxHex);
  
  // Decode to see the transaction structure
  const decodedTx = decodeTransactionUnsafe(hexToBin(rawTxHex));
  console.log('\nDecoded transaction:');
  console.log('  Version:', decodedTx.version);
  console.log('  Inputs:', decodedTx.inputs.length);
  console.log('  Outputs:', decodedTx.outputs.length);
  
  // Check outputs for token data
  for (let i = 0; i < decodedTx.outputs.length; i++) {
    const output = decodedTx.outputs[i];
    console.log(`\n  Output ${i}:`);
    console.log(`    valueSatoshis: ${output.valueSatoshis}`);
    console.log(`    lockingBytecode: ${binToHex(output.lockingBytecode)}`);
    if (output.token) {
      console.log(`    token:`);
      console.log(`      category: ${binToHex(output.token.category)}`);
      console.log(`      amount: ${output.token.amount}`);
      if (output.token.nft) {
        console.log(`      nft.capability: ${output.token.nft.capability}`);
        console.log(`      nft.commitment: ${binToHex(output.token.nft.commitment)}`);
      }
    } else {
      console.log(`    token: none`);
    }
  }
  
  // Try to get the libauth template for debugging
  console.log('\n--- Checking libauth template ---');
  try {
    const template = tx.getLibauthTemplate();
    console.log('Template generated successfully');
    
    // Check if the source outputs include token data
    if (template.entities) {
      console.log('Entities:', Object.keys(template.entities));
    }
  } catch (error: any) {
    console.log('Template error:', error.message);
  }
  
  console.log('\n--- NOT sending transaction (just debugging) ---');
}

main().catch(console.error);

