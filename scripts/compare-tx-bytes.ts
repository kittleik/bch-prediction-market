/**
 * Compare byte-level encoding between working genesis TX and failing post-genesis TX
 */

import { ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, decodeTransactionUnsafe, binToHex } from '@bitauth/libauth';

function parseTokenPrefix(bytes: Uint8Array, offset: number): { consumed: number; token: any } {
  if (bytes[offset] !== 0xef) {
    return { consumed: 0, token: null };
  }
  
  let pos = offset + 1;
  
  // Category (32 bytes)
  const category = bytes.slice(pos, pos + 32);
  pos += 32;
  
  // Bitfield
  const bitfield = bytes[pos];
  pos += 1;
  
  const hasCommitmentLength = (bitfield & 0x40) !== 0;
  const hasAmount = (bitfield & 0x10) !== 0;
  const hasNft = (bitfield & 0x20) !== 0;
  
  // NFT capability (if HAS_NFT)
  let nftCapability = 'none';
  if (hasNft) {
    const capBits = (bitfield & 0x0f);
    if (capBits === 0) nftCapability = 'none (immutable)';
    else if (capBits === 1) nftCapability = 'mutable';
    else if (capBits === 2) nftCapability = 'minting';
    else nftCapability = `unknown (${capBits})`;
  }
  
  // Commitment (if HAS_COMMITMENT_LENGTH)
  let commitment = new Uint8Array();
  if (hasCommitmentLength) {
    const commitLength = bytes[pos];
    pos += 1;
    commitment = bytes.slice(pos, pos + commitLength);
    pos += commitLength;
  }
  
  // Amount (if HAS_AMOUNT)
  let amount = 0n;
  if (hasAmount) {
    // Read CompactSize
    const first = bytes[pos];
    if (first < 253) {
      amount = BigInt(first);
      pos += 1;
    } else if (first === 253) {
      amount = BigInt(bytes[pos + 1] | (bytes[pos + 2] << 8));
      pos += 3;
    } else if (first === 254) {
      amount = BigInt(bytes[pos + 1] | (bytes[pos + 2] << 8) | (bytes[pos + 3] << 16) | (bytes[pos + 4] << 24));
      pos += 5;
    }
  }
  
  return {
    consumed: pos - offset,
    token: {
      category: binToHex(category),
      bitfield: bitfield.toString(16).padStart(2, '0'),
      bitfieldBinary: bitfield.toString(2).padStart(8, '0'),
      hasNft,
      hasAmount,
      hasCommitmentLength,
      nftCapability,
      commitment: binToHex(commitment),
      amount,
    }
  };
}

function analyzeOutput(hexStr: string, outputIndex: number) {
  const bytes = hexToBin(hexStr);
  
  // Skip version (4), inputs, find outputs
  let pos = 4;
  
  // Input count
  const inputCount = bytes[pos];
  pos += 1;
  
  // Skip inputs
  for (let i = 0; i < inputCount; i++) {
    pos += 32; // prev txid
    pos += 4;  // prev vout
    const scriptLen = bytes[pos];
    pos += 1 + scriptLen; // script
    pos += 4; // sequence
  }
  
  // Output count
  const outputCount = bytes[pos];
  pos += 1;
  
  // Find our output
  for (let i = 0; i < outputCount; i++) {
    const startPos = pos;
    
    // Value (8 bytes)
    const valueLow = bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24);
    const valueHigh = bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24);
    const value = BigInt(valueLow) + (BigInt(valueHigh) << 32n);
    pos += 8;
    
    // Script length
    const scriptLen = bytes[pos];
    pos += 1;
    
    const scriptBytes = bytes.slice(pos, pos + scriptLen);
    pos += scriptLen;
    
    if (i === outputIndex) {
      console.log(`\n=== Output ${i} Analysis ===`);
      console.log(`Value: ${value} sats`);
      console.log(`Script length: ${scriptLen}`);
      console.log(`Script hex: ${binToHex(scriptBytes)}`);
      
      // Check for token prefix
      if (scriptBytes[0] === 0xef) {
        const { token } = parseTokenPrefix(scriptBytes, 0);
        if (token) {
          console.log('\nToken prefix found:');
          console.log(`  Category: ${token.category}`);
          console.log(`  Bitfield: 0x${token.bitfield} (binary: ${token.bitfieldBinary})`);
          console.log(`  HAS_NFT: ${token.hasNft}`);
          console.log(`  HAS_AMOUNT: ${token.hasAmount}`);
          console.log(`  HAS_COMMITMENT_LENGTH: ${token.hasCommitmentLength}`);
          console.log(`  NFT Capability: ${token.nftCapability}`);
          console.log(`  Commitment: ${token.commitment || '(empty)'}`);
          console.log(`  Amount: ${token.amount}`);
        }
      } else {
        console.log('\nNo token prefix (script starts with 0x' + scriptBytes[0].toString(16) + ')');
      }
      
      console.log(`\nRaw output bytes: ${binToHex(bytes.slice(startPos, pos))}`);
    }
  }
}

