/**
 * Diagnostic Script: WC-style BuyOrder Cancel vs CashScript Baseline
 *
 * Compares two approaches to cancelling a BuyOrder covenant:
 * A) CashScript TransactionBuilder (known working)
 * B) Manual sourceOutputs + libauth signing (mimicking Cashonize's WC flow)
 *
 * This isolates whether the sighash failure is in our sourceOutput construction
 * or in the WC transport layer (stringify/parseExtendedJson round-trip).
 *
 * Run: npx tsx scripts/debug-wc-cancel.ts
 * Prerequisites: Alice funded with MUSD + BCH on chipnet (npm run mint:tmusd)
 */

import {
  ElectrumNetworkProvider,
  Contract,
  TransactionBuilder,
  SignatureTemplate,
} from 'cashscript';
import {
  binToHex,
  hexToBin,
  hash160,
  hash256,
  secp256k1,
  SigningSerializationFlag,
  generateSigningSerializationBch,
  generateTransaction,
  encodeTransaction,
  walletTemplateToCompilerBch,
  importWalletTemplate,
  walletTemplateP2pkhNonHd,
  cashAddressToLockingBytecode,
  type CompilationContextBch,
  type TransactionTemplate,
} from '@bitauth/libauth';
import { alice } from './common.js';
import BuyOrderArtifact from '../artifacts/BuyOrder.json' with { type: 'json' };
import { MUSD_CATEGORY_TXID, getMusdCategoryBytes, formatMusd } from '../src/config/musd.js';
import { TRADING_FEES } from '../src/config/fees.js';
import { getFeeWalletPkhBytes } from '../src/config/feeWallet.js';

// =============================================================================
// Constants
// =============================================================================

const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;
const TEST_SHARES = 2n;
const TEST_PRICE = 50000000n; // $0.50
const TX_FEE = 3000n;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function reverseHex(hex: string): string {
  const bytes = hexToBin(hex);
  const reversed = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    reversed[i] = bytes[bytes.length - 1 - i];
  }
  return binToHex(reversed);
}

