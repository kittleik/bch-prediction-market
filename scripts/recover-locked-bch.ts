/**
 * Recover Locked BCH from Token UTXOs
 * 
 * This script burns all minting NFTs and FT tokens held by the coordinator,
 * recovering the locked BCH into clean, spendable UTXOs.
 */
import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { coordinator } from './common.js';
import * as readline from 'readline';

const BATCH_SIZE = 40; // Max UTXOs per transaction
const DELAY_BETWEEN_BATCHES_MS = 2000; // Wait between broadcasts

async function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('=== Recover Locked BCH from Token UTXOs ===\n');
  console.log('Coordinator Token Address:', coordinator.tokenAddress);
  console.log('Coordinator BCH Address:', coordinator.address);
  
  // Fetch all UTXOs
  const utxos = await provider.getUtxos(coordinator.tokenAddress);
  
  // Filter to token-only UTXOs
  const tokenUtxos = utxos.filter(u => u.token);
  const bchOnlyUtxos = utxos.filter(u => !u.token);
  
  if (tokenUtxos.length === 0) {
    console.log('\nNo token UTXOs found. Nothing to recover.');
    return;
  }
  
  // Calculate totals
  const lockedSats = tokenUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  const freeSats = bchOnlyUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  
  // Count token types
  const nftCount = tokenUtxos.filter(u => u.token?.nft).length;
  const ftCount = tokenUtxos.filter(u => u.token && !u.token.nft).length;
  
  console.log('\n--- Current State ---');
  console.log('Token UTXOs:', tokenUtxos.length);
  console.log('  NFTs:', nftCount);
  console.log('  FTs:', ftCount);
  console.log('Locked BCH:', lockedSats.toString(), 'sats');
  console.log('Free BCH:', freeSats.toString(), 'sats');
  
  // Calculate expected recovery
  const numBatches = Math.ceil(tokenUtxos.length / BATCH_SIZE);
  const estimatedFees = BigInt(numBatches) * (500n + BigInt(BATCH_SIZE) * 150n);
  const expectedRecovery = lockedSats - estimatedFees;
  
  console.log('\n--- Recovery Plan ---');
  console.log('Batches:', numBatches);
  console.log('Estimated fees:', estimatedFees.toString(), 'sats');
  console.log('Expected recovery:', expectedRecovery.toString(), 'sats');
  
  // Confirm
  const answer = await prompt('\nProceed with burning tokens and recovering BCH? (yes/no): ');
  if (answer.toLowerCase() !== 'yes') {
    console.log('Aborted.');
    return;
  }
  
  console.log('\n--- Executing Recovery ---');
  
  let totalRecovered = 0n;
  let totalBurned = 0;
  
  // Process in batches
  for (let i = 0; i < tokenUtxos.length; i += BATCH_SIZE) {
    const batch = tokenUtxos.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;
    
    console.log(`\nBatch ${batchNum}/${numBatches}: Processing ${batch.length} UTXOs...`);
    
    try {
      // Build transaction
      const tb = new TransactionBuilder({ provider });
      
      // Add all token UTXOs as inputs
      for (const utxo of batch) {
        tb.addInput(utxo, new SignatureTemplate(coordinator.privateKey));
      }
      
      // Calculate output amount (total minus estimated fee)
      const batchTotal = batch.reduce((sum, u) => sum + u.satoshis, 0n);
      const fee = 500n + BigInt(batch.length) * 150n;
      const outputAmount = batchTotal - fee;
      
      if (outputAmount < 546n) {
        console.log(`  Skipping batch - output too small (${outputAmount} sats)`);
        continue;
      }
      
      // Single BCH-only output (no tokens = tokens are burned)
      tb.addOutput({
        to: coordinator.address,
        amount: outputAmount
      });
      
      // Build and broadcast
      const tx = await tb.build();
      const txid = await tx.broadcast();
      
      totalRecovered += outputAmount;
      totalBurned += batch.length;
      
      console.log(`  Success! TXID: ${txid}`);
      console.log(`  Recovered: ${outputAmount} sats, Burned: ${batch.length} token UTXOs`);
      
      // Wait before next batch
      if (i + BATCH_SIZE < tokenUtxos.length) {
        console.log(`  Waiting ${DELAY_BETWEEN_BATCHES_MS}ms before next batch...`);
        await new Promise(resolve => setTimeout(resolve, DELAY_BETWEEN_BATCHES_MS));
      }
      
    } catch (error) {
      console.error(`  Error in batch ${batchNum}:`, error);
      console.log('  Continuing with next batch...');
    }
  }
  
  console.log('\n=== Recovery Complete ===');
  console.log('Total recovered:', totalRecovered.toString(), 'sats');
  console.log('Token UTXOs burned:', totalBurned);
  
  // Show final state
  console.log('\nFetching final balance...');
  const finalUtxos = await provider.getUtxos(coordinator.tokenAddress);
  const finalBchOnly = finalUtxos.filter(u => !u.token);
  const finalTokens = finalUtxos.filter(u => u.token);
  const finalBalance = finalBchOnly.reduce((sum, u) => sum + u.satoshis, 0n);
  
  console.log('Final BCH-only UTXOs:', finalBchOnly.length);
  console.log('Final spendable balance:', finalBalance.toString(), 'sats');
  console.log('Remaining token UTXOs:', finalTokens.length);
}

main().catch(console.error);

