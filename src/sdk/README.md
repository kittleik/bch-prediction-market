# BCH Prediction Market - SDK

TypeScript SDK for creating and managing prediction markets on Bitcoin Cash.

## Status: ✅ Complete and Working

The SDK implements the full prediction market lifecycle using a **pre-mint architecture** with instant market creation.

## Overview

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Create and manage prediction markets | ✅ Complete |
| `types.ts` | TypeScript interfaces and types | ✅ Complete |

## Architecture: Instant Pre-mint Model

**Key Insight:** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time.

**Solution:** Markets are created instantly with the full token supply (1 billion YES + 1 billion NO) pre-minted at genesis. The coordinator holds all tokens and distributes them when matching orders are found.

### Token Flow

```
┌────────────────────────────────────────────────────────────┐
│ MARKET CREATION (Instant)                                  │
│                                                            │
│   Pre-genesis TX → Genesis TX → 1B YES + 1B NO tokens     │
│                         ↓                                  │
│              Coordinator holds all tokens                  │
│              Market is IMMEDIATELY ACTIVE                  │
└────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────┐
│ CROSS-BOOK MATCHING                                        │
│                                                            │
│   YES BUY @ $0.60 + NO BUY @ $0.40 = $1.00 match          │
│                         ↓                                  │
│   Coordinator distributes tokens to both buyers            │
│   MUSD collateral tracked for redemption                   │
└────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────┐
│ SECONDARY TRADING                                          │
│                                                            │
│   Token holders trade via order book                       │
│   BuyOrder/SellOrder covenants for trustless swaps        │
└────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────┐
│ RESOLVE: Oracle signs outcome (YES or NO wins)             │
│                                                            │
│   State NFT commitment updated: resolved = true            │
│   Winning outcome recorded on-chain                        │
└────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────┐
│ REDEEM: Winner exchanges tokens for MUSD                   │
│                                                            │
│   User signs redemption TX in wallet (WalletConnect)       │
│   Winning tokens → receive MUSD 1:1                        │
│   Losing tokens are worthless                              │
└────────────────────────────────────────────────────────────┘
```

## Coordinator-Based Market Creation

Markets are created via the coordinator server, which:
1. Creates YES and NO token categories with full supply
2. Deploys the ConditionalTokensMVP contract
3. Holds all tokens for distribution
4. Responds to distribution requests from the orderbook

### Creating a Market (via API)

```typescript
const response = await fetch('http://localhost:3002/markets', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    question: 'Will BCH reach $1000 by end of 2025?',
    minResolutionBlock: 0,
  }),
});

const result = await response.json();
console.log(`Market created: ${result.market.id}`);
console.log(`Status: ${result.market.status}`); // "active"
console.log(`YES category: ${result.market.yesCategoryTxid}`);
console.log(`NO category: ${result.market.noCategoryTxid}`);
console.log(`Token supply: ${result.market.totalSupply}`); // "1000000000000000"
```

### Token Distribution (Automatic)

When the orderbook detects complementary YES BUY + NO BUY orders that sum to >= $1.00:

```typescript
// Orderbook calls coordinator's distribute endpoint
const response = await fetch(`http://localhost:3002/markets/${marketId}/distribute`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    amount: '1000000',        // Token amount (10 shares × TOKEN_SCALE)
    yesRecipient: yesAddress, // YES buyer's token address
    noRecipient: noAddress,   // NO buyer's token address
    yesMusdAmount: '6000000', // MUSD from YES buyer (6 MUSD)
    noMusdAmount: '4000000',  // MUSD from NO buyer (4 MUSD)
  }),
});
```

## Types

### Market

```typescript
interface Market {
  id: string;                    // Unique identifier
  question: string;              // Market question
  oraclePk: Uint8Array;          // Oracle public key
  minResolutionBlock: number;    // Min block for resolution
  yesCategory: TokenCategory;    // YES token info
  noCategory: TokenCategory;     // NO token info
  contract: Contract;            // CashScript contract
  address: string;               // Contract address
  tokenAddress: string;          // Token-enabled address
  tokenSupply: bigint;           // Total supply (1 billion)
  yesCirculating: bigint;        // Distributed YES tokens
  noCirculating: bigint;         // Distributed NO tokens
  musdCollateral: bigint;        // Collected MUSD
  createdAt: Date;               // Creation timestamp
}
```

### TokenCategory

```typescript
interface TokenCategory {
  categoryId: Uint8Array;  // 32 bytes (little-endian)
  categoryHex: string;     // Hex for display
  genesisTxid: string;     // Genesis transaction ID
}
```

### ContractState

```typescript
interface ContractState {
  resolved: boolean;       // Whether market is resolved
  outcome: MarketOutcome;  // Winning outcome (if resolved)
  resolutionBlock: number; // Block when resolved
}
```

## Scaling Constants

The SDK uses these scaling constants for calculations:

```typescript
const TOKEN_SCALE = 100_000n;      // 1 share = 100,000 raw tokens
const PRICE_SCALE = 100_000_000n;  // $1.00 = 100,000,000 price units
const MUSD_SCALE = 1_000_000n;     // 1 MUSD = 1,000,000 raw units

