/**
 * Verify UTXO data consistency between Electrum and raw transaction
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';
import { alice } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // The genesis TX from the fresh e2e test
  const genesisTxid = 'ebfb3d7f12c062818ff3a8b543781e35d0adddf0fae31e500ef9494e0bbe401e';
  
  console.log('='.repeat(60));
  console.log('VERIFYING UTXO DATA CONSISTENCY');
  console.log('='.repeat(60));
  
  // Get what Electrum returns
  console.log('\n1. ELECTRUM DATA (from getUtxos):');
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const electrumUtxo = tokenUtxos.find(u => u.txid === genesisTxid && u.vout === 0);
  
  if (electrumUtxo) {
    console.log('  txid:', electrumUtxo.txid);
    console.log('  vout:', electrumUtxo.vout);
    console.log('  satoshis:', electrumUtxo.satoshis);
    if (electrumUtxo.token) {
      console.log('  token.category:', electrumUtxo.token.category);
      console.log('  token.amount:', electrumUtxo.token.amount);
      if (electrumUtxo.token.nft) {
        console.log('  token.nft.capability:', electrumUtxo.token.nft.capability);
        console.log('  token.nft.commitment:', electrumUtxo.token.nft.commitment);
      }
    }
  } else {
    console.log('  UTXO not found! It may have been spent.');
    process.exit(1);
  }
  
  // Get what's actually in the raw transaction
  console.log('\n2. RAW TRANSACTION DATA:');
  const rawTxHex = await provider.getRawTransaction(genesisTxid);
  const rawTx = decodeTransactionUnsafe(hexToBin(rawTxHex));
  const rawOutput = rawTx.outputs[0];
  
  console.log('  valueSatoshis:', rawOutput.valueSatoshis);
  if (rawOutput.token) {
    console.log('  token.category:', binToHex(rawOutput.token.category));
    console.log('  token.amount:', rawOutput.token.amount);
    if (rawOutput.token.nft) {
      console.log('  token.nft.capability:', rawOutput.token.nft.capability);
      console.log('  token.nft.commitment:', binToHex(rawOutput.token.nft.commitment));
    }
  }
  
  // Compare
  console.log('\n3. COMPARISON:');
  const electrumCategory = electrumUtxo.token!.category;
  const rawCategory = binToHex(rawOutput.token!.category);
  console.log('  Categories match:', electrumCategory === rawCategory ? 'YES' : 'NO');
  console.log('    Electrum:', electrumCategory);
  console.log('    Raw TX:', rawCategory);
  
  // Test if TransactionBuilder correctly includes the token data
  console.log('\n4. TRANSACTIONBUILDER SOURCE OUTPUT TEST:');
  
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo) {
    console.log('  No fee UTXO available');
    process.exit(1);
  }
  
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Build a test transaction
  const testTx = new TransactionBuilder({ provider })
    .addInput(electrumUtxo, sigTemplate.unlockP2PKH())
    .addInput(feeUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: electrumUtxo.token!.category,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '',
        },
      },
    })
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: electrumUtxo.token!.category,
        amount: 100n,
      },
    })
    .addOutput({
      to: alice.address,
      amount: feeUtxo.satoshis - 2000n - 500n,
    });
  
  // Get the libauth template to see source outputs
  try {
    const template = testTx.getLibauthTemplate();
    console.log('  Template generated successfully');
    
    // Look at the template's data to understand what source outputs are being used
    if (template.entities && template.entities.parameters) {
      console.log('  Template parameters:', Object.keys(template.entities.parameters));
    }
    
    // Print the raw transaction for analysis
    const rawHex = testTx.build();
    console.log('  Built TX hex length:', rawHex.length);
    
    // Don't send, just analyze
    console.log('\n  NOT broadcasting - just analyzing');
    
  } catch (error: any) {
    console.log('  Error getting template:', error.message);
  }
  
  // Let's try a different approach - check if maybe the issue is with P2PKH vs P2PKH32
  console.log('\n5. LOCKING BYTECODE ANALYSIS:');
  console.log('  Output locking bytecode:', binToHex(rawOutput.lockingBytecode));
  console.log('  Length:', rawOutput.lockingBytecode.length, 'bytes');
  
  // Decode P2PKH
  // Standard P2PKH: OP_DUP OP_HASH160 <20 bytes> OP_EQUALVERIFY OP_CHECKSIG
  // 76 a9 14 <20 bytes> 88 ac
  if (rawOutput.lockingBytecode[0] === 0x76 && 
      rawOutput.lockingBytecode[1] === 0xa9 && 
      rawOutput.lockingBytecode[2] === 0x14) {
    console.log('  This is standard P2PKH (20-byte hash)');
    const pkh = rawOutput.lockingBytecode.slice(3, 23);
    console.log('  PKH:', binToHex(pkh));
  }
  
  process.exit(0);
}

main().catch(console.error);

