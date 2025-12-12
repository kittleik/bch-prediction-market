/**
 * Debug: Show ALL UTXOs including token UTXOs
 */
import { ElectrumNetworkProvider } from 'cashscript';
import { coordinator } from './common.js';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('=== Coordinator UTXO Debug ===\n');
  console.log('Token Address:', coordinator.tokenAddress);
  
  const utxos = await provider.getUtxos(coordinator.tokenAddress);
  
  // Separate BCH-only and token UTXOs
  const bchOnly = utxos.filter(u => !u.token);
  const withTokens = utxos.filter(u => u.token);
  
  const bchOnlyTotal = bchOnly.reduce((sum, u) => sum + u.satoshis, 0n);
  const tokenUtxoTotal = withTokens.reduce((sum, u) => sum + u.satoshis, 0n);
  const grandTotal = utxos.reduce((sum, u) => sum + u.satoshis, 0n);
  
  console.log('\n--- Summary ---');
  console.log('Total UTXOs:', utxos.length);
  console.log('  BCH-only UTXOs:', bchOnly.length, '=', bchOnlyTotal.toString(), 'sats');
  console.log('  Token UTXOs:', withTokens.length, '=', tokenUtxoTotal.toString(), 'sats (locked with tokens!)');
  console.log('  Grand Total:', grandTotal.toString(), 'sats');
  
  console.log('\n--- BCH-Only UTXOs (spendable) ---');
  bchOnly.slice(0, 10).forEach(u => {
    console.log(' ', u.satoshis.toString().padStart(12), 'sats', u.txid.slice(0, 16) + '...:' + u.vout);
  });
  
  console.log('\n--- Token UTXOs (BCH locked with tokens) ---');
  withTokens.slice(0, 20).forEach(u => {
    const tokenType = u.token?.nft ? 'NFT' : 'FT';
    const amount = u.token?.amount || 0n;
    console.log(' ', u.satoshis.toString().padStart(12), 'sats +', tokenType, amount.toString(), 'tokens');
  });
  
  if (withTokens.length > 20) {
    console.log('  ... and', withTokens.length - 20, 'more token UTXOs');
  }
  
  console.log('\n--- The Problem ---');
  console.log('Your', (tokenUtxoTotal / 100000000n).toString(), 'BCH is LOCKED in token UTXOs!');
  console.log('The demo creates minting NFTs that consume BCH as dust.');
  console.log('');
  console.log('Solutions:');
  console.log('1. Fund coordinator with MORE BCH (new UTXO without tokens)');
  console.log('2. Burn/spend the token UTXOs to recover the BCH');
}

main().catch(console.error);

