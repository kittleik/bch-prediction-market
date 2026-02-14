/**
 * Test: Create a fresh minting NFT and immediately mint from it.
 * 
 * This tests if the issue is with:
 * A) How we CREATE minting NFTs (genesis pattern)
 * B) How we USE minting NFTs (TransactionBuilder)
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { alice, bob, binToHex } from './common.js';

async function main() {
  console.log('=== Fresh Mint Test ===\n');
  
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
  
  // Step 2: Create pre-genesis transaction (to get a vout:0 UTXO)
  console.log('\n--- Step 1: Pre-genesis TX ---');
  
  const preGenesisTx = new TransactionBuilder({ provider })
    .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: alice.address,
      amount: 2000n,  // vout:0 - will become our token category
    })
    .addOutput({
      to: alice.address,
      amount: fundingUtxo.satoshis - 2000n - 500n,  // change
    });
  
  const preGenesisResult = await preGenesisTx.send();
  const preGenesisTxid = typeof preGenesisResult === 'string' 
    ? preGenesisResult 
    : preGenesisResult.txid;
  
  console.log(`Pre-genesis TX: ${preGenesisTxid}`);
  console.log(`Token category will be: ${preGenesisTxid}`);
  
  // Wait for propagation
  console.log('Waiting 3 seconds for propagation...');
  await new Promise(r => setTimeout(r, 3000));
  
  // Step 3: Create genesis transaction (create the minting NFT)
  console.log('\n--- Step 2: Genesis TX (create minting NFT) ---');
  
  const genesisInput = {
    txid: preGenesisTxid,
    vout: 0,
    satoshis: 2000n,
  };
  
  const category = preGenesisTxid; // Category = pre-genesis txid
  
  const genesisTx = new TransactionBuilder({ provider })
    .addInput(genesisInput, sigTemplate.unlockP2PKH())
    .addOutput({
      to: alice.tokenAddress,
      amount: 1000n,
      token: {
        category: category,
        amount: 0n,
        nft: {
          capability: 'minting',
          commitment: '',
        },
      },
    });
  
  const genesisResult = await genesisTx.send();
  const genesisTxid = typeof genesisResult === 'string'
    ? genesisResult
    : genesisResult.txid;
  
  console.log(`Genesis TX: ${genesisTxid}`);
  console.log(`Minting NFT created at: ${genesisTxid}:0`);
  
  // Wait for propagation
  console.log('Waiting 3 seconds for propagation...');
  await new Promise(r => setTimeout(r, 3000));
  
  // Step 4: Try to mint fungible tokens using the minting NFT
  console.log('\n--- Step 3: Mint fungible tokens ---');
  
  // Get a fee UTXO
  const feeUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = feeUtxos.find(u => u.satoshis >= 1000n && !u.token);
  if (!feeUtxo) {
    console.log('❌ Need BCH for fees');
    return;
  }
  
  // Build the minting UTXO manually
  const mintingUtxo = {
    txid: genesisTxid,
    vout: 0,
    satoshis: 1000n,
    token: {
      category: category,
      amount: 0n,
      nft: {
        capability: 'minting' as const,
        commitment: '',
      },
    },
  };
  
  console.log(`Minting UTXO: ${mintingUtxo.txid}:${mintingUtxo.vout}`);
  console.log(`Fee UTXO: ${feeUtxo.txid}:${feeUtxo.vout}`);
  console.log(`Category: ${category}`);
  
  const mintAmount = 100n;
  
  try {
    const mintTx = new TransactionBuilder({ provider })
      .addInput(mintingUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Keep the minting NFT
      .addOutput({
        to: alice.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'minting',
            commitment: '',
          },
        },
      })
      // Mint new fungible tokens
      .addOutput({
        to: bob.tokenAddress,
        amount: 1000n,
        token: {
          category: category,
          amount: mintAmount,
        },
      });
    
    console.log('\nSending mint transaction...');
    const mintResult = await mintTx.send();
    const mintTxid = typeof mintResult === 'string' ? mintResult : mintResult.txid;
    
    console.log(`\n✅ SUCCESS! Minted ${mintAmount} fungible tokens!`);
    console.log(`TX: ${mintTxid}`);
    console.log(`Explorer: https://chipnet.chaingraph.cash/tx/${mintTxid}`);
    
  } catch (error: any) {
    console.log(`\n❌ FAILED: ${error.message}`);
    if (error.reason) {
      console.log(`Reason: ${error.reason}`);
    }
    
    // Let's also check if maybe we need to fetch the UTXO from the network
    console.log('\n--- Trying with fetched UTXO instead ---');
    
    const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
    const fetchedMintingUtxo = tokenUtxos.find(
      u => u.txid === genesisTxid && u.vout === 0
    );
    
    if (fetchedMintingUtxo) {
      console.log(`Fetched UTXO token data:`);
      console.log(`  category: ${fetchedMintingUtxo.token?.category}`);
      console.log(`  amount: ${fetchedMintingUtxo.token?.amount}`);
      console.log(`  nft.capability: ${fetchedMintingUtxo.token?.nft?.capability}`);
      console.log(`  nft.commitment: ${fetchedMintingUtxo.token?.nft?.commitment}`);
      
      try {
        const mintTx2 = new TransactionBuilder({ provider })
          .addInput(fetchedMintingUtxo, sigTemplate.unlockP2PKH())
          .addInput(feeUtxo, sigTemplate.unlockP2PKH())
          .addOutput({
            to: alice.tokenAddress,
            amount: 1000n,
            token: {
              category: category,
              amount: 0n,
              nft: {
                capability: 'minting',
                commitment: '',
              },
            },
          })
          .addOutput({
            to: bob.tokenAddress,
            amount: 1000n,
            token: {
              category: category,
              amount: mintAmount,
            },
          });
        
        console.log('\nSending mint transaction with fetched UTXO...');
        const mintResult2 = await mintTx2.send();
        const mintTxid2 = typeof mintResult2 === 'string' ? mintResult2 : mintResult2.txid;
        
        console.log(`\n✅ SUCCESS with fetched UTXO!`);
        console.log(`TX: ${mintTxid2}`);
        
      } catch (error2: any) {
        console.log(`\n❌ Still failed: ${error2.message}`);
      }
    } else {
      console.log('Could not find the minting UTXO on network');
    }
  }
}

main().catch(console.error);

