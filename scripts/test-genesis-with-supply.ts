/**
 * Test: Create fungible tokens AT GENESIS TIME
 * 
 * Hypothesis: The "minting" capability only allows creating new NFTs,
 * NOT new fungible tokens. Fungible tokens must be created in the genesis tx.
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { alice, bob } from './common.js';

async function main() {
  console.log('=== Genesis with Fungible Supply Test ===\n');
  
  const provider = new ElectrumNetworkProvider('chipnet');
  const sigTemplate = new SignatureTemplate(alice.privateKey);
  
  // Step 1: Get a funding UTXO
  const utxos = await provider.getUtxos(alice.address);
  const fundingUtxo = utxos.find(u => u.satoshis >= 5000n && !u.token);
  
  if (!fundingUtxo) {
    console.log('❌ Need a BCH UTXO with at least 5000 sats');
    return;
  }
  
  console.log(`Funding UTXO: ${fundingUtxo.txid}:${fundingUtxo.vout} (${fundingUtxo.satoshis} sats)`);
  
  // Step 2: Create pre-genesis transaction
  console.log('\n--- Step 1: Pre-genesis TX ---');
  
  const preGenesisTx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: alice.address,
      amount: 3000n,  // vout:0 - will become our token category
    })
    .addOutput({
      to: alice.address,
      amount: fundingUtxo.satoshis - 3000n - 500n,  // change
    });
  
  const preGenesisResult = await preGenesisTx.send();
  const preGenesisTxid = typeof preGenesisResult === 'string' 
    ? preGenesisResult 
    : preGenesisResult.txid;
  
  console.log(`Pre-genesis TX: ${preGenesisTxid}`);
  console.log(`Token category: ${preGenesisTxid}`);
  
  // Wait for propagation
  console.log('Waiting 3 seconds...');
  await new Promise(r => setTimeout(r, 3000));
  
  // Step 3: Genesis TX - Create BOTH minting NFT AND fungible tokens
  console.log('\n--- Step 2: Genesis TX (minting NFT + fungible supply) ---');
  
  const genesisInput = {
    txid: preGenesisTxid,
    vout: 0,
    satoshis: 3000n,
  };
  
  const category = preGenesisTxid;
  const initialSupply = 1000000n; // Create 1 million fungible tokens at genesis
  
  console.log(`Creating ${initialSupply} fungible tokens at genesis...`);
  
  try {
    const genesisTx = new TransactionBuilder({ provider })
      .addInput(genesisInput, sigTemplate.unlockP2PKH())
      // Output 0: Minting NFT (keep for future NFT minting if needed)
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: 0n,  // NFT itself has no fungible amount
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Output 1: Fungible token supply to Alice
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: initialSupply,
          // No NFT - just fungible tokens
        },
      });
    
    const genesisResult = await genesisTx.send();
    const genesisTxid = typeof genesisResult === 'string'
      ? genesisResult
      : genesisResult.txid;
    
    console.log(`\n✅ Genesis TX: ${genesisTxid}`);
    console.log(`   Minting NFT at: ${genesisTxid}:0`);
    console.log(`   ${initialSupply} fungible tokens at: ${genesisTxid}:1`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${genesisTxid}`);
    
    // Wait for propagation
    console.log('\nWaiting 3 seconds...');
    await new Promise(r => setTimeout(r, 3000));
    
    // Step 4: Now try to TRANSFER some fungible tokens to Bob
    console.log('\n--- Step 3: Transfer fungible tokens ---');
    
    // Get the fungible token UTXO
    const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const fungibleUtxo = tokenUtxos.find(
      u => u.token?.category === category && 
           u.token?.amount && 
           u.token.amount > 0n &&
           !u.token.nft  // No NFT - just fungibles
    );
    
    if (!fungibleUtxo) {
      console.log('Looking for fungible UTXO in wallet...');
      for (const u of tokenUtxos) {
        console.log(`  - ${u.txid}:${u.vout}`);
        console.log(`    cat: ${u.token?.category}`);
        console.log(`    amt: ${u.token?.amount}`);
        console.log(`    nft: ${u.token?.nft ? 'yes' : 'no'}`);
      }
      return;
    }
    
    console.log(`Fungible UTXO: ${fungibleUtxo.txid}:${fungibleUtxo.vout}`);
    console.log(`  Amount: ${fungibleUtxo.token!.amount} tokens`);
    
    // Get fee UTXO
    const feeUtxos = await provider.getUtxos(alice.address);
    const feeUtxo = feeUtxos.find(u => u.satoshis >= 1000n && !u.token);
    if (!feeUtxo) {
      console.log('❌ Need BCH for fees');
      return;
    }
    
    const transferAmount = 1000n;
    
    const transferTx = new TransactionBuilder({ provider })
      .addInput(fungibleUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Send some to Bob
      .addOutput({
        to: bob.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: transferAmount,
        },
      })
      // Change tokens back to Alice
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: fungibleUtxo.token!.amount - transferAmount,
        },
      })
      // BCH change
      .addOutput({
        to: alice.address,
        amount: feeUtxo.satoshis - 1000n - 500n,
      });
    
    const transferResult = await transferTx.send();
    const transferTxid = typeof transferResult === 'string'
      ? transferResult
      : transferResult.txid;
    
    console.log(`\n✅ Transfer TX: ${transferTxid}`);
    console.log(`   Sent ${transferAmount} tokens to Bob`);
    console.log(`   Explorer: https://chipnet.chaingraph.cash/tx/${transferTxid}`);
    
  } catch (error: any) {
    console.log(`\n❌ FAILED: ${error.message}`);
    if (error.reason) {
      console.log(`Reason: ${error.reason}`);
    }
  }
}

main().catch(console.error);