// MUSD calculation formula:
// (tokenAmount × price × MUSD_SCALE) / (TOKEN_SCALE × PRICE_SCALE)
// = (tokenAmount × price) / 10,000,000
```

**Example:**
- 10 shares at $0.60 each
- tokenAmount = 10 × 100,000 = 1,000,000
- price = 0.60 × 100,000,000 = 60,000,000
- MUSD = (1,000,000 × 60,000,000) / 10,000,000 = 6,000,000 raw = 6 MUSD ✓

## Token Genesis Pattern

CashTokens require a specific genesis pattern for creating tokens:

1. **Pre-genesis TX**: Create a vout:0 output (the txid becomes the token category)
2. **Genesis TX**: Spend vout:0 to create the NFT + fungible token supply
3. **Category**: The pre-genesis txid (in little-endian byte order)

```
Pre-genesis TX → vout:0 → Genesis TX → State NFT + Fungible Supply
     │                         │
     └─── txid = category ─────┘
```

The coordinator handles this automatically during market creation.

## Example: Full Lifecycle

```typescript
// 1. Create market (via frontend or API)
const createResponse = await fetch('http://localhost:3002/markets', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    question: 'Will ETH flip BTC by 2026?',
    minResolutionBlock: 0,
  }),
});
const { market } = await createResponse.json();
console.log(`Market: ${market.id} - Status: ${market.status}`);

// 2. Place orders (via orderbook)
// YES BUY order at $0.60
await fetch('http://localhost:3003/orders', {
  method: 'POST',
  body: JSON.stringify({
    marketId: market.id,
    side: 'buy',
    tokenType: 'YES',
    amount: '1000000',  // 10 shares
    price: '60000000',  // $0.60
    // ... signature, etc.
  }),
});

// NO BUY order at $0.40 - triggers cross-book match!
await fetch('http://localhost:3003/orders', {
  method: 'POST',
  body: JSON.stringify({
    marketId: market.id,
    side: 'buy',
    tokenType: 'NO',
    amount: '1000000',  // 10 shares
    price: '40000000',  // $0.40
    // ... signature, etc.
  }),
});
// → Tokens automatically distributed to both buyers!

// 3. Resolve market (oracle)
await fetch(`http://localhost:3002/markets/${market.id}/resolve`, {
  method: 'POST',
  body: JSON.stringify({
    outcome: 'yes',  // YES wins
  }),
});

// 4. Redeem winning tokens (via frontend WalletConnect)
// Frontend calls prepare-redemption, then user signs in wallet
const prepareResponse = await fetch(`http://localhost:3002/markets/${market.id}/prepare-redemption`, {
  method: 'POST',
  body: JSON.stringify({
    userAddress: 'bchtest:zp...', // User's token address
    tokenUtxoTxid: '...',
    tokenUtxoVout: 0,
    amount: '1000000',
  }),
});
const { wcTransactionObject } = await prepareResponse.json();
// → Send wcTransactionObject to wallet via WalletConnect signTransaction
// → User signs in Cashonize, receives MUSD payout
```

## Running Tests

```bash
# Test instant market creation
npx tsx scripts/test-instant-market.ts

# Check wallet balances
npx tsx scripts/check-balance.ts

# Check coordinator UTXOs
npx tsx scripts/check-coordinator-utxos.ts
```

## Network Support

- **chipnet**: Development testnet ✅ Tested
- **mainnet**: Production ⚠️ Not tested

## Dependencies

- `cashscript` ^0.12.0 - Smart contract SDK
- `@bitauth/libauth` ^3.1.0 - Cryptographic primitives

## Changelog

### v2.2.0 (February 6, 2026)
- Atomic lock+submit flow (intent-based order placement)
- Fixed feeType propagation in buildLockBuyOrderTransaction()
- Maker/taker trading fees (0.5% / 1.5%) enforced on-chain

### v2.1.0 (December 28, 2025)
- 🆕 Frontend redemption with WalletConnect user signing
- 🆕 New `prepare-redemption` endpoint for user-signed redemptions
- 🆕 MUSD payout via user's own wallet (Cashonize)

### v2.0.0 (December 21, 2025)
- 🆕 Instant market creation with pre-minted tokens
- 🆕 Cross-book matching for token distribution
- 🆕 Coordinator-based token holding and distribution
- ⚠️ Removed: On-the-fly minting (CashToken limitation)
- ⚠️ Removed: Pending market state
- ⚠️ Removed: MintingOrder covenants (no longer needed)

### v1.0.0 (December 10, 2025)
- ✅ Initial release with on-the-fly minting architecture
- ✅ Market lifecycle working on Chipnet
