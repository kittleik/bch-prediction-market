# BCH Prediction Market - SDK

TypeScript SDK for creating and managing prediction markets on Bitcoin Cash.

## Status: ✅ Complete and Working

The SDK implements the full prediction market lifecycle using a **pre-mint architecture**.

## Overview

| Module | Purpose | Status |
|--------|---------|--------|
| `MarketFactory.ts` | Create and manage prediction markets | ✅ Complete |
| `types.ts` | TypeScript interfaces and types | ✅ Complete |

## Quick Start

```typescript
import { createMarketFactory } from './sdk/MarketFactory.js';
import { alice, oracle, bob } from '../scripts/common.js';
import { MarketOutcome } from './sdk/types.js';

// Create factory
const factory = createMarketFactory('chipnet', alice);

// Create a prediction market with pre-minted token supply
const { market } = await factory.createMarket({
  question: 'Will BCH reach $1000 by end of 2025?',
  oraclePk: oracle.publicKey,
  minResolutionBlock: 0,
  initialFunding: 10000n,
  tokenSupply: 1_000_000_000n, // 1 billion tokens each
});

console.log(`Market created: ${market.id}`);
console.log(`Contract: ${market.address}`);
```

## Architecture: Pre-mint Model

**Key Insight:** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time.

### Token Flow

```
┌────────────────────────────────────────────────────────────┐
│ GENESIS: Create fixed supply of YES + NO tokens            │
│                                                            │
│   Pre-genesis TX → Genesis TX → 1B YES + 1B NO tokens     │
│                         ↓                                  │
│              Contract holds all tokens                     │
└────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────┐
│ BUY: User deposits BCH → receives YES + NO token pairs     │
│                                                            │
│   Contract BCH balance increases                           │
│   Contract token supply decreases                          │
│   User receives equal YES + NO tokens                      │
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
│ REDEEM: Winner exchanges tokens for BCH                    │
│                                                            │
│   Submit winning tokens → receive BCH 1:1                  │
│   Losing tokens are worthless                              │
└────────────────────────────────────────────────────────────┘
```

## MarketFactory

### Constructor

```typescript
const factory = new MarketFactory(provider, wallet);
// or use helper:
const factory = createMarketFactory('chipnet', wallet);
```

### Methods

#### `createMarket(params)`

Creates a new prediction market with pre-minted YES/NO token supply.

**Parameters:**
```typescript
interface CreateMarketParams {
  question: string;           // Market question
  oraclePk: Uint8Array;       // Oracle's public key (33 bytes)
  minResolutionBlock: number; // Earliest block for resolution
  initialFunding?: bigint;    // Initial BCH (default: 10000 sats)
  tokenSupply?: bigint;       // Tokens to pre-mint (default: 1B)
}
```

**Returns:** `CreateMarketResult` with market info, genesis txids, and deploy txid.

**What it does:**
1. Creates YES token category with full supply (pre-genesis + genesis tx)
2. Creates NO token category with full supply (pre-genesis + genesis tx)
3. Creates state NFT (mutable, for tracking resolution)
4. Deploys ConditionalTokensMVP contract
5. Funds contract with state NFT + token supplies + initial BCH

#### `buyTokens(market, buyAmount, recipientAddress)`

Buy YES/NO token pairs from the contract's supply.

**Parameters:**
- `market` - Market object from createMarket
- `buyAmount` - Amount of tokens to buy (also BCH deposited)
- `recipientAddress` - Token address to receive YES/NO tokens

**Returns:**
```typescript
{
  txid: string;
  yesAmount: bigint;
  noAmount: bigint;
}
```

**How it works:**
1. User deposits `buyAmount` BCH to contract
2. Contract releases `buyAmount` YES tokens
3. Contract releases `buyAmount` NO tokens
4. User holds both tokens (can sell one on secondary market)

#### `redeemTokens(market, tokenUtxo, redeemAmount, recipientAddress, tokenOwnerWallet)`

Redeem winning tokens for BCH after market resolution.

