# Refactor Plan: Market Manager Architecture

## Implementation Status

| Phase | Description | Status | Completed |
|-------|-------------|--------|-----------|
| 1 | Core Infrastructure | ✅ Complete | Jan 2026 |
| 2 | Database Schema Updates | ✅ Complete | Jan 2026 |
| 3 | State Management Migration | ✅ Complete | Jan 2026 |
| 4 | Server Startup Updates | ✅ Complete | Jan 2026 |
| 5 | Binary Market Route Updates | ✅ Complete | Jan 2026 |
| 6 | Linked Market Route Updates | ✅ Complete | Jan 2026 |
| 7 | Migration & Cleanup | ⏳ Partial | - |
| 8 | Bug Fixes (Post-Implementation) | ✅ Complete | Jan 21, 2026 |

### Implementation Summary

**Completed:**
- HD wallet derivation from master seed (`src/coordinator/walletDerivation.ts`)
- Per-market MarketManager class with isolated wallets
- LinkedGroupCoordinator for multi-outcome market coordination
- Database schema with derivation index tracking
- Derivation counter collection for atomic index allocation
- Binary market creation with MarketManager
- Linked market creation with per-submarket wallets
- Cross-book matching using market-specific wallets
- Auto-funding of new market wallets from coordinator BCH
- Frontend integration passing `walletPublicKeyHash` to covenants
- Fresh market price display showing "—" instead of 50%

**Remaining (Phase 7 - Optional):**
- Migration script for existing pre-MarketManager markets
- Token transfer from global wallet to per-market wallets
- Removal of legacy global coordinator (currently kept for backwards compatibility)

### Key Files Created/Modified

| File | Status | Purpose |
|------|--------|---------|
| `src/coordinator/walletDerivation.ts` | ✅ Created | HD derivation utilities |
| `src/coordinator/state.ts` | ✅ Updated | MarketManager registry |
| `src/coordinator/types.ts` | ✅ Updated | Added wallet derivation fields |
| `src/coordinator/server.ts` | ✅ Updated | Load managers on startup |
| `src/coordinator/routes/markets.ts` | ✅ Updated | Use MarketManager for creation |
| `src/coordinator/routes/marketActions.ts` | ✅ Updated | Use per-market wallets |
| `src/coordinator/routes/linkedMarkets.ts` | ✅ Updated | Use LinkedGroupCoordinator |
| `src/db/index.ts` | ✅ Updated | Derivation fields, status param |
| `.env.example` | ✅ Updated | COORDINATOR_MASTER_SEED docs |

---

## Overview

Refactor the Coordinator from a single-wallet, flat architecture to a **multi-tenant Market Manager** architecture where each market has its own isolated wallet and state.

This plan covers both **binary markets** (single YES/NO question) and **multi-outcome markets** (linked groups of binary markets representing mutually exclusive outcomes).

## Terminology

| Term | Definition |
|------|------------|
| **Coordinator** | The service/process that hosts all markets (single Docker container) |
| **Market Manager** | Per-market component: holds wallet, manages tokens, executes operations |
| **Market** | A single binary prediction market (YES/NO question) |
| **Linked Group** | A collection of binary markets representing mutually exclusive outcomes |
| **Submarket** | One binary market within a linked group |
| **Group Coordinator** | Logical coordinator for linked group operations (resolution, status) |

## Current Architecture

```mermaid
graph TB
    subgraph Coordinator["Coordinator Service (port 3002)"]
        MW[Global Wallet<br/>scripts/common.ts]
        MR[marketRegistry<br/>Map&lt;id, StoredMarket&gt;]
        LMR[linkedMarketsRegistry<br/>Map&lt;id, LinkedMarkets&gt;]
        Routes[HTTP Routes]
    end

    Routes --> MW
    Routes --> MR
    Routes --> LMR
    MW --> |"holds ALL tokens<br/>for ALL markets"| Electrum
    MR --> MongoDB
    LMR --> MongoDB

    Electrum[(Electrum<br/>chipnet)]
    MongoDB[(MongoDB)]
```

**Problems:**
- Single wallet holds tokens for all markets → UTXO contention
- No isolation between markets (binary or linked submarkets)
- Linked market submarkets share same wallet → contention within groups
- Can't scale horizontally
- Wallet private key hardcoded in source

## Proposed Architecture

