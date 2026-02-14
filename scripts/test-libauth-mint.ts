/**
 * Test minting using libauth directly (bypassing CashScript's TransactionBuilder)
 * 
 * This script uses libauth's low-level transaction building to test if the issue
 * is with CashScript or with the underlying transaction format.
 */

import { ElectrumNetworkProvider, SignatureTemplate } from 'cashscript';
import { 
  hexToBin, 
  binToHex,
  encodeTransaction,
  decodeTransactionUnsafe,
  secp256k1,
  hash256,
  sha256,
  generateSigningSerializationBch,
  SigningSerializationFlag,
  cashAddressToLockingBytecode,
  lockingBytecodeToCashAddress,
} from '@bitauth/libauth';
import { alice } from './common.js';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  console.log('='.repeat(60));
  console.log('LIBAUTH DIRECT MINTING TEST');
  console.log('='.repeat(60));
  console.log();
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('Alice address:', alice.address);
  console.log('Alice token address:', alice.tokenAddress);
  console.log();
  
  // Find an existing minting NFT from previous tests
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  console.log(`Found ${tokenUtxos.length} token UTXOs`);
  
  const mintingNft = tokenUtxos.find(u => u.token?.nft?.capability === 'minting');
  if (!mintingNft) {
    console.error('❌ No minting NFT found. Run test-fresh-mint-e2e.ts first.');
    process.exit(1);
  }
  
  console.log('\n✅ Found minting NFT:');
  console.log('  txid:', mintingNft.txid);
  console.log('  vout:', mintingNft.vout);
  console.log('  satoshis:', mintingNft.satoshis);
  console.log('  token.category:', mintingNft.token!.category);
  console.log('  token.amount:', mintingNft.token!.amount);
  console.log('  token.nft.capability:', mintingNft.token!.nft!.capability);
  console.log('  token.nft.commitment:', mintingNft.token!.nft!.commitment);
  
  // Get BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);
  if (!feeUtxo) {
    console.error('❌ No BCH UTXO for fees');
    process.exit(1);
  }
  
  console.log('\nFee UTXO:');
  console.log('  txid:', feeUtxo.txid);
  console.log('  vout:', feeUtxo.vout);
  console.log('  satoshis:', feeUtxo.satoshis);
  
  // Decode Alice's address to get the locking bytecode
  const lockingBytecodeResult = cashAddressToLockingBytecode(alice.tokenAddress);
  if (typeof lockingBytecodeResult === 'string') {
    console.error('❌ Invalid address:', lockingBytecodeResult);
    process.exit(1);
  }
  const tokenLockingBytecode = lockingBytecodeResult.bytecode;
  
  const regularLockingBytecodeResult = cashAddressToLockingBytecode(alice.address);
  if (typeof regularLockingBytecodeResult === 'string') {
    console.error('❌ Invalid address:', regularLockingBytecodeResult);
    process.exit(1);
  }
  const regularLockingBytecode = regularLockingBytecodeResult.bytecode;
  
  console.log('\nBuilding transaction with libauth directly...');
  
  // Build the transaction manually using libauth
  const category = hexToBin(mintingNft.token!.category);
  
  // Source outputs (the UTXOs we're spending)
  const sourceOutputs = [
    // Input 0: Minting NFT
    {
      lockingBytecode: tokenLockingBytecode,
      valueSatoshis: mintingNft.satoshis,
      token: {
        category: category,
        amount: mintingNft.token!.amount,
        nft: {
          capability: 'minting' as const,
          commitment: hexToBin(mintingNft.token!.nft!.commitment || ''),
        },
      },
    },
    // Input 1: BCH for fees
    {
      lockingBytecode: regularLockingBytecode,
      valueSatoshis: feeUtxo.satoshis,
    },
  ];
  
  console.log('\nSource outputs (inputs\' previous outputs):');
  for (let i = 0; i < sourceOutputs.length; i++) {
    console.log(`  Source ${i}:`);
    console.log('    valueSatoshis:', sourceOutputs[i].valueSatoshis);
    if ('token' in sourceOutputs[i] && sourceOutputs[i].token) {
      console.log('    token.category:', binToHex(sourceOutputs[i].token!.category));
      console.log('    token.amount:', sourceOutputs[i].token!.amount);
      if (sourceOutputs[i].token!.nft) {
        console.log('    token.nft.capability:', sourceOutputs[i].token!.nft!.capability);
      }
    }
  }
  
  // Build the transaction structure
  const transaction = {
    version: 2,
    locktime: 0,
    inputs: [
      {
        outpointTransactionHash: hexToBin(mintingNft.txid),
        outpointIndex: mintingNft.vout,
        sequenceNumber: 0xfffffffe,
        unlockingBytecode: new Uint8Array(), // Will be filled after signing
      },
      {
        outpointTransactionHash: hexToBin(feeUtxo.txid),
        outpointIndex: feeUtxo.vout,
        sequenceNumber: 0xfffffffe,
        unlockingBytecode: new Uint8Array(), // Will be filled after signing
      },
    ],
    outputs: [
      // Output 0: Keep minting NFT
      {
        lockingBytecode: tokenLockingBytecode,
        valueSatoshis: 1000n,
        token: {
          category: category,
          amount: 0n,
          nft: {
            capability: 'minting' as const,
            commitment: Uint8Array.of(),
          },
        },
      },
      // Output 1: New fungible tokens
      {
        lockingBytecode: tokenLockingBytecode,
        valueSatoshis: 1000n,
        token: {
          category: category,
          amount: 500n, // Mint 500 new tokens
        },
      },
      // Output 2: BCH change
      {
        lockingBytecode: regularLockingBytecode,
        valueSatoshis: feeUtxo.satoshis - 1000n - 500n,
      },
    ],
  };
  
  console.log('\nTransaction outputs:');
  for (let i = 0; i < transaction.outputs.length; i++) {
    const out = transaction.outputs[i];
    console.log(`  Output ${i}:`);
    console.log('    valueSatoshis:', out.valueSatoshis);
    if ('token' in out && out.token) {
      console.log('    token.category:', binToHex(out.token!.category));
      console.log('    token.amount:', out.token!.amount);
      if ('nft' in out.token! && out.token!.nft) {
        console.log('    token.nft.capability:', out.token!.nft!.capability);
      }
    }
  }
  
  // Sign inputs
  console.log('\nSigning inputs...');
  
  const hashType = SigningSerializationFlag.allOutputs | SigningSerializationFlag.utxos | SigningSerializationFlag.forkId;
  
  for (let inputIndex = 0; inputIndex < transaction.inputs.length; inputIndex++) {
    const coveredBytecode = sourceOutputs[inputIndex].lockingBytecode;
    
    const signingContext = {
      inputIndex,
      sourceOutputs: sourceOutputs as any,
      transaction: transaction as any,
    };
    
    const preimage = generateSigningSerializationBch(signingContext, {
      coveredBytecode,
      signingSerializationType: Uint8Array.of(hashType),
    });
    
    const sighash = hash256(preimage);
    const signature = secp256k1.signMessageHashSchnorr(alice.privateKey, sighash);
    
    if (typeof signature === 'string') {
      console.error(`❌ Signing failed for input ${inputIndex}:`, signature);
      process.exit(1);
    }
    
    // Create unlocking bytecode: signature + pubkey
    const pubkey = secp256k1.derivePublicKeyCompressed(alice.privateKey);
    if (typeof pubkey === 'string') {
      console.error('❌ Failed to derive public key:', pubkey);
      process.exit(1);
    }
    
    const sigWithHashType = Uint8Array.from([...signature, hashType]);
    
    // P2PKH unlocking: <sig> <pubkey>
    const unlockingBytecode = new Uint8Array([
      sigWithHashType.length, ...sigWithHashType,
      pubkey.length, ...pubkey,
    ]);
    
    transaction.inputs[inputIndex].unlockingBytecode = unlockingBytecode;
    console.log(`  Input ${inputIndex} signed (${unlockingBytecode.length} bytes)`);
  }
  
  // Encode the transaction
  console.log('\nEncoding transaction...');
  const encodedTx = encodeTransaction(transaction as any);
  const txHex = binToHex(encodedTx);
  
  console.log('TX hex (first 100 chars):', txHex.slice(0, 100) + '...');
  console.log('TX hex (full):', txHex);
  
  // Decode to verify
  const decoded = decodeTransactionUnsafe(encodedTx);
  console.log('\nDecoded TX:');
  console.log('  Inputs:', decoded.inputs.length);
  console.log('  Outputs:', decoded.outputs.length);
  for (let i = 0; i < decoded.outputs.length; i++) {
    const out = decoded.outputs[i];
    console.log(`  Output ${i}:`);
    console.log('    valueSatoshis:', out.valueSatoshis);
    if (out.token) {
      console.log('    token.category:', binToHex(out.token.category));
      console.log('    token.amount:', out.token.amount);
      if (out.token.nft) {
        console.log('    token.nft.capability:', out.token.nft.capability);
      }
    }
  }
  
  // Broadcast
  console.log('\n' + '='.repeat(60));
  console.log('BROADCASTING LIBAUTH-BUILT TRANSACTION...');
  console.log('='.repeat(60));
  
  try {
    const txid = await provider.sendRawTransaction(txHex);
    console.log('\n🎉 SUCCESS!');
    console.log('TXID:', txid);
    console.log('Explorer:', `https://chipnet.chaingraph.cash/tx/${txid}`);
  } catch (error: any) {
    console.log('\n❌ FAILED');
    console.log('Error:', error.message || error);
  }
  
  process.exit(0);
}

main().catch(console.error);

