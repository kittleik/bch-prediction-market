/**
 * Send tMUSD to a recipient address
 * 
 * Usage: npx tsx scripts/send-tmusd.ts <recipient_address> <amount_musd>
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { MUSD_CATEGORY_TXID, formatMusd, parseMusd } from '../src/config/musd.js';
import { coordinator } from './common.js';
import { toTokenAddress, isTokenAddress } from '../src/wallet/electrum.js';

async function main() {
  const args = process.argv.slice(2);
  
  if (args.length < 1) {
    console.log('Usage: npx tsx scripts/send-tmusd.ts <recipient_address> [amount_musd]');
    console.log('');
    console.log('If no amount specified, shows coordinator MUSD balance');
    process.exit(0);
  }
  
  let recipientAddress = args[0];
  const amountMusd = args[1] ? parseMusd(args[1]) : null;
  
  // Convert to token address if needed (tokens must go to z-address)
  if (!isTokenAddress(recipientAddress)) {
    const tokenAddr = toTokenAddress(recipientAddress);
    console.log(`Converting to token address: ${recipientAddress} → ${tokenAddr}`);
    recipientAddress = tokenAddr;
  }
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('='.repeat(60));
  console.log('Send tMUSD');
  console.log('='.repeat(60));
  console.log('');
  console.log('MUSD Category:', MUSD_CATEGORY_TXID);
  console.log('Coordinator address:', coordinator.address);
  console.log('Coordinator token address:', coordinator.tokenAddress);
  console.log('');
  
  // Get coordinator's MUSD UTXOs
  const utxos = await provider.getUtxos(coordinator.tokenAddress);
  const musdUtxos = utxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);
  const bchUtxos = utxos.filter(u => !u.token && u.satoshis > 1000n);
  
  // Also check regular address for BCH
  const regularUtxos = await provider.getUtxos(coordinator.address);
  const moreBchUtxos = regularUtxos.filter(u => !u.token && u.satoshis > 1000n);
  bchUtxos.push(...moreBchUtxos);
  
  let totalMusd = 0n;
  console.log('Coordinator MUSD UTXOs:');
  for (const u of musdUtxos) {
    console.log(`  - ${u.txid.slice(0,8)}...:${u.vout} = ${formatMusd(u.token!.amount)} MUSD`);
    totalMusd += u.token!.amount;
  }
  console.log(`\nTotal MUSD balance: ${formatMusd(totalMusd)} MUSD`);
  console.log(`BCH UTXOs available: ${bchUtxos.length}`);
  
  if (!amountMusd) {
    console.log('\nNo amount specified. To send, run:');
    console.log(`  npx tsx scripts/send-tmusd.ts ${recipientAddress} 100`);
    return;
  }
  
  console.log(`\nRecipient: ${recipientAddress}`);
  console.log(`Amount to send: ${formatMusd(amountMusd)} MUSD`);
  
  if (totalMusd < amountMusd) {
    console.error(`\nInsufficient MUSD! Have ${formatMusd(totalMusd)}, need ${formatMusd(amountMusd)}`);
    process.exit(1);
  }
  
  if (bchUtxos.length === 0) {
    console.error('\nNo BCH UTXOs available for fees!');
    process.exit(1);
  }
  
  // Find a MUSD UTXO to use
  const musdUtxo = musdUtxos.find(u => u.token!.amount >= amountMusd);
  if (!musdUtxo) {
    console.error('\nNo single UTXO has enough MUSD. Need to combine UTXOs (not implemented).');
    process.exit(1);
  }
  
  // Find a BCH UTXO for fees
  const feeUtxo = bchUtxos[0];
  
  console.log('\nBuilding transaction...');
  
  const sigTemplate = new SignatureTemplate(coordinator.privateKey);
  
  const tx = new TransactionBuilder({ provider })
    .addInput(musdUtxo, sigTemplate.unlockP2PKH())
    .addInput(feeUtxo, sigTemplate.unlockP2PKH());
  
  // Output 1: MUSD to recipient
  tx.addOutput({
    to: recipientAddress,
    amount: 1000n,
    token: {
      category: MUSD_CATEGORY_TXID,
      amount: amountMusd,
    },
  });
  
  // Output 2: Change MUSD back to coordinator (if any)
  const changeMusd = musdUtxo.token!.amount - amountMusd;
  if (changeMusd > 0n) {
    tx.addOutput({
      to: coordinator.tokenAddress,
      amount: 800n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: changeMusd,
      },
    });
  }
  
  // Output 3: BCH change
  const totalBchIn = musdUtxo.satoshis + feeUtxo.satoshis;
  const bchUsed = 1000n + (changeMusd > 0n ? 800n : 0n) + 500n; // outputs + fee
  const bchChange = totalBchIn - bchUsed;
  if (bchChange > 546n) {
    tx.addOutput({
      to: coordinator.address,
      amount: bchChange,
    });
  }
  
  console.log('Sending transaction...');
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;
  
  console.log('\n✅ Transaction sent!');
  console.log(`   TXID: ${txid}`);
  console.log(`   Amount: ${formatMusd(amountMusd)} MUSD`);
  console.log(`   Recipient: ${recipientAddress}`);
  console.log(`\n   Explorer: https://chipnet.chaingraph.cash/tx/${txid}`);
}

main().catch(console.error);