```mermaid
graph TB
    subgraph Coordinator["Coordinator Service (port 3002)"]
        Router[HTTP Router]
        MMR[MarketManagerRegistry<br/>Map&lt;id, MarketManager&gt;]
        LGR[LinkedGroupRegistry<br/>Map&lt;id, LinkedGroupCoordinator&gt;]

        subgraph MM1["MarketManager A<br/>(Binary)"]
            W1[Wallet A]
            S1[State A]
        end

        subgraph LinkedGroup["LinkedGroupCoordinator<br/>(Multi-Outcome)"]
            subgraph MM2["MarketManager B1<br/>(Outcome 1)"]
                W2[Wallet B1]
                S2[State B1]
            end

            subgraph MM3["MarketManager B2<br/>(Outcome 2)"]
                W3[Wallet B2]
                S3[State B2]
            end

            subgraph MM4["MarketManager B3<br/>(Outcome 3)"]
                W4[Wallet B3]
                S4[State B3]
            end
        end
    end

    Router --> MMR
    Router --> LGR
    MMR --> MM1
    MMR --> MM2
    MMR --> MM3
    MMR --> MM4
    LGR --> LinkedGroup

    MM1 --> Electrum
    MM2 --> Electrum
    MM3 --> Electrum
    MM4 --> Electrum

    MMR --> MongoDB
    LGR --> MongoDB

    Electrum[(Electrum<br/>chipnet)]
    MongoDB[(MongoDB)]
```

**Benefits:**
- Each market (binary or submarket) has isolated wallet → no UTXO contention
- Clean separation of concerns
- Wallets stored in DB, not hardcoded
- Can scale to thousands of markets
- Linked markets maintain group coordination while having isolated operations
- Could migrate to separate processes later if needed

---

## Multi-Outcome Markets Architecture

### Design Decision: One MarketManager per Submarket

For linked (multi-outcome) markets, we use **one MarketManager per binary submarket** rather than one wallet per group:

| Approach | Pros | Cons |
|----------|------|------|
| **One wallet per group** | Simpler management, fewer wallets | UTXO contention between submarkets, active market affects others |
| **One wallet per submarket** ✓ | Complete isolation, each scales independently, consistent architecture | More wallets, group operations coordinate across managers |

**Rationale:** The linked market architecture already treats each submarket as an independent binary market with its own token categories and contract. Giving each submarket its own wallet maintains this independence and eliminates all UTXO contention.

### LinkedGroupCoordinator

A lightweight coordinator class manages group-level operations without owning a wallet:

```typescript
export class LinkedGroupCoordinator {
  readonly groupId: string;
  readonly submarketIds: string[];
  readonly outcomeNames: string[];
  readonly oraclePk: string;

  private managers: MarketManager[];  // References, not owned

  constructor(groupId: string, config: LinkedGroupConfig) {
    this.groupId = groupId;
    this.submarketIds = config.submarketIds;
    this.outcomeNames = config.outcomeNames;
    this.oraclePk = config.oraclePk;
  }

  // Attach MarketManagers after they're created
  attachManager(outcomeIndex: number, manager: MarketManager): void {
    this.managers[outcomeIndex] = manager;
  }

  // Group-level operations
  async resolveAll(winningOutcomeIndex: number, oracleSignature: Uint8Array): Promise<ResolutionResult[]> {
    const results: ResolutionResult[] = [];

    for (let i = 0; i < this.managers.length; i++) {
      const isWinner = i === winningOutcomeIndex;
      const outcome = isWinner ? 'yes' : 'no';  // Winner's YES wins, others' NO wins

      const result = await this.managers[i].resolve(outcome, oracleSignature);
      results.push({ marketId: this.submarketIds[i], outcome, ...result });
    }

    return results;
  }

  // Get aggregated status across all submarkets
  getGroupStatus(): LinkedGroupStatus {
    const statuses = this.managers.map(m => m.getStatus());

    if (statuses.every(s => s === 'resolved')) return 'resolved';
    if (statuses.every(s => s === 'active')) return 'active';
    if (statuses.some(s => s === 'active')) return 'partially_active';
    return 'pending';
  }

  // Get combined circulating supplies
  getCirculatingSupplies(): Map<string, { yes: bigint; no: bigint }> {
    const supplies = new Map();
    for (let i = 0; i < this.managers.length; i++) {
      supplies.set(this.outcomeNames[i], this.managers[i].getCirculatingSupply());
    }
    return supplies;
  }
}
```

### HD Derivation Paths

Use a structured HD derivation scheme to generate deterministic wallets:

```
BIP-44 Path Structure:
m / purpose' / coin_type' / account' / change / address_index

Our Structure:
m / 44' / 145' / market_type' / 0 / index

Where:
- 145' = Bitcoin Cash coin type
- market_type' = 0 for binary markets, 1 for linked submarkets
- index = sequential market/submarket index
```

**Binary Markets:**
```
m/44'/145'/0'/0/0  → Binary Market #1
m/44'/145'/0'/0/1  → Binary Market #2
m/44'/145'/0'/0/2  → Binary Market #3
```

