/**
 * Check MUSD balance for an address
 * 
 * Usage: npx tsx scripts/check-balance.ts <address>
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { MUSD_CATEGORY_TXID, formatMusd } from '../src/config/musd.js';
import { toTokenAddress, isTokenAddress } from '../src/wallet/electrum.js';

async function main() {
  const address = process.argv[2];
  
  if (!address) {
    console.log('Usage: npx tsx scripts/check-balance.ts <address>');
    process.exit(0);
  }
  
  // Convert to token address if needed
  const tokenAddress = isTokenAddress(address) ? address : toTokenAddress(address);
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('='.repeat(60));
  console.log('Balance Check');
  console.log('='.repeat(60));
  console.log('');
  console.log('Address:', address);
  console.log('Token Address:', tokenAddress);
  console.log('MUSD Category:', MUSD_CATEGORY_TXID);
  console.log('');
  
  // Get UTXOs
  const utxos = await provider.getUtxos(tokenAddress);
  const musdUtxos = utxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);
  
  console.log('MUSD UTXOs:');
  let total = 0n;
  for (const u of musdUtxos) {
    console.log(`  - ${u.txid.slice(0,8)}...:${u.vout} = ${formatMusd(u.token!.amount)} MUSD`);
    total += u.token!.amount;
  }
  
  console.log('');
  console.log(`Total MUSD balance: ${formatMusd(total)} MUSD`);
  
  // Also check BCH
  const regularUtxos = await provider.getUtxos(address);
  let bchTotal = 0n;
  for (const u of regularUtxos.filter(u => !u.token)) {
    bchTotal += u.satoshis;
  }
  console.log(`BCH balance: ${Number(bchTotal) / 100_000_000} BCH`);
}

main().catch(console.error);
