/**
 * Consolidate UTXOs for a wallet
 * 
 * Combines many small UTXOs into fewer larger ones.
 * Useful when a wallet has many dust UTXOs from previous transactions.
 * 
 * Usage:
 *   npx tsx scripts/consolidate-utxos.ts [wallet]
 * 
 * Where wallet is: coordinator, alice, bob, or oracle
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { coordinator, alice, bob, oracle } from './common.js';

const wallets: Record<string, typeof coordinator> = {
  coordinator,
  alice,
  bob,
  oracle,
};

async function consolidate(walletName: string) {
  const wallet = wallets[walletName];
  if (!wallet) {
    console.log(`Unknown wallet: ${walletName}`);
    console.log('Available: coordinator, alice, bob, oracle');
    process.exit(1);
  }

  console.log(`\n=== Consolidating UTXOs for ${walletName} ===`);
  console.log(`Address: ${wallet.address}`);

  const provider = new ElectrumNetworkProvider('chipnet');
  const utxos = await provider.getUtxos(wallet.address);
  
  // Filter to BCH-only UTXOs (no tokens)
  const bchUtxos = utxos.filter(u => !u.token);
  
  console.log(`\nFound ${bchUtxos.length} BCH UTXOs`);
  
  if (bchUtxos.length <= 1) {
    console.log('Nothing to consolidate.');
    return;
  }

  const totalSats = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Total: ${totalSats} sats`);

  // Take up to 50 UTXOs at a time (to avoid TX size limits)
  const maxInputs = 50;
  const inputUtxos = bchUtxos.slice(0, maxInputs);
  const inputTotal = inputUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  
  console.log(`\nConsolidating ${inputUtxos.length} UTXOs (${inputTotal} sats)...`);

  // Estimate fee: ~150 bytes per input + ~35 bytes per output + 10 bytes overhead
  const estimatedSize = BigInt(inputUtxos.length * 150 + 35 + 10);
  const feeRate = 1n; // 1 sat/byte
  const fee = estimatedSize * feeRate;
  
  const outputAmount = inputTotal - fee;
  
  if (outputAmount < 546n) {
    console.log('Not enough sats to cover fees. Fund the wallet first.');
    return;
  }

  console.log(`Fee: ${fee} sats`);
  console.log(`Output: ${outputAmount} sats`);

  const sigTemplate = new SignatureTemplate(wallet.privateKey);
  
  const tx = new TransactionBuilder({ provider });
  
  for (const utxo of inputUtxos) {
    tx.addInput(utxo, sigTemplate.unlockP2PKH());
  }
  
  tx.addOutput({
    to: wallet.address,
    amount: outputAmount,
  });

  try {
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    console.log(`\n✅ Consolidated! TX: ${txid}`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
    
    if (bchUtxos.length > maxInputs) {
      console.log(`\n⚠️  ${bchUtxos.length - maxInputs} UTXOs remaining. Run again after TX confirms.`);
    }
  } catch (err: any) {
    console.error('❌ Failed:', err.message);
  }
}

// Run
const walletName = process.argv[2] || 'coordinator';
consolidate(walletName);
