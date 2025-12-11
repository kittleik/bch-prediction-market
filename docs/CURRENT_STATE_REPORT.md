# BCH Prediction Market - Current State Report

**Date:** December 10, 2025  
**Status:** ✅ COMPLETE - Full Lifecycle Working on Chipnet  
**Network:** Chipnet (testnet)

---

## Executive Summary

🎉 **The BCH prediction market is now fully functional on Chipnet!**

After discovering that CashToken's "minting" capability only creates new NFTs (not fungible tokens), we pivoted to a **pre-mint architecture** where all fungible tokens are created at genesis time with a fixed supply. This architecture is simpler, more secure, and works perfectly.

**Latest successful demo:** December 10, 2025

---

## What Works ✅

### Complete Market Lifecycle

| Step | Action | Status | TX Example |
|------|--------|--------|------------|
| 1 | **Create Market** | ✅ | Creates YES/NO tokens + contract |
| 2 | **Buy Tokens** | ✅ | Users buy from pre-minted supply |
| 3 | **Check State** | ✅ | Query on-chain state |
| 4 | **Resolve Market** | ✅ | Oracle signs outcome |
| 5 | **Redeem Tokens** | ✅ | Winners exchange tokens for BCH |

### Smart Contracts

| Contract | Opcodes | Bytes | Status |
|----------|---------|-------|--------|
| `OracleDemo.cash` | 42 | 60 | ✅ Tested on Chipnet |
| `SimpleToken.cash` | 130 | 194 | ✅ Unit tests pass |
| `ConditionalTokens.cash` | 207 | 319 | ✅ Compiles |
| `ConditionalTokensMVP.cash` | 141 | 318 | ✅ **Fully operational** |

### SDK Components

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Create/manage markets | ✅ Complete |
| `types.ts` | TypeScript interfaces | ✅ Complete |
| `common.ts` | Wallet/signing utilities | ✅ Complete |

---

## Architecture: Pre-mint Model

### Why Pre-mint?

**Discovery:** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time.

### Token Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                       GENESIS (One-time)                         │
│  ┌─────────────────┐    ┌─────────────────┐    ┌──────────────┐ │
│  │ Pre-genesis TX  │───▶│  Genesis TX     │───▶│ 1B YES + 1B  │ │
│  │ (creates vout:0)│    │  (creates NFT + │    │ NO tokens    │ │
│  │                 │    │  fungible supply)│    │ to contract  │ │
│  └─────────────────┘    └─────────────────┘    └──────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                      TRADING (Repeatable)                        │
│                                                                  │
│   User deposits BCH ────▶ Contract releases YES + NO tokens     │
│                                                                  │
│   Contract holds:                                                │
│   • State NFT (mutable, tracks resolution state)                │
│   • BCH (collateral from users)                                 │
│   • Remaining YES/NO tokens (supply)                            │
└─────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                      RESOLUTION (Oracle)                         │
│                                                                  │
│   Oracle signs: blockHeight + outcome (YES=1 or NO=0)           │
│   Contract updates state NFT commitment: resolved=true          │
└─────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                      REDEMPTION (Winners)                        │
│                                                                  │
│   Winner submits winning tokens ────▶ Receives BCH 1:1          │
│   (Losing tokens are worthless / can be burned)                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Latest Successful Demo

**Contract Address:**
```
bchtest:pv4gmqsvtkmux8v547a0jemp2dety0r906ks6xh84t0xe6yzp0ls2gunsd243
```

**Transaction IDs:**

| Step | TXID |
|------|------|
| Deploy | `8feac09200f4d31d5c308720dcdffa0af846bfe525af3b7028c0d2ecafd31126` |
| Buy | `979d85961cb78a6b7b58821752aea4864c7601e12e5db7984645b29fc93a90a0` |
| Resolve | `f5f8de13b6a276a11aafe5e93ac33abb06fc94258602ff3639cf47c309e89d13` |
| Redeem | `ad6f2a134922d39b9a60fb229af2a245eeb1598f7bf21b66da111c916d5ede84` |

**Explorer:** https://chipnet.imaginary.cash/address/bchtest:pv4gmqsvtkmux8v547a0jemp2dety0r906ks6xh84t0xe6yzp0ls2gunsd243

---

## Bugs Fixed During Development

### 1. CashToken Minting Misconception
**Problem:** Tried to mint new fungible tokens using "minting" NFT capability.  
**Solution:** Pre-mint all fungible tokens at genesis time.

### 2. Token Capability Mismatch
**Problem:** `redeemTokens` output had `capability: 'minting'` but input had `'mutable'`.  
**Solution:** Changed to `capability: 'mutable'` to match input.

### 3. Category Byte Order
**Problem:** Contract expects little-endian, SDK used big-endian.  
**Solution:** `reverseHex()` helper for category conversion.

### 4. Fee Calculations
**Problem:** Complex token transactions need higher fees.  
**Solution:** Increased fee estimates from ~500 to ~2000 sats.

---

## Files Structure

```
bch-prediction-market/
├── contracts/
│   ├── ConditionalTokensMVP.cash   # Main contract (141 opcodes)
│   ├── OracleDemo.cash             # Oracle pattern demo
│   └── README.md                   # Contract documentation
├── src/sdk/
│   ├── MarketFactory.ts            # Main SDK (900+ lines)
│   ├── types.ts                    # TypeScript interfaces
│   └── README.md                   # SDK documentation
├── scripts/
│   ├── demo-premint-lifecycle.ts   # Full lifecycle demo
│   ├── common.ts                   # Wallet utilities
│   └── check-balance.ts            # Balance checker
├── tests/
│   ├── contracts/                  # Contract unit tests
│   └── integration/                # E2E tests
└── docs/
    └── CURRENT_STATE_REPORT.md     # This file
```

---

## Test Wallet Balances

```
Alice (Coordinator): ~693,500 sats
Bob (User): Various token UTXOs from testing
Oracle: Not funded (only signs, no BCH needed)
```

---

## Recommended Next Steps

### Phase 1: Polish MVP
- [ ] Add error handling and validation
- [ ] Create integration tests
- [ ] Document edge cases

### Phase 2: User Features
- [ ] Multiple buy/redeem transactions
- [ ] Partial redemption support
- [ ] Market listing/discovery

### Phase 3: Production Readiness
- [ ] Audit smart contracts
- [ ] Add monitoring/logging
- [ ] Create frontend UI

---

## Conclusion

The BCH Prediction Market MVP is **complete and operational**. The pre-mint architecture provides:

- ✅ **Security:** Fixed token supply, no minting after genesis
- ✅ **Simplicity:** Single transaction type for trading
- ✅ **Efficiency:** No complex multi-party minting
- ✅ **Transparency:** All tokens visible on-chain from day 1

The core infrastructure is ready for building a full trading platform.

---

*Report updated: December 10, 2025 🎉*