**Linked Market Submarkets:**
```
m/44'/145'/1'/0/0  → Linked Group #1, Outcome #1
m/44'/145'/1'/0/1  → Linked Group #1, Outcome #2
m/44'/145'/1'/0/2  → Linked Group #1, Outcome #3
m/44'/145'/1'/0/3  → Linked Group #2, Outcome #1
m/44'/145'/1'/0/4  → Linked Group #2, Outcome #2
```

**Alternative: Hierarchical Group Paths**

For clearer organization (at cost of slightly more complex derivation):

```
m/44'/145'/1'/group_index/outcome_index

m/44'/145'/1'/0/0  → Linked Group #1, Outcome #1
m/44'/145'/1'/0/1  → Linked Group #1, Outcome #2
m/44'/145'/1'/0/2  → Linked Group #1, Outcome #3
m/44'/145'/1'/1/0  → Linked Group #2, Outcome #1
m/44'/145'/1'/1/1  → Linked Group #2, Outcome #2
```

**Recommended: Simple Sequential** (first option) for implementation simplicity. The database tracks which index belongs to which group.

### Database Schema Updates

```typescript
// Existing MarketDocument with new fields
interface MarketDocument {
  id: string;
  question: string;
  status: 'pending' | 'active' | 'resolved';

  // Wallet derivation (NEW)
  walletDerivationIndex: number;      // HD derivation index
  walletDerivationType: 'binary' | 'linked';  // Which account to use
  publicKeyHash: string;              // For verification

  // Linked market fields (existing, now required for linked)
  linkedGroupId?: string;
  linkedOutcomeIndex?: number;
  isPartOfGroup: boolean;
  groupName?: string;
  totalOutcomes?: number;
}

// New: LinkedGroup document
interface LinkedGroupDocument {
  id: string;
  name: string;
  description: string;
  outcomes: string[];                 // Outcome names
  submarketIds: string[];             // Parallel to outcomes
  submarketDerivationIndices: number[]; // HD indices for each submarket
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';

  // Resolution
  winningOutcomeIndex?: number;
  resolvedAt?: string;

  // Metadata
  category?: string;
  subcategory?: string;
  competition?: string;
  resolutionDate?: string;

  createdAt: string;
}

// Derivation counter (NEW)
interface DerivationCounterDocument {
  type: 'binary' | 'linked';
  nextIndex: number;  // Atomically incremented
}
```

---

## Data Flow

### Binary Market Creation

```mermaid
sequenceDiagram
    participant Client
    participant Coordinator
    participant MarketManager
    participant MongoDB
    participant Blockchain

    Client->>Coordinator: POST /markets {question, ...}
    Coordinator->>MongoDB: Get next binary derivation index
    Coordinator->>Coordinator: Derive wallet from seed + index
    Coordinator->>MarketManager: new MarketManager(wallet, config)
    MarketManager->>Blockchain: Create genesis TX (mint tokens)
    MarketManager->>MongoDB: Save market + derivation index
    Coordinator->>Coordinator: Register in MarketManagerRegistry
    Coordinator->>Client: {marketId, contractAddress, ...}
```

### Linked Market Creation

```mermaid
sequenceDiagram
    participant Client
    participant Coordinator
    participant LinkedGroupCoordinator
    participant MarketManager
    participant MongoDB
    participant Blockchain

    Client->>Coordinator: POST /linked-markets {name, outcomes[], ...}
    Coordinator->>MongoDB: Get next N linked derivation indices
    Coordinator->>LinkedGroupCoordinator: new LinkedGroupCoordinator(groupId, config)

    loop For each outcome
        Coordinator->>Coordinator: Derive wallet from seed + index
        Coordinator->>MarketManager: new MarketManager(wallet, submarketConfig)
        MarketManager->>Blockchain: Create YES token genesis TX
        MarketManager->>Blockchain: Create NO token genesis TX
        MarketManager->>Blockchain: Deploy contract
        LinkedGroupCoordinator->>LinkedGroupCoordinator: attachManager(outcomeIndex, manager)
        Coordinator->>Coordinator: Register manager in MarketManagerRegistry
    end

    Coordinator->>MongoDB: Save LinkedGroup + all submarkets
    Coordinator->>Coordinator: Register in LinkedGroupRegistry
    Coordinator->>Client: {groupId, submarketIds[], ...}
```

### Trading Operation (Same for Binary and Linked)

```mermaid
sequenceDiagram
    participant Orderbook
    participant Coordinator
    participant MarketManager
    participant Blockchain

    Orderbook->>Coordinator: POST /markets/:id/distribute
    Coordinator->>Coordinator: Get MarketManager by ID
    Note over Coordinator: Same lookup for binary<br/>or linked submarket
    Coordinator->>MarketManager: distribute(buyer, amount, side)
    MarketManager->>MarketManager: Sign with market's wallet
    MarketManager->>Blockchain: Broadcast TX
    MarketManager->>Coordinator: {txid, success}
    Coordinator->>Orderbook: {txid, success}
```

