/**
 * Deploy and test OracleDemo contract on chipnet
 * 
 * Prerequisites:
 * 1. Fund Alice's wallet with chipnet BCH from https://tbch.googol.cash/
 * 2. Run this script: npx tsx scripts/deploy-oracle-demo.ts
 */

import {
  Contract,
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
} from 'cashscript';
import artifact from '../artifacts/OracleDemo.js';
import {
  alice,
  bob,
  oracle,
  createOracleMessage,
  signData,
  logWallet,
  NETWORK,
} from './common.js';

// Network provider
const provider = new ElectrumNetworkProvider(NETWORK);

// Contract parameters
const MIN_BLOCK = 0n;  // Accept any block height for testing
const TARGET_OUTCOME = 1n;  // YES outcome

async function main() {
  console.log('=== OracleDemo Deployment Script ===');
  console.log(`Network: ${NETWORK}`);
  console.log('');
  
  // Show wallet info
  logWallet('Alice (Owner)', alice);
  logWallet('Bob (Recipient)', bob);
  logWallet('Oracle', oracle);
  
  // Check Alice's balance
  console.log('\n=== Checking Balances ===');
  const aliceUtxos = await provider.getUtxos(alice.address);
  const aliceBalance = aliceUtxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
  console.log(`Alice balance: ${aliceBalance} sats`);
  
  if (aliceBalance < 10000n) {
    console.log('\n⚠️  Alice needs more BCH to deploy the contract!');
    console.log('   Please fund the following address with chipnet BCH:');
    console.log(`   ${alice.address}`);
    console.log('');
    console.log('   Faucets:');
    console.log('   - https://tbch.googol.cash/');
    console.log('   - https://faucet.fullstack.cash/');
    return;
  }
  
  // Deploy contract
  console.log('\n=== Deploying OracleDemo Contract ===');
  const contract = new Contract(
    artifact,
    [
      alice.publicKey,    // ownerPk
      oracle.publicKey,   // oraclePk
      MIN_BLOCK,          // minBlock
      TARGET_OUTCOME,     // targetOutcome
    ],
    { provider }
  );
  
  console.log(`Contract address: ${contract.address}`);
  console.log(`Contract bytecode size: ${contract.bytesize} bytes`);
  console.log(`Contract opcount: ${contract.opcount}`);
  
  // Check if contract already has funds
  const contractBalance = await contract.getBalance();
  console.log(`Contract balance: ${contractBalance} sats`);
  
  if (contractBalance < 5000n) {
    console.log('\n=== Funding Contract ===');
    
    // Send 10000 sats to the contract
    const fundingAmount = 10000n;
    const minerFee = 500n;
    
    const aliceSigTemplate = new SignatureTemplate(alice.privateKey);
    
    const txBuilder = new TransactionBuilder({ provider });
    
    // Add Alice's UTXOs as inputs
    for (const utxo of aliceUtxos) {
      txBuilder.addInput(utxo, aliceSigTemplate.unlockP2PKH());
    }
    
    // Output to contract
    txBuilder.addOutput({ to: contract.address, amount: fundingAmount });
    
    // Change back to Alice
    const change = aliceBalance - fundingAmount - minerFee;
    if (change > 546n) {
      txBuilder.addOutput({ to: alice.address, amount: change });
    }
    
    console.log(`Sending ${fundingAmount} sats to contract...`);
    const fundingTx = await txBuilder.send();
    console.log(`Funding transaction: ${fundingTx.txid}`);
    console.log(`Explorer: https://chipnet.chaingraph.cash/tx/${fundingTx.txid}`);
    
    // Wait a moment for the transaction to propagate
    console.log('Waiting for transaction to propagate...');
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  
  // Test spending from contract
  console.log('\n=== Testing Contract Spend ===');
  
  // Get contract UTXOs
  const contractUtxos = await contract.getUtxos();
  console.log(`Contract has ${contractUtxos.length} UTXOs`);
  
  if (contractUtxos.length === 0) {
    console.log('No UTXOs in contract yet. Please wait for funding transaction to confirm.');
    return;
  }
  
  // Get current block height for the oracle message
  const currentBlockHeight = await provider.getBlockHeight();
  console.log(`Current block height: ${currentBlockHeight}`);
  
  // Create oracle signature
  const oracleBlockHeight = currentBlockHeight;
  const oraclePrice = 50000;  // Price data (not used in this contract)
  const oracleOutcome = 1;    // YES outcome - matches target
  
  const oracleMessage = createOracleMessage(oracleBlockHeight, oraclePrice, oracleOutcome);
  const oracleSig = signData(oracle.privateKey, oracleMessage);
  
  console.log(`Oracle message: blockHeight=${oracleBlockHeight}, price=${oraclePrice}, outcome=${oracleOutcome}`);
  
  // Create owner signature template
  const ownerSigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Calculate amounts
  const totalInput = contractUtxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
  const minerFee = 1000n;
  const outputAmount = totalInput - minerFee;
  
  console.log(`Total input: ${totalInput} sats`);
  console.log(`Miner fee: ${minerFee} sats`);
  console.log(`Output to Bob: ${outputAmount} sats`);
  
  // Build spend transaction
  const txBuilder = new TransactionBuilder({ provider });
  
  for (const utxo of contractUtxos) {
    txBuilder.addInput(
      utxo,
      contract.unlock.spend(ownerSigTemplate, oracleSig, oracleMessage)
    );
  }
  
  txBuilder.addOutput({ to: bob.address, amount: outputAmount });
  txBuilder.setLocktime(currentBlockHeight);
  
  console.log('\nSending spend transaction...');
  
  try {
    const spendTx = await txBuilder.send();
    console.log(`✅ Spend transaction successful!`);
    console.log(`Transaction ID: ${spendTx.txid}`);
    console.log(`Explorer: https://chipnet.chaingraph.cash/tx/${spendTx.txid}`);
    
    // Verify Bob received the funds
    await new Promise(resolve => setTimeout(resolve, 2000));
    const bobBalance = await provider.getUtxos(bob.address);
    const bobTotal = bobBalance.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
    console.log(`\nBob's new balance: ${bobTotal} sats`);
  } catch (error) {
    console.error('❌ Spend transaction failed:', error);
    
    // Try debugging locally
    console.log('\nDebugging transaction locally...');
    try {
      const debugResult = txBuilder.debug();
      console.log('Debug result:', debugResult);
    } catch (debugError) {
      console.error('Debug error:', debugError);
    }
  }
  
  console.log('\n=== Deployment Complete ===');
}

// Run the script
main().catch(console.error);

