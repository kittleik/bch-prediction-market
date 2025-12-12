/**
 * Quick balance check for all coordinator addresses
 */
import { ElectrumNetworkProvider } from 'cashscript';
import { coordinator } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('=== Coordinator Address Check ===\n');
  console.log('Regular Address:', coordinator.address);
  console.log('Token Address:', coordinator.tokenAddress);
  
  // Check regular address
  const regularUtxos = await provider.getUtxos(coordinator.address);
  const regularBalance = regularUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log('\nRegular Address:');
  console.log('  UTXOs:', regularUtxos.length);
  console.log('  Balance:', regularBalance.toString(), 'sats');
  
  // Check token address
  const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
  const tokenBalance = tokenUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  console.log('\nToken Address:');
  console.log('  UTXOs:', tokenUtxos.length);
  console.log('  Balance:', tokenBalance.toString(), 'sats');
  
  // Show largest UTXOs
  const allUtxos = [...regularUtxos, ...tokenUtxos].filter(u => !u.token);
  console.log('\nLargest BCH UTXOs (any address):');
  allUtxos
    .sort((a, b) => Number(b.satoshis - a.satoshis))
    .slice(0, 5)
    .forEach(u => console.log('  ', u.satoshis.toString().padStart(12), 'sats'));
}

main().catch(console.error);