### Linked Market Resolution

```mermaid
sequenceDiagram
    participant Oracle
    participant Coordinator
    participant LinkedGroupCoordinator
    participant MarketManager
    participant Blockchain
    participant MongoDB

    Oracle->>Coordinator: POST /linked-markets/:id/resolve {winningOutcomeIndex}
    Coordinator->>LinkedGroupCoordinator: Get group coordinator
    Coordinator->>Coordinator: Generate oracle signature

    Coordinator->>LinkedGroupCoordinator: resolveAll(winningIndex, signature)

    loop For each submarket
        LinkedGroupCoordinator->>MarketManager: resolve(outcome, signature)
        Note over MarketManager: outcome = 'yes' for winner<br/>outcome = 'no' for others
        MarketManager->>Blockchain: Call contract.resolve()
        MarketManager->>MarketManager: Update state
    end

    LinkedGroupCoordinator->>Coordinator: ResolutionResult[]
    Coordinator->>MongoDB: Update all submarkets + group status
    Coordinator->>Oracle: {success, resolutionTxids[]}
```

---

## Code Changes

### 1. New: `src/coordinator/MarketManager.ts`

```typescript
import { Wallet, deriveWalletFromSeed } from '../../scripts/common.js';
import { MarketFactory } from '../sdk/MarketFactory.js';

export interface MarketState {
  status: 'pending' | 'active' | 'resolved';
  yesCirculating: bigint;
  noCirculating: bigint;
  outcome?: 'yes' | 'no';
  resolutionTxid?: string;

  // Linked market context (optional)
  linkedGroupId?: string;
  linkedOutcomeIndex?: number;
}

export class MarketManager {
  readonly marketId: string;
  readonly wallet: Wallet;
  readonly derivationIndex: number;
  readonly derivationType: 'binary' | 'linked';

  private factory: MarketFactory;
  private state: MarketState;

  constructor(
    marketId: string,
    wallet: Wallet,
    derivationIndex: number,
    derivationType: 'binary' | 'linked',
    initialState: MarketState
  ) {
    this.marketId = marketId;
    this.wallet = wallet;
    this.derivationIndex = derivationIndex;
    this.derivationType = derivationType;
    this.factory = createMarketFactory('chipnet', wallet);
    this.state = initialState;
  }

  // Token operations use this market's wallet
  async distribute(recipient: string, amount: bigint, side: 'yes' | 'no'): Promise<DistributeResult> {
    // Implementation uses this.wallet for signing
    ...
  }

  async resolve(outcome: 'yes' | 'no', oracleSignature: Uint8Array): Promise<ResolveResult> {
    // Implementation uses this.wallet for signing
    ...
  }

  async redeem(holder: string, amount: bigint): Promise<RedeemResult> {
    // Implementation uses this.wallet for signing
    ...
  }

  // State accessors
  getCirculatingSupply(): { yes: bigint; no: bigint } {
    return { yes: this.state.yesCirculating, no: this.state.noCirculating };
  }

  getStatus(): MarketState['status'] {
    return this.state.status;
  }

  isLinkedSubmarket(): boolean {
    return this.derivationType === 'linked' && !!this.state.linkedGroupId;
  }

  getLinkedContext(): { groupId: string; outcomeIndex: number } | null {
    if (!this.state.linkedGroupId || this.state.linkedOutcomeIndex === undefined) {
      return null;
    }
    return {
      groupId: this.state.linkedGroupId,
      outcomeIndex: this.state.linkedOutcomeIndex
    };
  }
}
```

### 2. New: `src/coordinator/LinkedGroupCoordinator.ts`

