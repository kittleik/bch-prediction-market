# Fix: Batch Redemption (Consolidate + Redeem)

## Context

When a user holds winning tokens across multiple UTXOs (e.g., 4 UTXOs from 4 separate purchases), the current `RedemptionPanel` loops through each UTXO and calls `prepare-redemption` sequentially. Each redemption TX spends the market wallet's MUSD UTXO and creates change. The second call fails with "Insufficient MUSD" because the Electrum provider hasn't indexed the change output yet.

**Root cause**: The contract's `redeem()` checks `tx.inputs[1].tokenAmount >= redeemAmount` — it only validates tokens at input index 1. Multiple token UTXOs cannot be batched into a single redeem TX.

**Solution**: Consolidate all winning token UTXOs into one first (user signs once), then redeem the single consolidated UTXO (user signs once). 2 signatures total regardless of UTXO count.

---

## Implementation

### 1. New Coordinator Endpoint: `POST /markets/:id/prepare-consolidation`

**File:** `src/coordinator/routes/marketActions.ts`

Accepts all winning token UTXOs. Builds a merge TX where:
- Inputs 0..N-1: User's token UTXOs (`placeholderP2PKHUnlocker` — user signs in wallet)
- Input N: Market wallet BCH UTXO for miner fee (coordinator signs)
- Output 0: Merged tokens → user's `tokenAddress` (single UTXO with sum of all amounts)
- Output 1: BCH change → market wallet (if any)

```typescript
marketActionRoutes.post('/:id/prepare-consolidation', async (c) => {
  const { userAddress, tokenUtxos } = await c.req.json();
  // tokenUtxos: Array<{txid, vout, amount}>

  // Validate: market resolved, winning category, etc.
  // Look up each UTXO via provider to confirm existence

  const wallet = getMarketWallet(id);
  const userTokenAddr = toTokenAddress(userAddress);
  const userPlaceholder = placeholderP2PKHUnlocker(userTokenAddr);
  const walletSig = new SignatureTemplate(wallet.privateKey);

  // Get BCH for fee from market wallet
  const bchUtxos = await provider.getUtxos(wallet.address);
  const feeUtxo = bchUtxos.find(u => u.satoshis >= 3000n && !u.token);

  const tx = new TransactionBuilder({ provider });

  // Add all user token UTXOs as inputs
  let totalTokenAmount = 0n;
  for (const utxo of verifiedUtxos) {
    tx.addInput(utxo, userPlaceholder);
    totalTokenAmount += BigInt(utxo.token.amount);
  }

  // Add coordinator BCH for fee
  tx.addInput(feeUtxo, walletSig.unlockP2PKH());

  // Output 0: Consolidated tokens to user
  tx.addOutput({
    to: userTokenAddr,
    amount: 1000n,
    token: { category: winningCategory, amount: totalTokenAmount },
  });

  // Output 1: BCH change to market wallet
  const bchChange = feeUtxo.satoshis - 1000n - 500n; // output dust + fee
  if (bchChange > 546n) {
    tx.addOutput({ to: wallet.address, amount: bchChange });
  }

  const wcTransactionObj = tx.generateWcTransactionObject({
    broadcast: true,
    userPrompt: `Consolidate ${tokenUtxos.length} token UTXOs for redemption`,
  });

  return c.json({
    success: true,
    wcTransactionObject: JSON.parse(stringify(wcTransactionObj)),
    consolidatedAmount: totalTokenAmount.toString(),
  });
});
```

**Key details:**
- Coordinator pays BCH fee (user may not have a separate BCH UTXO)
- Uses `placeholderP2PKHUnlocker` for all user inputs — wallet fills in signatures
- No covenant involvement — pure P2PKH token merge
- `addInputs` pattern from WalletConnect guide (`docs/cashscript/ch5_guides/24_walletconnect.md:66`)

---

### 2. Modified Frontend: `components/RedemptionPanel.tsx`

Replace the per-UTXO loop in `handleRedeem` with batch logic:

