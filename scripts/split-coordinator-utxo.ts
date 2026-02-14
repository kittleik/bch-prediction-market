/**
 * Split the coordinator's large UTXO into smaller ones for market creation
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { coordinator } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  const utxos = await provider.getUtxos(coordinator.address);
  const bchUtxos = utxos.filter(u => !u.token);
  
  console.log('=== Splitting Large UTXO ===\n');
  
  // Find the large UTXO (>1M sats)
  const largeUtxo = bchUtxos.find(u => u.satoshis > 1000000n);
  
  if (!largeUtxo) {
    console.log('No large UTXO found (>1M sats)');
    console.log('\nCurrent BCH UTXOs:');
    bchUtxos.sort((a, b) => Number(b.satoshis - a.satoshis)).forEach((u, i) => {
      console.log(`  ${i+1}. ${u.satoshis} sats`);
    });
    return;
  }
  
  console.log(`Splitting large UTXO: ${largeUtxo.satoshis} sats`);
  console.log(`TXID: ${largeUtxo.txid}:${largeUtxo.vout}`);
  
  const sigTemplate = new SignatureTemplate(coordinator.privateKey);
  const tx = new TransactionBuilder({ provider })
    .addInput(largeUtxo, sigTemplate.unlockP2PKH());
  
  // Create 20 UTXOs of 50,000 sats each + remainder
  const numOutputs = 20;
  const perOutput = 50000n;
  const fee = 2000n;
  const remainder = largeUtxo.satoshis - (perOutput * BigInt(numOutputs)) - fee;
  
  console.log(`\nCreating ${numOutputs} UTXOs of ${perOutput} sats each`);
  console.log(`Fee: ${fee} sats`);
  console.log(`Remainder: ${remainder} sats`);
  
  for (let i = 0; i < numOutputs; i++) {
    tx.addOutput({ to: coordinator.address, amount: perOutput });
  }
  
  // Add remainder as last output
  if (remainder > 546n) {
    tx.addOutput({ to: coordinator.address, amount: remainder });
  }
  
  try {
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log(`\n✅ Split TX: ${txid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
  } catch (e: any) {
    console.error(`\n❌ Split failed: ${e.message}`);
  }
}

main().catch(console.error);

