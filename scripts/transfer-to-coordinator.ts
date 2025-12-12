/**
 * Transfer BCH from Alice and Bob to Coordinator
 */
import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { coordinator, alice, bob } from './common.js';

const AMOUNT_TO_TRANSFER = 200_000_000n; // 2 tBCH each

async function transferBch(
  provider: ElectrumNetworkProvider,
  fromWallet: { address: string; privateKey: Uint8Array },
  toAddress: string,
  amount: bigint,
  label: string,
): Promise<string> {
  console.log(`\n--- Transferring from ${label} ---`);
  console.log(`From: ${fromWallet.address}`);
  console.log(`To: ${toAddress}`);
  console.log(`Amount: ${amount} sats (${Number(amount) / 100_000_000} BCH)`);
  
  const utxos = await provider.getUtxos(fromWallet.address);
  const bchUtxos = utxos.filter(u => !u.token);
  
  const totalAvailable = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log(`Available: ${totalAvailable} sats (${bchUtxos.length} UTXOs)`);
  
  if (totalAvailable < amount + 1000n) {
    throw new Error(`${label} has insufficient funds: ${totalAvailable} < ${amount + 1000n}`);
  }
  
  // Find enough UTXOs to cover the amount
  let collected = 0n;
  const selectedUtxos: typeof bchUtxos = [];
  
  // Sort by size descending to use fewer UTXOs
  const sortedUtxos = [...bchUtxos].sort((a, b) => Number(b.satoshis - a.satoshis));
  
  for (const utxo of sortedUtxos) {
    selectedUtxos.push(utxo);
    collected += utxo.satoshis;
    if (collected >= amount + 1000n) break;
  }
  
  console.log(`Using ${selectedUtxos.length} UTXOs (${collected} sats)`);
  
  const sigTemplate = new SignatureTemplate(fromWallet.privateKey);
  const tx = new TransactionBuilder({ provider });
  
  // Add inputs
  for (const utxo of selectedUtxos) {
    tx.addInput(utxo, sigTemplate.unlockP2PKH());
  }
  
  // Main output - transfer amount
  tx.addOutput({ to: toAddress, amount });
  
  // Change back to sender
  const fee = 300n + BigInt(selectedUtxos.length) * 150n;
  const change = collected - amount - fee;
  
  if (change > 546n) {
    tx.addOutput({ to: fromWallet.address, amount: change });
    console.log(`Change: ${change} sats → back to ${label}`);
  }
  
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  console.log(`✅ TX: ${txid}`);
  return txid;
}

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('=== Transfer BCH to Coordinator ===');
  console.log(`Coordinator: ${coordinator.address}`);
  console.log(`Amount per wallet: ${AMOUNT_TO_TRANSFER} sats (${Number(AMOUNT_TO_TRANSFER) / 100_000_000} BCH)`);
  
  // Transfer from Alice
  const aliceTx = await transferBch(
    provider,
    alice,
    coordinator.address,
    AMOUNT_TO_TRANSFER,
    'Alice',
  );
  
  // Wait a moment
  await new Promise(r => setTimeout(r, 2000));
  
  // Transfer from Bob
  const bobTx = await transferBch(
    provider,
    bob,
    coordinator.address,
    AMOUNT_TO_TRANSFER,
    'Bob',
  );
  
  console.log('\n=== Transfer Complete ===');
  console.log(`Alice TX: ${aliceTx}`);
  console.log(`Bob TX: ${bobTx}`);
  console.log(`Total transferred: ${AMOUNT_TO_TRANSFER * 2n} sats (${Number(AMOUNT_TO_TRANSFER * 2n) / 100_000_000} BCH)`);
  
  // Check final balances
  console.log('\n--- Final Balances ---');
  await new Promise(r => setTimeout(r, 3000));
  
  const coordUtxos = await provider.getUtxos(coordinator.address);
  const coordBalance = coordUtxos.filter(u => !u.token).reduce((s, u) => s + u.satoshis, 0n);
  console.log(`Coordinator: ${coordBalance} sats (${Number(coordBalance) / 100_000_000} BCH)`);
}

main().catch(console.error);
