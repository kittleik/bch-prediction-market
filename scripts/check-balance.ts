import { ElectrumNetworkProvider } from 'cashscript';
import { alice, bob, oracle } from './common.js';

const provider = new ElectrumNetworkProvider('chipnet');

async function checkBalances() {
  console.log('Checking chipnet balances...\n');
  
  const addresses = [
    { name: 'Alice', address: alice.address },
    { name: 'Bob', address: bob.address },
    { name: 'Oracle', address: oracle.address },
  ];
  
  for (const { name, address } of addresses) {
    const utxos = await provider.getUtxos(address);
    const balance = utxos.reduce((sum, u) => sum + u.satoshis, 0n);
    console.log(`${name}: ${balance} sats`);
    console.log(`  Address: ${address}`);
    console.log(`  UTXOs: ${utxos.length}`);
    if (utxos.length > 0) {
      for (const utxo of utxos) {
        console.log(`    - ${utxo.txid}:${utxo.vout} = ${utxo.satoshis} sats`);
      }
    }
    console.log('');
  }
  
  const blockHeight = await provider.getBlockHeight();
  console.log(`Current block height: ${blockHeight}`);
}

checkBalances().catch(console.error);