**Parameters:**
- `market` - Resolved market object
- `tokenUtxo` - UTXO containing winning tokens
- `redeemAmount` - Amount of tokens to redeem
- `recipientAddress` - Address to receive BCH
- `tokenOwnerWallet` - Wallet that owns the tokens (for signing)

**Returns:**
```typescript
{
  txid: string;
  bchReceived: bigint;
}
```

#### `resolveMarket(market, oracleWallet, blockHeight, outcome)`

Resolves a market using oracle signature.

**Parameters:**
- `market` - Market object from createMarket
- `oracleWallet` - Wallet with oracle private key
- `blockHeight` - Block height for resolution
- `outcome` - `MarketOutcome.Yes` (1) or `MarketOutcome.No` (0)

**Returns:** Transaction ID

#### `getMarketState(market)`

Gets current on-chain state of a market.

**Returns:**
```typescript
interface MarketState {
  state: ContractState;  // resolved, outcome, resolutionBlock
  balance: bigint;       // BCH in contract
  yesSupply?: bigint;    // Remaining YES tokens
  noSupply?: bigint;     // Remaining NO tokens
}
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
  tokenSupply: bigint;           // Total supply per token type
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

The SDK handles this automatically in `createTokenCategoryWithSupply()`.

## Example: Full Lifecycle

```typescript
import { createMarketFactory } from './sdk/MarketFactory.js';
import { alice, oracle, bob } from '../scripts/common.js';
import { MarketOutcome } from './sdk/types.js';
import { ElectrumNetworkProvider } from 'cashscript';

async function demo() {
  const provider = new ElectrumNetworkProvider('chipnet');
  const factory = createMarketFactory('chipnet', alice);
  
  // 1. Create market with pre-minted supply
  const { market } = await factory.createMarket({
    question: 'Will ETH flip BTC by 2026?',
    oraclePk: oracle.publicKey,
    minResolutionBlock: 0,
    tokenSupply: 1_000_000_000n,
  });
  console.log(`Market: ${market.id}`);
  
  // 2. Buy tokens (user deposits BCH, receives YES/NO)
  const buyResult = await factory.buyTokens(
    market,
    5000n,            // Buy 5000 token pairs
    bob.tokenAddress, // Bob gets the tokens
  );
  console.log(`Bought: ${buyResult.yesAmount} YES + ${buyResult.noAmount} NO`);
  
  // 3. Resolve market (oracle signs outcome)
  const currentBlock = await provider.getBlockHeight();
  await factory.resolveMarket(
    market,
    oracle,
    currentBlock,
    MarketOutcome.Yes,
  );
  console.log('Resolved: YES wins!');
  
  // 4. Redeem winning tokens (Bob gets BCH)
  const bobTokens = await provider.getUtxos(bob.tokenAddress);
  const yesTokens = bobTokens.find(
    u => u.token?.category === market.yesCategory.categoryHex
  );
  
  if (yesTokens) {
    const redeemResult = await factory.redeemTokens(
      market,
      yesTokens,
      5000n, // Redeem all
      bob.tokenAddress,
      bob, // Bob signs for his tokens
    );
    console.log(`Redeemed: ${redeemResult.bchReceived} sats`);
  }
}

demo().catch(console.error);
```

## Running the Demo

```bash
# Check wallet balance
npx tsx scripts/check-balance.ts

# Run full lifecycle demo (pre-mint architecture)
npx tsx scripts/demo-premint-lifecycle.ts
```

## Network Support

- **chipnet**: `createMarketFactory('chipnet', wallet)` ✅ Tested
- **mainnet**: `createMarketFactory('mainnet', wallet)` ⚠️ Not tested

## Dependencies

- `cashscript` ^0.12.0 - Smart contract SDK
- `@bitauth/libauth` ^1.19.0 - Cryptographic primitives

## Changelog

### v1.0.0 (December 10, 2025)
- ✅ Complete market lifecycle working on Chipnet
- ✅ Pre-mint architecture implemented
- ✅ Buy, resolve, and redeem all working
- 📝 Full documentation

### Known Limitations
- Single coordinator wallet (Alice) required
- No secondary market trading yet
- Fixed outcome types (YES/NO binary)
