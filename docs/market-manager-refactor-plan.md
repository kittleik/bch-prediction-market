# Refactor Plan: Market Manager Architecture

## Overview

Refactor the Coordinator from a single-wallet, flat architecture to a **multi-tenant Market Manager** architecture where each market has its own isolated wallet and state.

## Terminology

| Term | Definition |
|------|------------|
| **Coordinator** | The service/process that hosts all markets (single Docker container) |
| **Market Manager** | Per-market component: holds wallet, manages tokens, executes operations |
| **Market** | The prediction market data (question, outcome, status, etc.) |

## Current Architecture

```mermaid
graph TB
    subgraph Coordinator["Coordinator Service (port 3002)"]
        MW[Global Wallet<br/>scripts/common.ts]
        MR[marketRegistry<br/>Map&lt;id, StoredMarket&gt;]
        Routes[HTTP Routes]
    end

    Routes --> MW
    Routes --> MR
    MW --> |"holds ALL tokens<br/>for ALL markets"| Electrum
    MR --> MongoDB

    Electrum[(Electrum<br/>chipnet)]
    MongoDB[(MongoDB)]
```

**Problems:**
- Single wallet holds tokens for all markets → UTXO contention
- No isolation between markets
- Can't scale horizontally
- Wallet private key hardcoded in source

## Proposed Architecture

```mermaid
graph TB
    subgraph Coordinator["Coordinator Service (port 3002)"]
        Router[HTTP Router]
        MMR[MarketManagerRegistry<br/>Map&lt;id, MarketManager&gt;]

        subgraph MM1["MarketManager A"]
            W1[Wallet A]
            S1[State A]
        end

        subgraph MM2["MarketManager B"]
            W2[Wallet B]
            S2[State B]
        end

        subgraph MM3["MarketManager C"]
            W3[Wallet C]
            S3[State C]
        end
    end

    Router --> MMR
    MMR --> MM1
    MMR --> MM2
    MMR --> MM3

    MM1 --> Electrum
    MM2 --> Electrum
    MM3 --> Electrum

    MMR --> MongoDB

    Electrum[(Electrum<br/>chipnet)]
    MongoDB[(MongoDB)]
```

**Benefits:**
- Each market has isolated wallet → no UTXO contention
- Clean separation of concerns
- Wallets stored in DB, not hardcoded
- Can scale to thousands of markets
- Could migrate to separate processes later if needed

## Data Flow

### Market Creation

```mermaid
sequenceDiagram
    participant Client
    participant Coordinator
    participant MarketManager
    participant MongoDB
    participant Blockchain

    Client->>Coordinator: POST /markets {question, ...}
    Coordinator->>Coordinator: Generate new wallet
    Coordinator->>MarketManager: new MarketManager(wallet, config)
    MarketManager->>Blockchain: Create genesis TX (mint tokens)
    MarketManager->>MongoDB: Save market + encrypted private key
    Coordinator->>Coordinator: Register in MarketManagerRegistry
    Coordinator->>Client: {marketId, contractAddress, ...}
```

### Trading Operation

```mermaid
sequenceDiagram
    participant Orderbook
    participant Coordinator
    participant MarketManager
    participant Blockchain

    Orderbook->>Coordinator: POST /markets/:id/distribute
    Coordinator->>Coordinator: Get MarketManager by ID
    Coordinator->>MarketManager: distribute(buyer, amount, side)
    MarketManager->>MarketManager: Sign with market's wallet
    MarketManager->>Blockchain: Broadcast TX
    MarketManager->>Coordinator: {txid, success}
    Coordinator->>Orderbook: {txid, success}
```

## Code Changes

### 1. New: `src/coordinator/MarketManager.ts`

```typescript
import { Wallet } from '../../scripts/common.js';
import { MarketFactory } from '../sdk/MarketFactory.js';

export class MarketManager {
  readonly marketId: string;
  readonly wallet: Wallet;
  private factory: MarketFactory;
  private state: MarketState;

  constructor(marketId: string, wallet: Wallet, initialState: MarketState) {
    this.marketId = marketId;
    this.wallet = wallet;
    this.factory = createMarketFactory('chipnet', wallet);
    this.state = initialState;
  }

  // Token operations use this market's wallet
  async distribute(recipient: string, amount: bigint, side: 'yes' | 'no') { ... }
  async resolve(outcome: 'yes' | 'no', oracleSignature: Uint8Array) { ... }
  async redeem(holder: string, amount: bigint) { ... }

  // State accessors
  getCirculatingSupply(): { yes: bigint; no: bigint } { ... }
  getStatus(): MarketStatus { ... }
}
```

### 2. Update: `src/coordinator/state.ts`