```typescript
const handleRedeem = async () => {
  if (!winningUtxos.length || !tokenAddress) return;
  setIsRedeeming(true);

  try {
    let redeemTxid: string;
    let redeemVout = 0;
    let redeemAmount = winningAmount;

    // Step 1: Consolidate if multiple UTXOs
    if (winningUtxos.length > 1) {
      console.log(`[RedemptionPanel] Consolidating ${winningUtxos.length} UTXOs...`);

      const consolidateRes = await fetch(
        `${COORDINATOR_URL}/markets/${selectedMarket.id}/prepare-consolidation`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAddress: tokenAddress,
            tokenUtxos: winningUtxos.map(u => ({
              txid: u.txid, vout: u.vout, amount: u.amount.toString(),
            })),
          }),
        }
      );
      const consolidateData = await consolidateRes.json();
      if (!consolidateRes.ok) throw new Error(consolidateData.error || 'Consolidation failed');

      const consolidateResult = await signTransaction(consolidateData.wcTransactionObject);
      if (!consolidateResult) throw new Error('Consolidation TX rejected');

      redeemTxid = consolidateResult.signedTransactionHash;
      redeemAmount = BigInt(consolidateData.consolidatedAmount);
      console.log(`[RedemptionPanel] Consolidated: ${redeemTxid}`);

      // Wait for mempool propagation
      await new Promise(r => setTimeout(r, 3000));
    } else {
      redeemTxid = winningUtxos[0].txid;
      redeemVout = winningUtxos[0].vout;
      redeemAmount = winningUtxos[0].amount;
    }

    // Step 2: Redeem (with retry for mempool propagation)
    let redeemData: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      const redeemRes = await fetch(
        `${COORDINATOR_URL}/markets/${selectedMarket.id}/prepare-redemption`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAddress: tokenAddress,
            tokenUtxoTxid: redeemTxid,
            tokenUtxoVout: redeemVout,
            amount: redeemAmount.toString(),
          }),
        }
      );
      redeemData = await redeemRes.json();
      if (redeemRes.ok) break;

      if (attempt < 2 && redeemData.error?.includes('not found')) {
        console.log(`[RedemptionPanel] UTXO not visible yet, retrying in 3s...`);
        await new Promise(r => setTimeout(r, 3000));
      } else {
        throw new Error(redeemData.error || 'Redemption failed');
      }
    }

    if (redeemData.feeInfo) setFeeInfo(redeemData.feeInfo);

    const redeemResult = await signTransaction(redeemData.wcTransactionObject);
    if (!redeemResult) throw new Error('Redemption TX rejected');

    // Success
    const totalMusd = redeemData.musdAmount || '0';
    setRedeemSuccess({ txid: redeemResult.signedTransactionHash, musdReceived: totalMusd });

    // Save history...
  } catch (err: any) {
    setRedeemError(err.message);
  } finally {
    setIsRedeeming(false);
  }
};
```

**UX changes:**
- Status text: "Consolidating tokens (1/2)..." → "Awaiting wallet signature (2/2)..."
- If 1 UTXO: same flow as before (1 signature)
- If N UTXOs: consolidate first (1 signature), then redeem (1 signature) = 2 total
- Retry logic for mempool propagation (up to 3 attempts, 3s apart)

---

## Files to Modify

| File | Changes |
|------|---------|
| `src/coordinator/routes/marketActions.ts` | New `POST /:id/prepare-consolidation` endpoint (~60 lines) |
| `components/RedemptionPanel.tsx` | Replace per-UTXO loop with consolidate-then-redeem flow |

---

## Verification

1. Resolve the test market (`market_mlb5rf7v_flyv8x`) on chipnet
2. Connect wallet with multiple winning token UTXOs
3. Click "Redeem" — should see consolidation TX prompt first
4. Sign consolidation → verify token merge on-chain (N inputs → 1 output)
5. Sign redemption → verify MUSD payout on-chain
6. Test single-UTXO path: create a market where user has 1 winning UTXO, verify direct redemption (no consolidation step)
