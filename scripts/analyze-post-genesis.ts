/**
 * Analyze the post-genesis transaction inputs in detail
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // The post-genesis TX hex from the fresh e2e test (which failed)
  const postGenesisTxHex = '02000000021e40be0b4e49f90e501ee3faf0ddadd0351e7843b5a8f38f8162c0127f3dfbeb0000000064411bef6481753b8d70ea46f4f8573439f44171587da800fb5403f0a2ea804c6e242eeaf18529e312812c14005be9ec8d18c5ff865f3d547c6ee01498c354ab1d1961210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffffc35cbfa395b650ab647245dea2ee066a4e49b2f7c8fe82183a370b8200aa5cbc0600000064419f425304e0b75b64233908640fd3e642fa79f60a9a06665c7531b6dbd9d5736b0a3a431a5073e2f0a0b8c05806972d178d7001ff608087f286b18b7ce42531b461210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffff03e8030000000000003bef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea2276a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ace8030000000000003eef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea10fdf40176a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac1ca20000000000001976a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac00000000';
  
  console.log('='.repeat(60));
  console.log('ANALYZING POST-GENESIS TRANSACTION');
  console.log('='.repeat(60));
  
  const tx = decodeTransactionUnsafe(hexToBin(postGenesisTxHex));
  
  console.log('\n--- INPUTS ---');
  for (let i = 0; i < tx.inputs.length; i++) {
    const input = tx.inputs[i];
    // The outpointTransactionHash is stored in internal byte order
    // We need to reverse it to get the display format (big-endian)
    const reversedHash = [...input.outpointTransactionHash].reverse();
    const displayTxid = binToHex(Uint8Array.from(reversedHash));
    
    console.log(`\nInput ${i}:`);
    console.log('  outpointTransactionHash (internal):', binToHex(input.outpointTransactionHash));
    console.log('  outpointTransactionHash (display):', displayTxid);
    console.log('  outpointIndex:', input.outpointIndex);
    console.log('  sequenceNumber:', input.sequenceNumber.toString(16));
  }
  
  console.log('\n--- FETCHING INPUT SOURCE OUTPUTS ---');
  
  // Input 0 should be the minting NFT
  const input0TxidInternal = tx.inputs[0].outpointTransactionHash;
  // libauth already decodes to display format - no need to reverse
  const input0TxidDisplay = binToHex(input0TxidInternal);
  const input0Vout = tx.inputs[0].outpointIndex;
  
  console.log(`\nInput 0 references: ${input0TxidDisplay}:${input0Vout}`);
  
  try {
    const input0TxHex = await provider.getRawTransaction(input0TxidDisplay);
    const input0Tx = decodeTransactionUnsafe(hexToBin(input0TxHex));
    const input0Output = input0Tx.outputs[input0Vout];
    
    console.log('  Source output:');
    console.log('    valueSatoshis:', input0Output.valueSatoshis);
    console.log('    lockingBytecode:', binToHex(input0Output.lockingBytecode));
    if (input0Output.token) {
      console.log('    token.category:', binToHex(input0Output.token.category));
      console.log('    token.amount:', input0Output.token.amount);
      if (input0Output.token.nft) {
        console.log('    token.nft.capability:', input0Output.token.nft.capability);
        console.log('    token.nft.commitment:', binToHex(input0Output.token.nft.commitment));
      }
    } else {
      console.log('    NO TOKEN!');
    }
  } catch (e: any) {
    console.log('  Error fetching source TX:', e.message);
  }
  
  // Input 1 should be BCH for fees
  const input1TxidInternal = tx.inputs[1].outpointTransactionHash;
  // libauth already decodes to display format - no need to reverse
  const input1TxidDisplay = binToHex(input1TxidInternal);
  const input1Vout = tx.inputs[1].outpointIndex;
  
  console.log(`\nInput 1 references: ${input1TxidDisplay}:${input1Vout}`);
  
  try {
    const input1TxHex = await provider.getRawTransaction(input1TxidDisplay);
    const input1Tx = decodeTransactionUnsafe(hexToBin(input1TxHex));
    const input1Output = input1Tx.outputs[input1Vout];
    
    console.log('  Source output:');
    console.log('    valueSatoshis:', input1Output.valueSatoshis);
    console.log('    lockingBytecode:', binToHex(input1Output.lockingBytecode));
    if (input1Output.token) {
      console.log('    HAS TOKEN - unexpected for fee input');
    } else {
      console.log('    No token (expected for fee input)');
    }
  } catch (e: any) {
    console.log('  Error fetching source TX:', e.message);
  }
  
  console.log('\n--- OUTPUTS ---');
  for (let i = 0; i < tx.outputs.length; i++) {
    const output = tx.outputs[i];
    console.log(`\nOutput ${i}:`);
    console.log('  valueSatoshis:', output.valueSatoshis);
    if (output.token) {
      console.log('  token.category:', binToHex(output.token.category));
      console.log('  token.amount:', output.token.amount);
      if (output.token.nft) {
        console.log('  token.nft.capability:', output.token.nft.capability);
      }
    } else {
      console.log('  (no token)');
    }
  }
  
  // Key validation check
  console.log('\n--- VALIDATION ANALYSIS ---');
  console.log('\nFor CashTokens minting to work, the node validates:');
  console.log('1. For each output with tokens, check if the category exists in inputs');
  console.log('2. If creating new tokens (output amount > input amount), need minting NFT');
  console.log('3. The minting NFT must be in an input of the SAME category');
  
  const outputCategory = tx.outputs[1].token ? binToHex(tx.outputs[1].token.category) : 'N/A';
  console.log('\nOutput 1 category:', outputCategory);
  console.log('Output 1 amount:', tx.outputs[1].token?.amount);
  
  console.log('\nExpected behavior:');
  console.log('- Input 0 should have minting NFT of same category');
  console.log('- This should allow creating 500 new tokens in Output 1');
  
  process.exit(0);
}

main().catch(console.error);