```typescript
import { MarketManager } from './MarketManager.js';

export interface LinkedGroupConfig {
  submarketIds: string[];
  outcomeNames: string[];
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  winningOutcomeIndex?: number;

  // Metadata
  name: string;
  description: string;
  category?: string;
  subcategory?: string;
}

export interface ResolutionResult {
  marketId: string;
  outcome: 'yes' | 'no';
  txid: string;
  success: boolean;
}

export class LinkedGroupCoordinator {
  readonly groupId: string;
  readonly submarketIds: string[];
  readonly outcomeNames: string[];
  readonly oraclePk: string;
  readonly minResolutionBlock: number;
  readonly name: string;

  private managers: (MarketManager | null)[];
  private status: 'pending' | 'active' | 'resolved';
  private winningOutcomeIndex?: number;

  constructor(groupId: string, config: LinkedGroupConfig) {
    this.groupId = groupId;
    this.submarketIds = config.submarketIds;
    this.outcomeNames = config.outcomeNames;
    this.oraclePk = config.oraclePk;
    this.minResolutionBlock = config.minResolutionBlock;
    this.name = config.name;
    this.status = config.status;
    this.winningOutcomeIndex = config.winningOutcomeIndex;

    // Initialize with null slots
    this.managers = new Array(config.submarketIds.length).fill(null);
  }

  attachManager(outcomeIndex: number, manager: MarketManager): void {
    if (outcomeIndex < 0 || outcomeIndex >= this.managers.length) {
      throw new Error(`Invalid outcome index: ${outcomeIndex}`);
    }
    if (manager.marketId !== this.submarketIds[outcomeIndex]) {
      throw new Error(`Manager marketId mismatch for outcome ${outcomeIndex}`);
    }
    this.managers[outcomeIndex] = manager;
  }

  getManager(outcomeIndex: number): MarketManager | null {
    return this.managers[outcomeIndex] ?? null;
  }

  getAllManagers(): MarketManager[] {
    return this.managers.filter((m): m is MarketManager => m !== null);
  }

  isFullyAttached(): boolean {
    return this.managers.every(m => m !== null);
  }

  async resolveAll(
    winningOutcomeIndex: number,
    oracleSignature: Uint8Array
  ): Promise<ResolutionResult[]> {
    if (!this.isFullyAttached()) {
      throw new Error('Not all MarketManagers are attached');
    }
    if (this.status === 'resolved') {
      throw new Error('Group already resolved');
    }
    if (winningOutcomeIndex < 0 || winningOutcomeIndex >= this.managers.length) {
      throw new Error(`Invalid winning outcome index: ${winningOutcomeIndex}`);
    }

    const results: ResolutionResult[] = [];

    for (let i = 0; i < this.managers.length; i++) {
      const manager = this.managers[i]!;
      const isWinner = i === winningOutcomeIndex;
      const outcome: 'yes' | 'no' = isWinner ? 'yes' : 'no';

      try {
        const result = await manager.resolve(outcome, oracleSignature);
        results.push({
          marketId: this.submarketIds[i],
          outcome,
          txid: result.txid,
          success: true,
        });
      } catch (error) {
        results.push({
          marketId: this.submarketIds[i],
          outcome,
          txid: '',
          success: false,
        });
        // Continue with other markets - partial resolution is better than none
      }
    }

    this.status = 'resolved';
    this.winningOutcomeIndex = winningOutcomeIndex;

    return results;
  }

  getGroupStatus(): 'pending' | 'active' | 'partially_active' | 'resolved' {
    if (this.status === 'resolved') return 'resolved';

    const attachedManagers = this.getAllManagers();
    if (attachedManagers.length === 0) return 'pending';

    const statuses = attachedManagers.map(m => m.getStatus());

    if (statuses.every(s => s === 'resolved')) return 'resolved';
    if (statuses.every(s => s === 'active')) return 'active';
    if (statuses.some(s => s === 'active')) return 'partially_active';
    return 'pending';
  }

  getCirculatingSupplies(): Map<string, { yes: bigint; no: bigint }> {
    const supplies = new Map<string, { yes: bigint; no: bigint }>();

    for (let i = 0; i < this.managers.length; i++) {
      const manager = this.managers[i];
      if (manager) {
        supplies.set(this.outcomeNames[i], manager.getCirculatingSupply());
      }
    }

    return supplies;
  }

  getWinningOutcomeIndex(): number | undefined {
    return this.winningOutcomeIndex;
  }
}
```

### 3. Update: `src/coordinator/state.ts`

```typescript
import { MarketManager } from './MarketManager.js';
import { LinkedGroupCoordinator } from './LinkedGroupCoordinator.js';

// Registry of all MarketManagers (binary + linked submarkets)
const managerRegistry = new Map<string, MarketManager>();

// Registry of LinkedGroupCoordinators
const linkedGroupRegistry = new Map<string, LinkedGroupCoordinator>();

// MarketManager functions
export function getMarketManager(marketId: string): MarketManager | undefined {
  return managerRegistry.get(marketId);
}

export function registerMarketManager(manager: MarketManager): void {
  managerRegistry.set(manager.marketId, manager);
}

export function getAllMarketManagers(): MarketManager[] {
  return Array.from(managerRegistry.values());
}

// LinkedGroupCoordinator functions
export function getLinkedGroupCoordinator(groupId: string): LinkedGroupCoordinator | undefined {
  return linkedGroupRegistry.get(groupId);
}

export function registerLinkedGroupCoordinator(coordinator: LinkedGroupCoordinator): void {
  linkedGroupRegistry.set(coordinator.groupId, coordinator);
}

export function getAllLinkedGroupCoordinators(): LinkedGroupCoordinator[] {
  return Array.from(linkedGroupRegistry.values());
}

// Get all submarkets for a linked group
export function getSubmarketManagers(groupId: string): MarketManager[] {
  const group = linkedGroupRegistry.get(groupId);
  if (!group) return [];
  return group.getAllManagers();
}
```

