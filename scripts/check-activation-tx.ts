/**
 * Check the activation TX format
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // The activation TX for market_mjemrlj7_6xpr9p
  const txid = '4c92c58f800fbc9ffb2c26e383c87c4fe8827b2cf3e254ec0e88f0a47ffe3d6a';
  
  console.log('Fetching activation TX:', txid);
  const txHex = await provider.getRawTransaction(txid);
  console.log('\nRaw TX hex (first 200 chars):', txHex.slice(0, 200) + '...');
  
  const tx = decodeTransactionUnsafe(hexToBin(txHex));
  
  console.log('\nActivation TX outputs:');
  for (let i = 0; i < tx.outputs.length; i++) {
    const out = tx.outputs[i];
    console.log('\nOutput', i, ':');
    console.log('  satoshis:', out.valueSatoshis);
    console.log('  lockingBytecode (first 20):', binToHex(out.lockingBytecode).slice(0, 40) + '...');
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
  
  provider.disconnect();
}

main().catch(console.error);

