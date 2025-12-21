/**
 * Verify the minting NFT UTXO by fetching the raw transaction and decoding it
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // The minting NFT we're trying to spend
  const mintingNftTxid = 'ca9094d8be9d940da9654d3d21ff5d8f612488f7ec6bdf8516d6ff79ee069737';
  const mintingNftVout = 0;
  
  console.log('Fetching minting NFT transaction:', mintingNftTxid);
  const txHex = await provider.getRawTransaction(mintingNftTxid);
  
  const tx = decodeTransactionUnsafe(hexToBin(txHex));
  
  console.log('\nOutput', mintingNftVout, '(the minting NFT):');
  const output = tx.outputs[mintingNftVout];
  console.log('  satoshis:', output.valueSatoshis);
  console.log('  lockingBytecode:', binToHex(output.lockingBytecode));
  if (output.token) {
    console.log('  token.category:', binToHex(output.token.category));
    console.log('  token.amount:', output.token.amount);
    if (output.token.nft) {
      console.log('  token.nft.capability:', output.token.nft.capability);
      console.log('  token.nft.commitment:', binToHex(output.token.nft.commitment));
    } else {
      console.log('  token.nft: undefined (NO NFT!)');
    }
  } else {
    console.log('  token: undefined (NO TOKEN!)');
  }
  
  // Print all outputs for context
  console.log('\n--- All outputs in this transaction ---');
  for (let i = 0; i < tx.outputs.length; i++) {
    const out = tx.outputs[i];
    console.log(`\nOutput ${i}:`);
    console.log('  satoshis:', out.valueSatoshis);
    if (out.token) {
      console.log('  token.category:', binToHex(out.token.category));
      console.log('  token.amount:', out.token.amount);
      if (out.token.nft) {
        console.log('  token.nft.capability:', out.token.nft.capability);
      }
    } else {
      console.log('  (no token)');
    }
  }
  
  process.exit(0);
}

main().catch(console.error);

