/**
 * Verify minting UTXO exists on-chain with correct capability
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';
import { alice } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Check the minting NFT UTXO from the fresh test
  const txid = 'ebfb3d7f12c062818ff3a8b543781e35d0adddf0fae31e500ef9494e0bbe401e';
  
  console.log('Fetching TX:', txid);
  try {
    const txHex = await provider.getRawTransaction(txid);
    console.log('\nRaw TX hex:', txHex.slice(0, 200), '...');
    
    const tx = decodeTransactionUnsafe(hexToBin(txHex));
    
    console.log('\nAll outputs:');
    for (let i = 0; i < tx.outputs.length; i++) {
      const out = tx.outputs[i];
      console.log(`\nOutput ${i}:`);
      console.log('  valueSatoshis:', out.valueSatoshis);
      console.log('  lockingBytecode:', binToHex(out.lockingBytecode));
      if (out.token) {
        console.log('  token.category:', binToHex(out.token.category));
        console.log('  token.amount:', out.token.amount);
        if (out.token.nft) {
          console.log('  token.nft.capability:', out.token.nft.capability);
          console.log('  token.nft.commitment:', binToHex(out.token.nft.commitment));
        }
      } else {
        console.log('  (no token)');
      }
    }
    
    // Check if the UTXO is still unspent
    console.log('\n--- Checking if UTXO is still unspent ---');
    const aliceTokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const matchingUtxo = aliceTokenUtxos.find(u => u.txid === txid && u.vout === 0);
    if (matchingUtxo) {
      console.log('✅ UTXO is unspent');
      console.log('  UTXO data from Electrum:');
      console.log('    txid:', matchingUtxo.txid);
      console.log('    vout:', matchingUtxo.vout);
      console.log('    satoshis:', matchingUtxo.satoshis);
      if (matchingUtxo.token) {
        console.log('    token.category:', matchingUtxo.token.category);
        console.log('    token.amount:', matchingUtxo.token.amount);
        if (matchingUtxo.token.nft) {
          console.log('    token.nft.capability:', matchingUtxo.token.nft.capability);
          console.log('    token.nft.commitment:', matchingUtxo.token.nft.commitment);
        }
      }
    } else {
      console.log('❌ UTXO has been spent or not found');
      console.log('   This could explain the error - we may be trying to spend a non-existent UTXO');
    }
    
  } catch (error: any) {
    console.error('Error:', error.message);
  }
  
  process.exit(0);
}

main().catch(console.error);