async function main() {
  const provider = new ElectrumNetworkProvider('chipnet');
  
  // Genesis TX (works)
  const genesisTxid = 'ebfb3d7f12c062818ff3a8b543781e35d0adddf0fae31e500ef9494e0bbe401e';
  
  console.log('='.repeat(60));
  console.log('ANALYZING GENESIS TX (WORKS)');
  console.log('='.repeat(60));
  console.log('TXID:', genesisTxid);
  
  const genesisTxHex = await provider.getRawTransaction(genesisTxid);
  
  console.log('\n--- Output 0 (Minting NFT) ---');
  analyzeOutput(genesisTxHex, 0);
  
  console.log('\n--- Output 1 (Fungible Tokens) ---');
  analyzeOutput(genesisTxHex, 1);
  
  // Show what the post-genesis TX looks like by simulating it
  console.log('\n\n' + '='.repeat(60));
  console.log('POST-GENESIS TX OUTPUT STRUCTURE (WHAT WE BUILD)');
  console.log('='.repeat(60));
  
  // From the test output, we know the post-genesis TX hex
  const postGenesisTxHex = '02000000021e40be0b4e49f90e501ee3faf0ddadd0351e7843b5a8f38f8162c0127f3dfbeb0000000064411bef6481753b8d70ea46f4f8573439f44171587da800fb5403f0a2ea804c6e242eeaf18529e312812c14005be9ec8d18c5ff865f3d547c6ee01498c354ab1d1961210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffffc35cbfa395b650ab647245dea2ee066a4e49b2f7c8fe82183a370b8200aa5cbc0600000064419f425304e0b75b64233908640fd3e642fa79f60a9a06665c7531b6dbd9d5736b0a3a431a5073e2f0a0b8c05806972d178d7001ff608087f286b18b7ce42531b461210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffff03e8030000000000003bef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea2276a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ace8030000000000003eef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea10fdf40176a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac1ca20000000000001976a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac00000000';
  
  console.log('\n--- Output 0 (Minting NFT - kept) ---');
  analyzeOutput(postGenesisTxHex, 0);
  
  console.log('\n--- Output 1 (New Fungible Tokens) ---');
  analyzeOutput(postGenesisTxHex, 1);
  
  // The key comparison: are the token prefix bytes the same?
  console.log('\n\n' + '='.repeat(60));
  console.log('KEY COMPARISON');
  console.log('='.repeat(60));
  
  console.log('\nGenesis Output 0 (minting NFT) script:');
  const decoded = decodeTransactionUnsafe(hexToBin(genesisTxHex));
  const genesisOut0Script = decoded.outputs[0].lockingBytecode;
  console.log('  ' + binToHex(genesisOut0Script));
  
  const postDecoded = decodeTransactionUnsafe(hexToBin(postGenesisTxHex));
  const postOut0Script = postDecoded.outputs[0].lockingBytecode;
  console.log('\nPost-genesis Output 0 (minting NFT) script:');
  console.log('  ' + binToHex(postOut0Script));
  
  console.log('\nAre they identical:', binToHex(genesisOut0Script) === binToHex(postOut0Script) ? 'YES' : 'NO');
  
  // Check if categories match
  const genesisCategory = decoded.outputs[0].token?.category;
  const postCategory = postDecoded.outputs[0].token?.category;
  if (genesisCategory && postCategory) {
    console.log('\nGenesis output 0 category:', binToHex(genesisCategory));
    console.log('Post-genesis output 0 category:', binToHex(postCategory));
    console.log('Categories match:', binToHex(genesisCategory) === binToHex(postCategory) ? 'YES' : 'NO');
  }
  
  process.exit(0);
}

main().catch(console.error);