```typescript
// Before: Global wallet, flat registry
const marketRegistry = new Map<string, StoredMarket>();

// After: Registry of MarketManagers
const managerRegistry = new Map<string, MarketManager>();

export function getMarketManager(marketId: string): MarketManager | undefined {
  return managerRegistry.get(marketId);
}

export function registerMarketManager(manager: MarketManager): void {
  managerRegistry.set(manager.marketId, manager);
}

export function getAllMarketManagers(): MarketManager[] {
  return Array.from(managerRegistry.values());
}
```

### 3. Update: `src/coordinator/server.ts` - Startup

```typescript
async function loadMarketManagers() {
  const markets = await getAllMarketsFromDb();

  for (const market of markets) {
    // Decrypt wallet from DB (or derive from seed + marketId)
    const wallet = await loadWalletForMarket(market.id);

    const manager = new MarketManager(market.id, wallet, {
      status: market.status,
      yesCirculating: market.yesCirculating,
      noCirculating: market.noCirculating,
      // ...
    });

    registerMarketManager(manager);
  }

  console.log(`Loaded ${markets.length} market managers`);
}
```

### 4. Update: `src/coordinator/routes/markets.ts`

```typescript
// Before: Direct access to global wallet
import { coordinator } from '../../../scripts/common.js';

// After: Get market's manager, use its wallet
marketRoutes.post('/:id/distribute', async (c) => {
  const manager = getMarketManager(c.req.param('id'));
  if (!manager) return c.json({ error: 'Market not found' }, 404);

  const { recipient, amount, side } = await c.req.json();
  const result = await manager.distribute(recipient, BigInt(amount), side);
  return c.json(result);
});
```

### 5. Update: `src/db/index.ts` - Wallet Storage

```typescript
interface MarketDocument {
  // Existing fields...
  id: string;
  question: string;
  status: 'pending' | 'active' | 'resolved';

  // New: encrypted wallet for this market
  encryptedPrivateKey?: string;  // Encrypted with server secret
  publicKeyHash: string;         // For verification
}
```

### 6. Remove: Global wallet from `scripts/common.ts`

```typescript
// Remove these exports (keep for tests only):
// export const coordinator = walletFromHex(COORDINATOR_PRIVATE_KEY);

// Keep wallet utilities:
export { generateWallet, walletFromHex, walletFromPrivateKey };
```

## File Summary

| File | Action | Description |
|------|--------|-------------|
| `src/coordinator/MarketManager.ts` | **Create** | New class encapsulating per-market wallet + operations |
| `src/coordinator/state.ts` | **Update** | Replace `marketRegistry` with `managerRegistry` |
| `src/coordinator/server.ts` | **Update** | Load MarketManagers on startup |
| `src/coordinator/routes/markets.ts` | **Update** | Use MarketManager instead of global wallet |
| `src/coordinator/routes/orders.ts` | **Update** | Use MarketManager for distribution |
| `src/coordinator/routes/redemptions.ts` | **Update** | Use MarketManager for redemptions |
| `src/db/index.ts` | **Update** | Add encrypted wallet storage |
| `scripts/common.ts` | **Update** | Remove global coordinator export |

## Migration Strategy

### Phase 1: Add MarketManager class
- Create `MarketManager.ts` with wallet encapsulation
- Keep existing global wallet working in parallel

### Phase 2: Update routes to use MarketManager
- Refactor routes to get manager by market ID
- Manager delegates to its own wallet

### Phase 3: Update market creation
- Generate new wallet per market
- Store encrypted private key in DB

### Phase 4: Migrate existing markets
- Script to generate wallets for existing markets
- Transfer tokens from old global wallet to new per-market wallets

### Phase 5: Remove global wallet
- Remove `coordinator` export from `scripts/common.ts`
- Update tests to use per-market wallets

## Security Considerations

### Wallet Storage Options

```mermaid
graph LR
    subgraph Option1["Option A: Encrypted in DB"]
        DB1[(MongoDB)] --> |"AES-256-GCM"| Key1[Server Secret<br/>from ENV]
    end

    subgraph Option2["Option B: Derived from Seed"]
        Seed[Master Seed<br/>from ENV] --> |"HD derivation"| Key2[market/0<br/>market/1<br/>market/2]
    end

    subgraph Option3["Option C: External KMS"]
        KMS[AWS KMS<br/>HashiCorp Vault] --> Key3[Per-market keys]
    end
```

**Recommended: Option B (HD derivation)** for simplicity:
- Single master seed in environment variable
- Derive per-market wallet: `m/44'/145'/0'/0/{marketIndex}`
- No need to store private keys in DB
- Deterministic: can recreate wallets from seed + market index

## Verification

1. **Unit tests**: MarketManager operations use correct wallet
2. **Integration test**: Create market, verify tokens minted to market's wallet
3. **Multi-market test**: Create 2 markets, verify isolated token supplies
4. **Load test**: Create 100 markets, verify no UTXO contention
