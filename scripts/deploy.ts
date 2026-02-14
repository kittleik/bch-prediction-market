/**
 * Deployment utilities for CashScript contracts on chipnet
 */

import {
  Contract,
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  type Utxo,
  type NetworkProvider,
  type Artifact,
} from 'cashscript';
import { binToHex } from '@bitauth/libauth';
import { alice, bob, oracle, NETWORK, logWallet, type Wallet } from './common.js';

// Create network provider for chipnet
export const provider = new ElectrumNetworkProvider(NETWORK);

/**
 * Get balance for an address
 */
export async function getBalance(address: string): Promise<bigint> {
  const utxos = await provider.getUtxos(address);
  return utxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
}

/**
 * Get UTXOs for an address
 */
export async function getUtxos(address: string): Promise<Utxo[]> {
  return provider.getUtxos(address);
}

/**
 * Get current block height
 */
export async function getBlockHeight(): Promise<number> {
  return provider.getBlockHeight();
}

/**
 * Send BCH from a wallet to an address
 */
export async function sendBch(
  fromWallet: Wallet,
  toAddress: string,
  amount: bigint,
  minerFee: bigint = 500n
): Promise<string> {
  const utxos = await provider.getUtxos(fromWallet.address);
  
  if (utxos.length === 0) {
    throw new Error(`No UTXOs found for ${fromWallet.address}`);
  }
  
  // Calculate total available
  const totalAvailable = utxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
  
  if (totalAvailable < amount + minerFee) {
    throw new Error(
      `Insufficient balance: have ${totalAvailable} sats, need ${amount + minerFee} sats`
    );
  }
  
  // Create signature template
  const sigTemplate = new SignatureTemplate(fromWallet.privateKey);
  
  // Build transaction
  const txBuilder = new TransactionBuilder({ provider });
  
  // Add all UTXOs as inputs
  for (const utxo of utxos) {
    txBuilder.addInput(utxo, sigTemplate.unlockP2PKH());
  }
  
  // Add output to recipient
  txBuilder.addOutput({ to: toAddress, amount });
  
  // Add change output if needed
  const change = totalAvailable - amount - minerFee;
  if (change > 546n) {  // Dust limit
    txBuilder.addOutput({ to: fromWallet.address, amount: change });
  }
  
  // Send transaction
  const txDetails = await txBuilder.send();
  console.log(`Transaction sent: ${txDetails.txid}`);
  
  return txDetails.txid;
}

/**
 * Fund a contract address from a wallet
 */
export async function fundContract(
  fromWallet: Wallet,
  contractAddress: string,
  amount: bigint
): Promise<string> {
  console.log(`Funding contract ${contractAddress} with ${amount} sats...`);
  return sendBch(fromWallet, contractAddress, amount);
}

/**
 * Display wallet balances
 */
export async function displayBalances(): Promise<void> {
  console.log('\n=== Wallet Balances ===');
  
  const aliceBalance = await getBalance(alice.address);
  const bobBalance = await getBalance(bob.address);
  const oracleBalance = await getBalance(oracle.address);
  
  console.log(`Alice: ${aliceBalance} sats (${alice.address})`);
  console.log(`Bob: ${bobBalance} sats (${bob.address})`);
  console.log(`Oracle: ${oracleBalance} sats (${oracle.address})`);
}

/**
 * Wait for transaction confirmation
 */
export async function waitForConfirmation(
  address: string,
  expectedBalance: bigint,
  maxAttempts: number = 30,
  delayMs: number = 2000
): Promise<void> {
  console.log(`Waiting for balance >= ${expectedBalance} at ${address}...`);
  
  for (let i = 0; i < maxAttempts; i++) {
    const balance = await getBalance(address);
    if (balance >= expectedBalance) {
      console.log(`Balance confirmed: ${balance} sats`);
      return;
    }
    console.log(`Attempt ${i + 1}/${maxAttempts}: ${balance} sats`);
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  
  throw new Error(`Timeout waiting for balance at ${address}`);
}

/**
 * Deploy a contract and return the contract instance
 */
export async function deployContract<T extends unknown[]>(
  artifact: Artifact,
  constructorArgs: T,
  initialFunding?: bigint,
  funder?: Wallet
): Promise<Contract> {
  const contract = new Contract(artifact, constructorArgs, { provider });
  
  console.log(`\n=== Contract Deployed ===`);
  console.log(`Address: ${contract.address}`);
  console.log(`Token Address: ${contract.tokenAddress}`);
  console.log(`Bytecode size: ${contract.bytesize} bytes`);
  console.log(`Opcount: ${contract.opcount}`);
  
  if (initialFunding && funder) {
    await fundContract(funder, contract.address, initialFunding);
  }
  
  return contract;
}

// Main function - display wallet info and balances
async function main() {
  console.log('=== BCH Prediction Market - Deployment Utilities ===');
  console.log(`Network: ${NETWORK}`);
  
  logWallet('Alice', alice);
  logWallet('Bob', bob);
  logWallet('Oracle', oracle);
  
  try {
    await displayBalances();
    
    const blockHeight = await getBlockHeight();
    console.log(`\nCurrent block height: ${blockHeight}`);
  } catch (error) {
    console.log('\nNote: Could not connect to Electrum server. Make sure you have internet connection.');
    console.error(error);
  }
  
  console.log('\n=== Faucets ===');
  console.log('Get chipnet BCH from:');
  console.log('- https://tbch.googol.cash/');
  console.log('- https://faucet.fullstack.cash/');
  console.log('\n=== Block Explorer ===');
  console.log('https://chipnet.chaingraph.cash/');
}

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(console.error);
}

export { alice, bob, oracle, NETWORK };