### 4. New: `src/coordinator/walletDerivation.ts`

```typescript
import { HDPrivateKey } from '@bitauth/libauth';

const MASTER_SEED_ENV = 'COORDINATOR_MASTER_SEED';

// BIP-44 paths
const BINARY_ACCOUNT = 0;   // m/44'/145'/0'/0/{index}
const LINKED_ACCOUNT = 1;   // m/44'/145'/1'/0/{index}

export interface DerivedWallet {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;
  derivationPath: string;
}

export function deriveWallet(
  type: 'binary' | 'linked',
  index: number
): DerivedWallet {
  const masterSeed = process.env[MASTER_SEED_ENV];
  if (!masterSeed) {
    throw new Error(`${MASTER_SEED_ENV} environment variable not set`);
  }

  const account = type === 'binary' ? BINARY_ACCOUNT : LINKED_ACCOUNT;
  const path = `m/44'/145'/${account}'/0/${index}`;

  // HD derivation implementation
  const hdKey = HDPrivateKey.fromSeed(Buffer.from(masterSeed, 'hex'));
  const derived = hdKey.derivePath(path);

  return {
    privateKey: derived.privateKey,
    publicKey: derived.publicKey,
    address: deriveAddress(derived.publicKey),
    derivationPath: path,
  };
}

