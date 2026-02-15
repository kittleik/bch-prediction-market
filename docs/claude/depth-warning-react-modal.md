# Fix: Replace window.confirm() with React State-Based Confirmation Modal

## Context

`window.confirm()` gets suppressed by Chrome when the tab is not the active/focused tab. This happens during the WalletConnect order placement flow because:

1. User clicks "Place Order"
2. Step 1: `signMessage` switches focus to Cashonize wallet app
3. User signs, returns to browser tab
4. Step 2: `createOrderIntent` runs (instant, no wallet interaction)
5. **The depth-limited check triggers `window.confirm()`** — but Chrome considers the tab as just-refocused/background and suppresses it
6. The confirm returns `false` (suppressed = treated as cancel), or skips entirely

The fix: replace `window.confirm()` with an inline React confirmation UI that doesn't depend on browser focus state.

## Approach

Split `handlePlaceActiveOrder()` into two phases with a "pending confirmation" state between them:

**Phase 1** (lines 688–748): Sign order → create intent → check depth
- If depth is limited: store intent data in state, show confirmation UI, return early
- If depth is fine: continue to Phase 2 immediately

**Phase 2** (lines 771–856): Lock covenant → confirm intent → handle result
- Called directly from Phase 1 (no depth issue) or from the confirmation UI's "Continue" button

### State to Add

```typescript
// Depth confirmation state — stores Phase 1 results while awaiting user confirmation
const [depthConfirmation, setDepthConfirmation] = useState<{
  intent: any;                    // The intent response from createOrderIntent
  signedOrder: any;               // The signed order from createAndSignOrder
  effectiveTokenAmount: bigint;   // Depth-adjusted token amount
  effectivePrice: bigint;         // Depth-adjusted price
  tokenCategory: string;          // Token category for this order
  fillableShares: number;         // How many shares can be filled
  requestedShares: number;        // How many shares were requested
  fillableMusd: string;           // MUSD amount for fillable shares (formatted)
  requestedMusd: string;          // MUSD amount user entered (formatted)
} | null>(null);
```

### Flow Changes in `handlePlaceActiveOrder()`

**Lines 750-768** (the depth-limited block): Replace `window.confirm()` with:
```typescript
if (fillableShares < requestedShares) {
  // Store state for confirmation UI, pause execution
  setDepthConfirmation({
    intent, signedOrder, effectiveTokenAmount, effectivePrice,
    tokenCategory, fillableShares, requestedShares,
    fillableMusd, requestedMusd,
  });
  // Don't setIsSubmitting(false) — keep the form in "submitting" state
  // so the user can't modify inputs while the confirmation is shown
  return;
}
```

### New Function: `handleDepthConfirm()`

Picks up where Phase 1 left off — executes Phase 2 (lock covenant → confirm intent):

```typescript
const handleDepthConfirm = async () => {
  if (!depthConfirmation) return;
  const { intent, signedOrder, effectiveTokenAmount, effectivePrice, tokenCategory } = depthConfirmation;
  setDepthConfirmation(null); // Close the confirmation UI
  // Continue with Step 3: Lock covenant (existing code from lines 771+)
  // ... rest of handlePlaceActiveOrder from the lock step onwards
};
```

### New Function: `handleDepthCancel()`

```typescript
const handleDepthCancel = () => {
  setDepthConfirmation(null);
  setIsSubmitting(false);
};
```

### Confirmation UI (inline, not a separate modal)

Render **above the submit button** (between the error/success banners and the button), using the same styling pattern as existing error banners. No overlay/backdrop needed — this is a simple inline confirmation box:

```tsx
{depthConfirmation && (
  <div className="mb-4 p-4 bg-amber-900/20 border border-amber-700/50 rounded-lg">
    <div className="flex items-start gap-2 mb-3">
      <AlertCircle className="text-amber-400 flex-shrink-0 mt-0.5" size={16} />
      <div className="text-sm">
        <p className="text-amber-300 font-medium">Insufficient liquidity</p>
        <p className="text-slate-300 mt-1">
          Only {depthConfirmation.fillableShares} of {depthConfirmation.requestedShares.toFixed(1)} shares available.
          You'll spend ~{depthConfirmation.fillableMusd} MUSD instead of {depthConfirmation.requestedMusd} MUSD.
        </p>
      </div>
    </div>
    <div className="flex gap-2">
      <button onClick={handleDepthConfirm}
        className="flex-1 py-2 px-3 bg-bch-green/20 border border-bch-green/50 rounded-lg text-bch-green text-sm font-medium hover:bg-bch-green/30 transition-colors">
        Continue with partial fill
      </button>
      <button onClick={handleDepthCancel}
        className="flex-1 py-2 px-3 bg-slate-700/50 border border-slate-600/50 rounded-lg text-slate-300 text-sm font-medium hover:bg-slate-700 transition-colors">
        Cancel
      </button>
    </div>
  </div>
)}
```

## File to Modify

| File | Change |
|------|--------|
| `components/TradeForm.tsx` | Replace `window.confirm()` with state-based confirmation UI |

## Implementation Steps

1. Add `depthConfirmation` state variable (after existing state declarations, ~line 218)
2. Extract Phase 2 (covenant lock + intent confirm) into a helper function `continueAfterDepthCheck()`
3. In the depth-limited block (lines 750-768): replace `window.confirm()` with `setDepthConfirmation(...)` + `return`
4. Add `handleDepthConfirm` and `handleDepthCancel` functions
5. In Phase 1's non-limited path: call `continueAfterDepthCheck()` directly
6. Add inline confirmation UI in JSX (before submit button, after error/success banners)
7. Remove `window.confirm` import (not applicable — it's a global)

## Verification

1. Place a sell limit order for a small amount (e.g., 4 shares at $0.60)
2. From another wallet, place a market BUY for a larger MUSD amount (e.g., 10 MUSD)
3. After signing the message in Cashonize, return to the browser tab
4. The amber inline confirmation box should appear (not a browser dialog)
5. Click "Continue with partial fill" → covenant lock proceeds, wallet signing requested
6. Click "Cancel" → order aborts cleanly, form resets
7. Also test when depth is sufficient — should skip the confirmation entirely

## Documentation

Save a copy of this plan to `docs/claude/depth-warning-react-modal.md` for project history.
