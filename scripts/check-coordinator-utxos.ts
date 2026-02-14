/**
 * Check coordinator BCH UTXOs and optionally consolidate them
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { coordinator } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('=== Coordinator UTXO Check ===\n');
  console.log(`Address: ${coordinator.address}`);
  
  const utxos = await provider.getUtxos(coordinator.address);
  const bchUtxos = utxos.filter(u => !u.token);
  const totalBch = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  
  console.log(`\nBCH Balance: ${totalBch} sats (${Number(totalBch) / 100_000_000} BCH)`);
  console.log(`BCH UTXOs count: ${bchUtxos.length}`);
  console.log(`UTXOs >= 5000 sats: ${bchUtxos.filter(u => u.satoshis >= 5000n).length}`);
  console.log(`UTXOs >= 10000 sats: ${bchUtxos.filter(u => u.satoshis >= 10000n).length}`);
  
  // Show top 10 largest BCH UTXOs
  console.log('\nLargest BCH UTXOs:');
  const sortedUtxos = [...bchUtxos].sort((a, b) => Number(b.satoshis - a.satoshis));
  sortedUtxos.slice(0, 10).forEach((u, i) => {
    console.log(`  ${i+1}. ${u.satoshis} sats (${u.txid.slice(0,8)}...:${u.vout})`);
  });
  
  // Check if we need to consolidate
  const largeUtxos = bchUtxos.filter(u => u.satoshis >= 10000n);
  
  if (largeUtxos.length < 3) {
    console.log('\n⚠️ Not enough large UTXOs for market creation!');
    console.log('Need at least 3 UTXOs >= 10000 sats for creating a market.');
    
    // Consolidate small UTXOs into larger ones
    const smallUtxos = bchUtxos.filter(u => u.satoshis < 10000n && u.satoshis >= 546n);
    
    if (smallUtxos.length > 0) {
      console.log(`\n🔄 Consolidating ${smallUtxos.length} small UTXOs...`);
      
      const sigTemplate = new SignatureTemplate(coordinator.privateKey);
      const tx = new TransactionBuilder({ provider });
      
      // Add up to 50 small inputs (to keep tx size reasonable)
      const inputsToUse = smallUtxos.slice(0, 50);
      let inputTotal = 0n;
      
      for (const utxo of inputsToUse) {
        tx.addInput(utxo, sigTemplate.unlockP2PKH());
        inputTotal += utxo.satoshis;
      }
      
      // Create outputs - split into multiple UTXOs for future market creation
      const fee = BigInt(inputsToUse.length * 150); // ~150 bytes per input
      const outputAmount = inputTotal - fee;
      
      if (outputAmount > 20000n) {
        // Split into multiple UTXOs
        const numOutputs = Math.min(5, Math.floor(Number(outputAmount) / 15000));
        const perOutput = outputAmount / BigInt(numOutputs);
        
        for (let i = 0; i < numOutputs; i++) {
          const amount = i === numOutputs - 1 
            ? outputAmount - (perOutput * BigInt(numOutputs - 1))
            : perOutput;
          tx.addOutput({ to: coordinator.address, amount });
        }
        
        console.log(`  Input total: ${inputTotal} sats`);
        console.log(`  Fee: ${fee} sats`);
        console.log(`  Creating ${numOutputs} outputs of ~${perOutput} sats each`);
        
        try {
          const result = await tx.send();
          const txid = typeof result === 'string' ? result : result.txid;
          console.log(`\n✅ Consolidation TX: ${txid}`);
          console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
        } catch (e: any) {
          console.error(`\n❌ Consolidation failed: ${e.message}`);
        }
      } else {
        console.log('  Not enough small UTXOs to consolidate meaningfully.');
      }
    } else {
      console.log('\nNo small UTXOs to consolidate.');
      console.log('You may need to fund the coordinator with more BCH.');
    }
  } else {
    console.log('\n✅ Coordinator has enough UTXOs for market creation.');
  }
}

main().catch(console.error);