function categoryTxidToBytes(categoryTxid: string): Uint8Array {
  return hexToBin(reverseHex(categoryTxid));
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  console.log('='.repeat(70));
  console.log('Diagnostic: WC-style BuyOrder Cancel vs CashScript Baseline');
  console.log('='.repeat(70));

  const provider = new ElectrumNetworkProvider('chipnet');

  // =========================================================================
  // PHASE A: Create BuyOrder covenant and lock MUSD
  // =========================================================================
  console.log('\n--- PHASE A: Setup ---');

  const makerPkh = hash160(alice.publicKey);
  const musdCategoryBytes = getMusdCategoryBytes();
  const feeRecipientPkh = getFeeWalletPkhBytes();

  // Token category: use a fake category for the outcome token (not relevant for cancel)
  // We just need a valid 32-byte category for the contract constructor
  const fakeTokenCategoryTxid = '0000000000000000000000000000000000000000000000000000000000000001';
  const fakeTokenCategoryBytes = categoryTxidToBytes(fakeTokenCategoryTxid);

  console.log('[A] Creating BuyOrder covenant...');
  console.log(`  makerPkh: ${binToHex(makerPkh)}`);
  console.log(`  musdCategory (LE): ${binToHex(musdCategoryBytes)}`);
  console.log(`  coordinatorPkh (=makerPkh for test): ${binToHex(makerPkh)}`);
  console.log(`  feeRecipientPkh: ${binToHex(feeRecipientPkh)}`);
  console.log(`  makerFeeBps: ${TRADING_FEES.makerFeeBps}, takerFeeBps: ${TRADING_FEES.takerFeeBps}`);

  const buyOrderContract = new Contract(
    BuyOrderArtifact,
    [
      makerPkh,                              // makerPkh
      fakeTokenCategoryBytes,                // tokenCategory
      TEST_PRICE,                            // pricePerToken
      makerPkh,                              // makerTokenPkh (same as maker for test)
      musdCategoryBytes,                     // musdCategory
      makerPkh,                              // coordinatorPkh (use maker as coordinator for test)
      feeRecipientPkh,                       // feeRecipientPkh
      BigInt(TRADING_FEES.makerFeeBps),      // makerFeeBps
      BigInt(TRADING_FEES.takerFeeBps),      // takerFeeBps
    ],
    { provider },
  );

  console.log(`  Contract address: ${buyOrderContract.address}`);
  console.log(`  Token address: ${buyOrderContract.tokenAddress}`);
  console.log(`  RedeemScript length: ${buyOrderContract.redeemScript.length} ops`);

  // Find MUSD to lock
  const tokenUtxos = await provider.getUtxos(alice.tokenAddress);
  const musdAmount = (TEST_SHARES * TOKEN_SCALE * TEST_PRICE) / PRICE_SCALE;
  console.log(`  MUSD to lock: ${formatMusd(musdAmount)} MUSD (${musdAmount} raw)`);

  const musdUtxo = tokenUtxos.find(u =>
    u.token?.category === MUSD_CATEGORY_TXID && u.token.amount >= musdAmount
  );
  if (!musdUtxo) {
    console.error('  No MUSD UTXO with sufficient balance. Run: npm run mint:tmusd');
    process.exit(1);
  }

  // Find BCH for fees
  const bchUtxos = await provider.getUtxos(alice.address);
  const bchUtxo = bchUtxos.find(u => u.satoshis >= 20000n && !u.token);
  if (!bchUtxo) {
    console.error('  No BCH UTXO for fees');
    process.exit(1);
  }

  const sigTemplate = new SignatureTemplate(alice.privateKey);

  // Lock MUSD into covenant
  console.log('[A] Locking MUSD into BuyOrder covenant...');
  const lockTx = new TransactionBuilder({ provider })
    .addInput(musdUtxo, sigTemplate.unlockP2PKH())
    .addInput(bchUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: buyOrderContract.tokenAddress,
      amount: 1000n,
      token: { category: MUSD_CATEGORY_TXID, amount: musdAmount },
    });

  const excessMusd = musdUtxo.token!.amount - musdAmount;
  if (excessMusd > 0n) {
    lockTx.addOutput({
      to: alice.tokenAddress,
      amount: 800n,
      token: { category: MUSD_CATEGORY_TXID, amount: excessMusd },
    });
  }

  const bchChange = musdUtxo.satoshis + bchUtxo.satoshis - 1000n - (excessMusd > 0n ? 800n : 0n) - 500n;
  if (bchChange > 546n) {
    lockTx.addOutput({ to: alice.address, amount: bchChange });
  }

  const lockResult = await lockTx.send();
  const lockTxid = typeof lockResult === 'string' ? lockResult : lockResult.txid;
  console.log(`  Lock TX: ${lockTxid}`);

  console.log('  Waiting 3s for propagation...');
  await sleep(3000);

  // Verify covenant UTXO
  const covenantUtxos = await provider.getUtxos(buyOrderContract.tokenAddress);
  const covenantUtxo = covenantUtxos.find(u => u.txid === lockTxid && u.vout === 0);
  if (!covenantUtxo) {
    console.error('  Covenant UTXO not found!');
    process.exit(1);
  }
  console.log(`  Covenant UTXO found: ${covenantUtxo.satoshis} sats, ${formatMusd(covenantUtxo.token!.amount)} MUSD`);

  // Find fresh BCH for cancel fee
  const cancelBchUtxos = await provider.getUtxos(alice.address);
  const cancelBchUtxo = cancelBchUtxos.find(u => u.satoshis >= 10000n && !u.token);
  if (!cancelBchUtxo) {
    console.error('  No BCH UTXO for cancel fee');
    process.exit(1);
  }

  // =========================================================================
  // PHASE B: CashScript cancel (baseline) — build() not send()
  // =========================================================================
  console.log('\n--- PHASE B: CashScript Baseline Cancel ---');

  const outputSats = covenantUtxo.satoshis + cancelBchUtxo.satoshis - TX_FEE;

  const csTx = new TransactionBuilder({ provider })
    .addInput(covenantUtxo, buyOrderContract.unlock.cancel(alice.publicKey, sigTemplate))
    .addInput(cancelBchUtxo, sigTemplate.unlockP2PKH())
    .addOutput({
      to: alice.tokenAddress,
      amount: outputSats,
      token: { category: MUSD_CATEGORY_TXID, amount: covenantUtxo.token!.amount },
    });

  const csRawTx = csTx.build();
  console.log(`  CashScript raw TX length: ${csRawTx.length / 2} bytes`);
  console.log(`  CashScript raw TX: ${csRawTx.slice(0, 80)}...`);

  // =========================================================================
  // PHASE C: WC-style cancel (mimicking Cashonize)
  // =========================================================================
  console.log('\n--- PHASE C: WC-style Cancel (Mimicking Cashonize) ---');

  // C1: Build sourceOutputs exactly like frontendActiveOrderService.ts does

  // Get covenant P2SH32 lockingBytecode
  const covenantAddressResult = cashAddressToLockingBytecode(buyOrderContract.tokenAddress);
  if (typeof covenantAddressResult === 'string') throw new Error(covenantAddressResult);
  const covenantLockingBytecode = covenantAddressResult.bytecode;

  // Get fee input P2PKH lockingBytecode
  const feeAddressResult = cashAddressToLockingBytecode(alice.address);
  if (typeof feeAddressResult === 'string') throw new Error(feeAddressResult);
  const feeLockingBytecode = feeAddressResult.bytecode;

  // Get return output lockingBytecode (P2PKH with tokens)
  const returnAddressResult = cashAddressToLockingBytecode(alice.tokenAddress);
  if (typeof returnAddressResult === 'string') throw new Error(returnAddressResult);
  const returnLockingBytecode = returnAddressResult.bytecode;

  // Get redeemScript — MUST use contract.bytecode (hex→bytes), NOT Uint8Array.from(contract.redeemScript)
  // contract.redeemScript is a Script ops array (671 elements), not raw bytecode
  // Uint8Array.from() silently corrupts it by flattening Uint8Array data pushes to single bytes
  // The actual bytecode is 894 bytes, produced by scriptToBytecode(contract.redeemScript)
  const redeemScriptBytes = hexToBin(buyOrderContract.bytecode);

  console.log(`  P2SH32 lockingBytecode: ${binToHex(covenantLockingBytecode).slice(0, 20)}... (${covenantLockingBytecode.length} bytes)`);
  console.log(`  RedeemScript: ${binToHex(redeemScriptBytes).slice(0, 20)}... (${redeemScriptBytes.length} bytes)`);

  // Build sig/pubkey placeholders for unlocking bytecode
  const sigPlaceholder = new Uint8Array(66);
  sigPlaceholder[0] = 0x41;
  const pubkeyPlaceholder = new Uint8Array(34);
  pubkeyPlaceholder[0] = 0x21;
  const functionSelector = new Uint8Array([0x52]); // OP_2 = cancel (index 2)

  // Push redeemScript with OP_PUSHDATA2
  const rsLen = redeemScriptBytes.length;
  const redeemScriptPush = new Uint8Array(3 + rsLen);
  redeemScriptPush[0] = 0x4d; // OP_PUSHDATA2
  redeemScriptPush[1] = rsLen & 0xff;
  redeemScriptPush[2] = (rsLen >> 8) & 0xff;
  redeemScriptPush.set(redeemScriptBytes, 3);

  const covenantUnlockingBytecode = new Uint8Array(
    sigPlaceholder.length + pubkeyPlaceholder.length + functionSelector.length + redeemScriptPush.length
  );
  let offset = 0;
  covenantUnlockingBytecode.set(sigPlaceholder, offset); offset += sigPlaceholder.length;
  covenantUnlockingBytecode.set(pubkeyPlaceholder, offset); offset += pubkeyPlaceholder.length;
  covenantUnlockingBytecode.set(functionSelector, offset); offset += functionSelector.length;
  covenantUnlockingBytecode.set(redeemScriptPush, offset);

  console.log(`  Unlocking bytecode template: ${covenantUnlockingBytecode.length} bytes`);

  // C2: Build sourceOutputs array (this is what Cashonize receives)
  const sourceOutputs: any[] = [];

  // Source output 0: Covenant UTXO
  sourceOutputs.push({
    outpointIndex: covenantUtxo.vout,
    outpointTransactionHash: hexToBin(covenantUtxo.txid),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: covenantUnlockingBytecode,
    lockingBytecode: covenantLockingBytecode,
    valueSatoshis: covenantUtxo.satoshis,
    token: {
      category: hexToBin(covenantUtxo.token!.category),
      amount: covenantUtxo.token!.amount,
    },
  });

  // Source output 1: Fee BCH UTXO
  sourceOutputs.push({
    outpointIndex: cancelBchUtxo.vout,
    outpointTransactionHash: hexToBin(cancelBchUtxo.txid),
    sequenceNumber: 0xfffffffe,
    unlockingBytecode: new Uint8Array(),
    lockingBytecode: feeLockingBytecode,
    valueSatoshis: cancelBchUtxo.satoshis,
  });

  // C3: Build unsigned transaction
  const unsignedTransaction = {
    version: 2,
    locktime: 0,
    inputs: sourceOutputs.map(so => ({
      outpointIndex: so.outpointIndex,
      outpointTransactionHash: so.outpointTransactionHash,
      sequenceNumber: so.sequenceNumber,
      unlockingBytecode: so.unlockingBytecode,
    })),
    outputs: [{
      lockingBytecode: returnLockingBytecode,
      valueSatoshis: outputSats,
      token: {
        category: hexToBin(MUSD_CATEGORY_TXID),
        amount: covenantUtxo.token!.amount,
      },
    }],
  };

  // Log sourceOutput details for comparison
  console.log('\n  --- Source Output 0 (Covenant) ---');
  console.log(`    outpointTxHash: ${binToHex(sourceOutputs[0].outpointTransactionHash).slice(0, 16)}...`);
  console.log(`    lockingBytecode: ${binToHex(sourceOutputs[0].lockingBytecode).slice(0, 16)}... (${sourceOutputs[0].lockingBytecode.length} bytes)`);
  console.log(`    valueSatoshis: ${sourceOutputs[0].valueSatoshis}`);
  console.log(`    token.category: ${binToHex(sourceOutputs[0].token.category).slice(0, 16)}...`);
  console.log(`    token.amount: ${sourceOutputs[0].token.amount}`);

  console.log('\n  --- Source Output 1 (Fee BCH) ---');
  console.log(`    outpointTxHash: ${binToHex(sourceOutputs[1].outpointTransactionHash).slice(0, 16)}...`);
  console.log(`    lockingBytecode: ${binToHex(sourceOutputs[1].lockingBytecode).slice(0, 16)}... (${sourceOutputs[1].lockingBytecode.length} bytes)`);
  console.log(`    valueSatoshis: ${sourceOutputs[1].valueSatoshis}`);
  console.log(`    token: ${sourceOutputs[1].token ?? 'none'}`);

  console.log('\n  --- Transaction Output 0 ---');
  console.log(`    lockingBytecode: ${binToHex(unsignedTransaction.outputs[0].lockingBytecode).slice(0, 16)}... (${unsignedTransaction.outputs[0].lockingBytecode.length} bytes)`);
  console.log(`    valueSatoshis: ${unsignedTransaction.outputs[0].valueSatoshis}`);
  console.log(`    token.category: ${binToHex(unsignedTransaction.outputs[0].token.category).slice(0, 16)}...`);
  console.log(`    token.amount: ${unsignedTransaction.outputs[0].token.amount}`);

  // C4: Sign covenant input (index 0) — mimicking Cashonize's wcSigning.ts
  console.log('\n  Signing covenant input (index 0)...');

  const hashType = SigningSerializationFlag.allOutputs | SigningSerializationFlag.utxos | SigningSerializationFlag.forkId;
  const context: CompilationContextBch = {
    inputIndex: 0,
    sourceOutputs,
    transaction: unsignedTransaction,
  };
  const signingSerializationType = new Uint8Array([hashType]);
  const coveredBytecode = redeemScriptBytes;

  const sighashPreimage = generateSigningSerializationBch(context, { coveredBytecode, signingSerializationType });
  const sighash = hash256(sighashPreimage);

  console.log(`    hashType: 0x${hashType.toString(16)}`);
  console.log(`    sighash preimage length: ${sighashPreimage.length} bytes`);
  console.log(`    sighash: ${binToHex(sighash)}`);

  const signature = secp256k1.signMessageHashSchnorr(alice.privateKey, sighash);
  if (typeof signature === 'string') throw new Error(`Signature error: ${signature}`);
  const sig = Uint8Array.from([...signature, hashType]);

  console.log(`    signature: ${binToHex(sig).slice(0, 20)}... (${sig.length} bytes)`);

  // Replace sig placeholder in unlocking bytecode
  let unlockHex = binToHex(covenantUnlockingBytecode);
  const sigPlaceholderHex = '41' + binToHex(new Uint8Array(65));
  const pubkeyPlaceholderHex = '21' + binToHex(new Uint8Array(33));

  unlockHex = unlockHex.replace(sigPlaceholderHex, '41' + binToHex(sig));
  unlockHex = unlockHex.replace(pubkeyPlaceholderHex, '21' + binToHex(alice.publicKey));

  unsignedTransaction.inputs[0].unlockingBytecode = hexToBin(unlockHex);

  // C5: Sign P2PKH input (index 1) — using libauth compiler
  console.log('  Signing P2PKH input (index 1)...');

  const walletTemplate = importWalletTemplate(walletTemplateP2pkhNonHd);
  if (typeof walletTemplate === 'string') throw new Error('Template error');
  const compiler = walletTemplateToCompilerBch(walletTemplate);

  const txTemplate = { ...unsignedTransaction } as TransactionTemplate<typeof compiler>;
  txTemplate.inputs[1].unlockingBytecode = {
    compiler,
    data: { keys: { privateKeys: { key: alice.privateKey } } },
    valueSatoshis: sourceOutputs[1].valueSatoshis,
    script: 'unlock',
    token: sourceOutputs[1].token,
  };

  // C6: Generate and encode
  const generated = generateTransaction(txTemplate);
  if (!generated.success) {
    console.error('  generateTransaction FAILED:');
    console.error(JSON.stringify(generated, null, 2));
    // Still try to broadcast CashScript TX for cleanup
    console.log('\n  Broadcasting CashScript TX for cleanup...');
    try {
      const cleanupTxid = await provider.sendRawTransaction(csRawTx);
      console.log(`  Cleanup TX: ${cleanupTxid}`);
    } catch (e: any) {
      console.error(`  Cleanup failed: ${e.message}`);
    }
    process.exit(1);
  }

  const wcRawTx = binToHex(encodeTransaction(generated.transaction));
  console.log(`  WC raw TX length: ${wcRawTx.length / 2} bytes`);
  console.log(`  WC raw TX: ${wcRawTx.slice(0, 80)}...`);

  // =========================================================================
  // PHASE D: Compare and broadcast
  // =========================================================================
  console.log('\n--- PHASE D: Compare and Broadcast ---');

  if (csRawTx === wcRawTx) {
    console.log('  RAW TXs ARE IDENTICAL!');
    console.log('  This means our sourceOutput construction is correct.');
    console.log('  The bug must be in the WC transport layer.');
  } else {
    console.log(`  RAW TXs DIFFER!`);
    console.log(`  CashScript length: ${csRawTx.length / 2} bytes`);
    console.log(`  WC-style  length: ${wcRawTx.length / 2} bytes`);

    // Find first byte that differs
    const minLen = Math.min(csRawTx.length, wcRawTx.length);
    for (let i = 0; i < minLen; i += 2) {
      if (csRawTx.slice(i, i + 2) !== wcRawTx.slice(i, i + 2)) {
        const byteOffset = i / 2;
        console.log(`  First difference at byte ${byteOffset}:`);
        console.log(`    CashScript: ...${csRawTx.slice(Math.max(0, i - 20), i + 40)}...`);
        console.log(`    WC-style:   ...${wcRawTx.slice(Math.max(0, i - 20), i + 40)}...`);
        break;
      }
    }
  }

  // Try broadcasting the WC-style TX
  console.log('\n  Broadcasting WC-style TX...');
  try {
    const txid = await provider.sendRawTransaction(wcRawTx);
    console.log(`  SUCCESS! TX: ${txid}`);
    console.log('  The WC-style cancel WORKS when signed locally.');
    console.log('  The bug is in the WC transport layer (stringify/parseExtendedJson).');
  } catch (e: any) {
    console.error(`  FAILED: ${e.message}`);
    console.log('\n  Broadcasting CashScript TX as cleanup fallback...');
    try {
      const cleanupTxid = await provider.sendRawTransaction(csRawTx);
      console.log(`  Cleanup TX: ${cleanupTxid}`);
    } catch (e2: any) {
      console.error(`  Cleanup also failed: ${e2.message}`);
    }
  }

  // Final summary
  console.log('\n' + '='.repeat(70));
  console.log('Done');
  console.log('='.repeat(70));
}

main().catch(console.error);