// Get next available derivation index (atomically from DB)
export async function getNextDerivationIndex(
  db: Database,
  type: 'binary' | 'linked'
): Promise<number> {
  const result = await db.collection('derivationCounters').findOneAndUpdate(
    { type },
    { $inc: { nextIndex: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return result.nextIndex - 1;  // Return the index we're using
}

// Batch allocation for linked markets
export async function allocateDerivationIndices(
  db: Database,
  type: 'binary' | 'linked',
  count: number
): Promise<number[]> {
  const result = await db.collection('derivationCounters').findOneAndUpdate(
    { type },
    { $inc: { nextIndex: count } },
    { upsert: true, returnDocument: 'after' }
  );

  const lastIndex = result.nextIndex - 1;
  const firstIndex = lastIndex - count + 1;

  return Array.from({ length: count }, (_, i) => firstIndex + i);
}
```

### 5. Update: `src/coordinator/server.ts` - Startup

```typescript
import { deriveWallet } from './walletDerivation.js';
import { MarketManager } from './MarketManager.js';
import { LinkedGroupCoordinator } from './LinkedGroupCoordinator.js';
import {
  registerMarketManager,
  registerLinkedGroupCoordinator,
  getLinkedGroupCoordinator
} from './state.js';

async function loadMarketManagers() {
  // Load all markets (binary and linked submarkets)
  const markets = await getAllMarketsFromDb();

  for (const market of markets) {
    const wallet = deriveWallet(
      market.walletDerivationType,
      market.walletDerivationIndex
    );

    const manager = new MarketManager(
      market.id,
      wallet,
      market.walletDerivationIndex,
      market.walletDerivationType,
      {
        status: market.status,
        yesCirculating: BigInt(market.yesCirculating),
        noCirculating: BigInt(market.noCirculating),
        outcome: market.outcome,
        linkedGroupId: market.linkedGroupId,
        linkedOutcomeIndex: market.linkedOutcomeIndex,
      }
    );

    registerMarketManager(manager);
  }

  console.log(`Loaded ${markets.length} market managers`);
}

async function loadLinkedGroupCoordinators() {
  const linkedGroups = await getAllLinkedGroupsFromDb();

  for (const group of linkedGroups) {
    const coordinator = new LinkedGroupCoordinator(group.id, {
      submarketIds: group.submarketIds,
      outcomeNames: group.outcomes,
      oraclePk: group.oraclePk,
      minResolutionBlock: group.minResolutionBlock,
      status: group.status,
      winningOutcomeIndex: group.winningOutcomeIndex,
      name: group.name,
      description: group.description,
      category: group.category,
      subcategory: group.subcategory,
    });

    // Attach existing MarketManagers
    for (let i = 0; i < group.submarketIds.length; i++) {
      const manager = getMarketManager(group.submarketIds[i]);
      if (manager) {
        coordinator.attachManager(i, manager);
      }
    }

    registerLinkedGroupCoordinator(coordinator);
  }

  console.log(`Loaded ${linkedGroups.length} linked group coordinators`);
}

async function startServer() {
  // Load managers first (they're referenced by coordinators)
  await loadMarketManagers();
  await loadLinkedGroupCoordinators();

  // Start HTTP server
  ...
}
```

### 6. Update: `src/coordinator/routes/markets.ts`

```typescript
import { getMarketManager } from '../state.js';

// Distribution route - works for both binary and linked submarkets
marketRoutes.post('/:id/distribute', async (c) => {
  const manager = getMarketManager(c.req.param('id'));
  if (!manager) {
    return c.json({ error: 'Market not found' }, 404);
  }

  const { recipient, amount, side } = await c.req.json();
  const result = await manager.distribute(recipient, BigInt(amount), side);
  return c.json(result);
});

// Get market info - includes linked context if applicable
marketRoutes.get('/:id', async (c) => {
  const manager = getMarketManager(c.req.param('id'));
  if (!manager) {
    return c.json({ error: 'Market not found' }, 404);
  }

  return c.json({
    marketId: manager.marketId,
    status: manager.getStatus(),
    circulatingSupply: manager.getCirculatingSupply(),
    isLinkedSubmarket: manager.isLinkedSubmarket(),
    linkedContext: manager.getLinkedContext(),
  });
});
```

### 7. Update: `src/coordinator/routes/linkedMarkets.ts`

```typescript
import {
  getLinkedGroupCoordinator,
  registerLinkedGroupCoordinator,
  registerMarketManager,
  getMarketManager
} from '../state.js';
import { LinkedGroupCoordinator } from '../LinkedGroupCoordinator.js';
import { MarketManager } from '../MarketManager.js';
import { deriveWallet, allocateDerivationIndices } from '../walletDerivation.js';

// Create linked market group
linkedMarketRoutes.post('/', async (c) => {
  const { name, description, outcomes, oraclePk, ... } = await c.req.json();

  const groupId = crypto.randomUUID();
  const submarketIds: string[] = [];

  // Allocate derivation indices for all submarkets at once
  const derivationIndices = await allocateDerivationIndices(db, 'linked', outcomes.length);

  // Create LinkedGroupCoordinator first
  const coordinator = new LinkedGroupCoordinator(groupId, {
    submarketIds: [],  // Will be filled in
    outcomeNames: outcomes.map(o => o.name),
    oraclePk,
    minResolutionBlock,
    status: 'pending',
    name,
    description,
  });

  // Create MarketManager for each outcome
  for (let i = 0; i < outcomes.length; i++) {
    const submarketId = crypto.randomUUID();
    submarketIds.push(submarketId);

    const wallet = deriveWallet('linked', derivationIndices[i]);

    const manager = new MarketManager(
      submarketId,
      wallet,
      derivationIndices[i],
      'linked',
      {
        status: 'pending',
        yesCirculating: 0n,
        noCirculating: 0n,
        linkedGroupId: groupId,
        linkedOutcomeIndex: i,
      }
    );

    // If autoActivate, create tokens and deploy contract
    if (autoActivate) {
      await manager.createTokens();
      await manager.deployContract();
      manager.setState({ status: 'active' });
    }

    registerMarketManager(manager);
    coordinator.attachManager(i, manager);
  }

  // Update coordinator with submarketIds
  coordinator.submarketIds = submarketIds;
  registerLinkedGroupCoordinator(coordinator);

  // Save to DB
  await saveLinkedGroup(groupId, coordinator, derivationIndices);

  return c.json({ groupId, submarketIds, ... });
});

// Resolve linked market group
linkedMarketRoutes.post('/:id/resolve', async (c) => {
  const groupId = c.req.param('id');
  const { winningOutcomeIndex } = await c.req.json();

  const coordinator = getLinkedGroupCoordinator(groupId);
  if (!coordinator) {
    return c.json({ error: 'Linked group not found' }, 404);
  }

  // Generate oracle signature
  const oracleSignature = generateOracleSignature(winningOutcomeIndex);

  // Resolve all submarkets
  const results = await coordinator.resolveAll(winningOutcomeIndex, oracleSignature);

  // Update DB
  await updateLinkedGroupResolution(groupId, winningOutcomeIndex, results);

  return c.json({
    success: results.every(r => r.success),
    results
  });
});

// Get linked group status
linkedMarketRoutes.get('/:id', async (c) => {
  const groupId = c.req.param('id');

  const coordinator = getLinkedGroupCoordinator(groupId);
  if (!coordinator) {
    return c.json({ error: 'Linked group not found' }, 404);
  }

  return c.json({
    groupId: coordinator.groupId,
    name: coordinator.name,
    outcomes: coordinator.outcomeNames,
    submarketIds: coordinator.submarketIds,
    status: coordinator.getGroupStatus(),
    circulatingSupplies: Object.fromEntries(coordinator.getCirculatingSupplies()),
    winningOutcomeIndex: coordinator.getWinningOutcomeIndex(),
  });
});
```

---

## File Summary

| File | Action | Description |
|------|--------|-------------|
| `src/coordinator/MarketManager.ts` | **Create** | Per-market wallet + operations class |
| `src/coordinator/LinkedGroupCoordinator.ts` | **Create** | Group-level coordination for linked markets |
| `src/coordinator/walletDerivation.ts` | **Create** | HD wallet derivation utilities |
| `src/coordinator/state.ts` | **Update** | Add managerRegistry + linkedGroupRegistry |
| `src/coordinator/server.ts` | **Update** | Load managers and coordinators on startup |
| `src/coordinator/routes/markets.ts` | **Update** | Use MarketManager for all operations |
| `src/coordinator/routes/linkedMarkets.ts` | **Update** | Use LinkedGroupCoordinator + MarketManagers |
| `src/coordinator/routes/orders.ts` | **Update** | Use MarketManager for distribution |
| `src/coordinator/routes/redemptions.ts` | **Update** | Use MarketManager for redemptions |
| `src/coordinator/routes/marketActions.ts` | **Update** | Use MarketManager for cross-book fills |
| `src/db/index.ts` | **Update** | Add derivation tracking, update schemas |
| `scripts/common.ts` | **Update** | Remove global coordinator, add HD utilities |

---

## Migration Strategy

### Phase 1: Add Core Infrastructure
- Create `MarketManager.ts` class
- Create `LinkedGroupCoordinator.ts` class
- Create `walletDerivation.ts` utilities
- Set up derivation counter collection in DB
- Keep existing global wallet working in parallel

### Phase 2: Update State Management
- Replace `marketRegistry` with `managerRegistry`
- Add `linkedGroupRegistry`
- Update startup to load both registries
- Factory functions to create managers from existing data

### Phase 3: Update Binary Market Routes
- Refactor `/markets` routes to use MarketManager
- Test with new binary markets (using derived wallets)
- Existing markets continue using global wallet

### Phase 4: Update Linked Market Routes
- Refactor `/linked-markets` routes to use LinkedGroupCoordinator
- Each submarket gets its own MarketManager
- Test linked market creation and resolution

### Phase 5: Migrate Existing Markets
- Script to assign derivation indices to existing markets
- For existing binary markets: use sequential indices starting at 0
- For existing linked submarkets: use sequential indices starting at 0
- No token transfer needed - just wallet assignment

### Phase 6: Token Migration
- Fund new per-market wallets with BCH for fees
- Transfer token holdings from global wallet to per-market wallets
- Update market state with new UTXO references

### Phase 7: Remove Global Wallet
- Remove `coordinator` export from `scripts/common.ts`
- Update tests to use derived wallets
- Remove global wallet funding requirement

---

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
- Single master seed in environment variable (`COORDINATOR_MASTER_SEED`)
- Derive per-market wallet using BIP-44 paths
- No need to store private keys in DB
- Deterministic: can recreate wallets from seed + derivation index
- Separate accounts for binary (0) vs linked (1) markets

### Seed Management
- Generate 256-bit random seed: `openssl rand -hex 32`
- Store in environment variable (not in code or config files)
- Back up securely (hardware wallet, encrypted vault)
- Single point of security: protect the seed

### Derivation Index Tracking
- Store derivation index in market document
- Use atomic increment for index allocation
- Index is public information (no security risk if exposed)

---

## Verification

### Unit Tests

1. **MarketManager**: Operations use correct wallet
2. **LinkedGroupCoordinator**: Coordinates submarkets correctly
3. **Wallet derivation**: Deterministic from seed + index

### Integration Tests

1. **Binary market**: Create market, verify tokens minted to derived wallet
2. **Linked market**: Create group, verify each submarket has unique wallet
3. **Resolution**: Resolve linked group, verify all submarkets updated

### Multi-Market Tests

1. **Binary isolation**: Create 2 binary markets, verify isolated token supplies
2. **Linked isolation**: Create linked group, verify submarkets don't share UTXOs
3. **Mixed workload**: Binary + linked markets operating concurrently

### Load Tests

1. **100 binary markets**: Verify no UTXO contention
2. **10 linked groups × 5 outcomes**: Verify isolated operations
3. **Concurrent trading**: Multiple markets trading simultaneously

### Migration Tests

1. **Index assignment**: Existing markets get correct derivation indices
2. **Token transfer**: Holdings moved to per-market wallets
3. **State consistency**: No data loss during migration
