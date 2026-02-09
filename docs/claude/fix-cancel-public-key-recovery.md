# Fix: Stranded Order Cancel — Complete Fix

## Context

The stranded order cancel has TWO issues:

1. **Public key not available after page refresh**: `cancelOrderUserSigned` reads `wallet.addresses[0].publicKey`, which is only populated after a `signMessage` call. After page refresh, WC session restores address but not the public key. **Status: signMessage recovery implemented and working.**

2. **WalletConnect session corruption from back-to-back requests**: When we send `signMessage` (key recovery) immediately followed by `signTransaction` (cancel TX), the WC relay/session can't handle rapid consecutive requests. The signed TX response gets lost, eventually timing out with "Cancel transaction signing was rejected." After the timeout, even the WC session becomes unreliable (subsequent signMessage requests don't reach Cashonize). **Status: This is the current blocker.**

## Root Cause

The `signMessage` → `signTransaction` sequence fires two WC requests back-to-back. Cashonize/WC relay can't reliably handle this — the second request's response gets lost.

## Solution: Extract public key from on-chain lock TX

Instead of `signMessage` (wallet interaction), get the public key from the **lock transaction** already on chain. The maker's P2PKH input in the lock TX contains their compressed public key in the unlocking bytecode.

This means: **only ONE wallet prompt** (the cancel TX itself), **no session corruption**, **works after any number of page refreshes**.

### Implementation

**File:** `src/wallet/useCovenantLocking.ts`

Replace the `signMessage` recovery block (current lines ~774-801) with:

```typescript
let publicKey = wallet.addresses[0].publicKey;
if (!publicKey) {
  console.log('[CovenantLocking] Public key not cached, extracting from lock TX...');
  try {
    const rawTxHex = await provider.getRawTransaction(order.lockTxid);
    publicKey = extractPublicKeyFromP2PKH(rawTxHex, address);
  } catch (extractErr: any) {
    console.error('[CovenantLocking] Failed to extract public key from lock TX:', extractErr);
    setLockError('Could not recover public key from lock transaction');
    return { success: false };
  }
  if (!publicKey) {
    setLockError('Could not find maker public key in lock transaction');
    return { success: false };
  }
  console.log('[CovenantLocking] Public key extracted from chain:', publicKey.substring(0, 16) + '...');
}
```

**New helper function** (in same file or in a utility):

```typescript
/**
 * Extract compressed public key from a P2PKH input in a raw transaction.
 * P2PKH unlocking bytecode format: <push sig_len> <sig> <push 0x21> <33-byte compressed pubkey>
 */
function extractPublicKeyFromP2PKH(rawTxHex: string, expectedAddress: string): string | null {
  const txBin = hexToBin(rawTxHex);
  const decoded = decodeTransaction(txBin);
  if (typeof decoded === 'string') return null; // parse error

  for (const input of decoded.inputs) {
    const script = input.unlockingBytecode;
    // Compressed pubkey is the last 33 bytes, preceded by push opcode 0x21
    if (script.length < 34) continue;
    const lastByte = script[script.length - 33 - 1]; // push opcode
    if (lastByte !== 0x21) continue; // 0x21 = push 33 bytes
    const pubkeyBytes = script.slice(script.length - 33);
    // Verify it's a valid compressed pubkey (starts with 02 or 03)
    if (pubkeyBytes[0] !== 0x02 && pubkeyBytes[0] !== 0x03) continue;
    // Verify this pubkey hashes to the expected address
    const pkh = hash160(pubkeyBytes);
    const pkhHex = binToHex(pkh);
    // Extract PKH from expected address for comparison
    const lockResult = cashAddressToLockingBytecode(expectedAddress);
    if (typeof lockResult === 'string') continue;
    const expectedPkh = binToHex(lockResult.bytecode.slice(3, 23));
    if (pkhHex === expectedPkh) {
      return binToHex(pubkeyBytes);
    }
  }
  return null;
}
```

### Additional imports needed

In `useCovenantLocking.ts`, add `decodeTransaction` to the `@bitauth/libauth` import.

### StrandedOrdersPanel changes (already applied)

- `lockError` destructured as `cancelError` ✓
- Diagnostic console logging ✓
- Error banner in UI ✓

### Cleanup

Remove the `signMessage` recovery block that was added earlier (replace with on-chain extraction above). Also remove the `setIsLocking(true); setLockStep('signing');` that preceded it.

## Files Changed

- `src/wallet/useCovenantLocking.ts` — Replace signMessage recovery with on-chain pubkey extraction
- `components/StrandedOrdersPanel.tsx` — Already updated (error display + logging)

## Verification

1. Restart frontend + full page refresh
2. Navigate to resolved market with stranded order
3. Click "Cancel" → should see ONE wallet prompt (the cancel TX)
4. Sign in Cashonize → TX broadcasts → order removed from list
5. No "Cancel transaction signing was rejected" timeout
6. Check console for `[CovenantLocking] Public key extracted from chain:` log
