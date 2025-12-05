# BCH Prediction Market - Comprehensive Development Plan

## Overview

This plan outlines the development of a decentralized prediction market on Bitcoin Cash, inspired by Polymarket's hybrid CLOB architecture. The platform uses CashScript smart contracts, CashTokens for outcome shares, and off-chain order matching for efficiency.

---

## Phase 1: Foundation & Core Contracts (Weeks 1-4)

### 1.1 Project Setup (Week 1)

**Tasks:**
- [ ] Initialize TypeScript/Node.js project with ESM modules (CashScript is pure ESM)
- [ ] Install dependencies:
  ```bash
  # Core dependencies
  npm install cashscript @bitauth/libauth
  
  # Compiler (global for CLI)
  npm install -g cashc
  
  # Testing
  npm install -D jest @types/jest ts-jest
  ```
- [ ] Set up development environment with CashScript compiler (`cashc`)
- [ ] Configure VS Code with CashScript extension for `.cash` syntax highlighting
- [ ] Create project structure:

```
bch-prediction-market/
├── contracts/              # CashScript .cash source files
│   ├── ConditionalTokens.cash
│   ├── Market.cash
│   ├── TradeProxy.cash
│   └── OracleResolver.cash
├── artifacts/              # Compiled contract artifacts (.json or .ts)
├── src/
│   ├── sdk/               # TypeScript SDK wrappers
│   │   ├── ContractFactory.ts
│   │   └── helpers.ts
│   ├── services/          # Off-chain services
│   │   ├── oracle/
│   │   ├── orderbook/
│   │   └── relayer/
│   ├── api/               # REST/GraphQL API
│   └── types/             # TypeScript types
├── tests/                 # Jest test suites
│   ├── contracts/         # Contract unit tests
│   └── integration/       # E2E tests
├── scripts/               # Deployment & utility scripts
├── frontend/              # React frontend
└── docs/                  # Documentation
```

- [ ] Configure TypeScript for ESM (`"type": "module"` in package.json)
- [ ] Set up MockNetworkProvider testing environment
- [ ] Create helper utilities using libauth

**SDK Setup Pattern (from Repo Report):**
```typescript
// src/sdk/setup.ts
import { 
  Contract, 
  ElectrumNetworkProvider, 
  MockNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  randomUtxo,
  randomToken,
  randomNFT
} from 'cashscript';

// Import artifacts (use .ts format for better type safety)
import marketArtifact from '../artifacts/Market.js';

// Network providers
export const getProvider = (network: 'mainnet' | 'chipnet' | 'mocknet') => {
  switch (network) {
    case 'mainnet':
      return new ElectrumNetworkProvider('mainnet');
    case 'chipnet':
      return new ElectrumNetworkProvider('chipnet');
    case 'mocknet':
      return new MockNetworkProvider();
  }
};

// Contract instantiation
export const createMarketContract = (
  provider: NetworkProvider,
  marketId: Uint8Array,
  oraclePk: Uint8Array,
  minBlock: bigint,
  resolutionTime: bigint
) => {
  return new Contract(
    marketArtifact,
    [marketId, oraclePk, minBlock, resolutionTime],
    { provider }
  );
};
```

**Build Scripts (package.json):**
```json
{
  "scripts": {
    "compile": "cashc contracts/*.cash -o artifacts/ -f ts",
    "compile:json": "cashc contracts/*.cash -o artifacts/ -f json",
    "test": "jest",
    "test:debug": "jest --detectOpenHandles --forceExit"
  }
}
```

**Deliverables:**
- Working development environment with ESM TypeScript
- Project boilerplate with Jest test harness + CashScript Jest extensions
- CI/CD pipeline for contract compilation and testing
- Helper utilities for key generation, address derivation (using libauth)

---

### 1.2 Conditional Tokens Contract (Week 2)

**Purpose:** Tokenize market outcomes using CashTokens - the core primitive for YES/NO shares.

**Design Decisions:**
- Use fungible CashTokens for outcome shares (YES/NO tokens)
- Category ID derived from market ID for uniqueness
- Minting NFT held by contract for token creation authority
- Collateral locked 1:1 with minted share pairs

**Contract Functions:**

```solidity
pragma cashscript ^0.12.0;

// State stored in minting NFT commitment:
// bytes32 marketId

contract ConditionalTokens(bytes32 tokenCategory) {
    // Mint equal YES/NO tokens by locking collateral
    function mint(int collateralAmount) {
        // Verify minting NFT is present at input 0
        require(this.activeInputIndex == 0);
        require(tx.inputs[0].tokenCategory == tokenCategory + 0x02); // minting capability
        
        // Collateral must equal token amount (1:1 ratio)
        int tokensToMint = collateralAmount;
        
        // Output 0: Contract continues with minting NFT + increased token pool
        require(tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode);
        require(tx.outputs[0].tokenCategory == tx.inputs[0].tokenCategory);
        
        // Output 1: YES tokens to user (category derived from market)
        // Output 2: NO tokens to user
        // Implementation details...
    }
    
    // Redeem winning tokens for collateral after resolution
    function redeem(int winningOutcome) {
        // Verify market is resolved
        // Burn losing tokens, release collateral for winners
    }
    
    // Merge equal YES/NO tokens back to collateral
    function merge(int amount) {
        // Burns equal amounts of YES and NO tokens
        // Releases equivalent collateral
    }
}
```

**Key Implementation Details:**
- Use `tx.inputs[i].tokenCategory` for token verification
- Use `tx.outputs[i].tokenAmount` for balance enforcement
- Store market state in NFT commitment field (per covenants guide)
- Protect minting capability - carefully control all outputs

**Tests:**
- [ ] Mint tokens with correct collateral
- [ ] Reject mint with insufficient collateral
- [ ] Redeem winning tokens post-resolution
- [ ] Merge equal YES/NO tokens
- [ ] Prevent unauthorized minting

---

### 1.3 Market Contract (Week 3)

**Purpose:** Manage individual market lifecycle - creation, trading period, resolution.

**Design Decisions:**
- One contract instance per market
- State stored in mutable NFT commitment (up to 40 bytes)
- Oracle uses `datasig` + `checkDataSig()` pattern (like HodlVault example)
- Time-locked functions using `tx.time` (block height) and `this.age` (relative time)

**State Structure (NFT Commitment - 40 bytes max):**
```
bytes4  minBlock         // Earliest block for resolution (prevents old data reuse)
bytes4  resolutionTime   // Block height for scheduled resolution
bytes1  status           // 0=active, 1=resolved, 2=disputed, 3=cancelled
bytes1  winningOutcome   // 0=NO, 1=YES (set after resolution)
bytes30 reserved         // Future use / padding
```

**Contract Functions:**

```solidity
pragma cashscript ^0.12.0;

// Oracle message format (9 bytes): bytes4 blockHeight + bytes4 price + bytes1 outcome
// Price is unused for binary markets but included for consistency with price feeds

contract Market(
    bytes32 marketId,
    pubkey oraclePk,
    int minBlock,        // Minimum block height (prevents stale oracle data)
    int resolutionTime   // Scheduled resolution block
) {
    // Resolve the market with oracle data signature
    function resolve(
        datasig oracleSig,
        bytes oracleMessage
    ) {
        // Parse oracle message: { blockHeight (4), price (4), outcome (1) }
        bytes4 blockHeightBin, bytes5 remaining = oracleMessage.split(4);
        bytes4 priceBin, bytes1 outcome = remaining.split(4);
        
        int blockHeight = int(blockHeightBin);
        
        // Validate timing constraints
        require(blockHeight >= minBlock, "Oracle data too old");
        require(tx.time >= blockHeight, "Block height in future");
        require(tx.time >= resolutionTime, "Too early to resolve");
        
        // Verify oracle signature over the message
        require(checkDataSig(oracleSig, oracleMessage, oraclePk), "Invalid oracle signature");
        
        // Validate outcome is binary (0 or 1)
        require(outcome == 0x00 || outcome == 0x01, "Invalid outcome");
        
        // Debug logging (only in debug mode)
        console.log("Market resolved - outcome:", outcome);
        
        // Covenant: Enforce state update in output NFT commitment
        bytes currentCommitment = tx.inputs[this.activeInputIndex].nftCommitment;
        bytes4 storedMinBlock, bytes36 rest1 = currentCommitment.split(4);
        bytes4 storedResTime, bytes32 rest2 = rest1.split(4);
        bytes1 currentStatus, bytes31 rest3 = rest2.split(1);
        
        // Build new commitment with updated status and outcome
        bytes newCommitment = storedMinBlock + storedResTime + 0x01 + outcome + rest3.split(1)[1];
        
        // Contract must continue at same address with updated state
        require(tx.outputs[0].lockingBytecode == tx.inputs[this.activeInputIndex].lockingBytecode);
        require(tx.outputs[0].nftCommitment == newCommitment);
        
        // Preserve minting capability if present
        require(tx.outputs[0].tokenCategory == tx.inputs[this.activeInputIndex].tokenCategory);
    }
    
    // Emergency pause by admin (before resolution time)
    function emergencyPause(pubkey adminPk, sig adminSig) {
        require(tx.time < resolutionTime, "Resolution time passed");
        require(checkSig(adminSig, adminPk), "Invalid admin signature");
        
        // Update status to cancelled (0x03)
        bytes currentCommitment = tx.inputs[this.activeInputIndex].nftCommitment;
        bytes8 prefix, bytes32 rest = currentCommitment.split(8);
        bytes newCommitment = prefix + 0x03 + rest.split(1)[1];
        
        require(tx.outputs[0].nftCommitment == newCommitment);
        require(tx.outputs[0].lockingBytecode == tx.inputs[this.activeInputIndex].lockingBytecode);
    }
    
    // Allow reading market status (for integration)
    function getStatus() {
        bytes commitment = tx.inputs[this.activeInputIndex].nftCommitment;
        bytes8 prefix, bytes32 rest = commitment.split(8);
        bytes1 status, bytes31 remaining = rest.split(1);
        console.log("Market status:", status);
    }
}
```

**Key Technical Details from Repo Report:**
- `datasig` type is specifically for `checkDataSig()` (different from `sig` for `checkSig()`)
- `.split(n)` returns tuple: `bytes first, bytes second = data.split(n)`
- `console.log()` works in debug mode only, no bytecode impact
- `tx.time` checks block height via OP_CHECKLOCKTIMEVERIFY
- `this.age` checks relative time via OP_CHECKSEQUENCEVERIFY

**Tests:**
- [ ] Create market with valid parameters
- [ ] Reject resolution before resolutionTime (`tx.time < resolutionTime`)
- [ ] Reject stale oracle data (`blockHeight < minBlock`)
- [ ] Accept valid oracle datasig
- [ ] Reject invalid oracle datasig (use `toFailRequireWith`)
- [ ] State correctly updated after resolution
- [ ] Emergency pause works before resolution
- [ ] Emergency pause rejected after resolution

---

### 1.4 Trade Proxy/Settlement Contract (Week 4)

**Purpose:** Atomic settlement of off-chain matched orders on-chain.

**Design Decisions:**
- Verifies signed orders from both parties
- Executes atomic token swaps
- Supports complementary matching (YES + NO = mint new)
- Nonce-based replay protection

**Order Structure:**
```typescript
interface SignedOrder {
    maker: string;          // Maker's public key hash
    marketId: bytes32;
    side: 'YES' | 'NO';
    amount: bigint;
    price: bigint;          // Price in satoshis (0-100 representing 0-100%)
    nonce: bigint;
    expiry: number;
    signature: Uint8Array;
}
```

**Contract Functions:**

```solidity
pragma cashscript ^0.12.0;

contract TradeProxy() {
    // Execute a matched trade between buyer and seller
    function executeTrade(
        pubkey buyerPk,
        sig buyerSig,
        pubkey sellerPk, 
        sig sellerSig,
        bytes32 orderHash,
        int amount,
        int price
    ) {
        // Verify both signatures
        require(checkSig(buyerSig, buyerPk));
        require(checkSig(sellerSig, sellerPk));
        
        // Verify order hash matches transaction data
        // (prevents signature reuse for different trades)
        
        // Covenant: enforce correct token transfers
        // Buyer receives tokens, seller receives BCH
    }
    
    // Execute complementary match (creates new tokens)
    function executeComplementaryMatch(
        pubkey yesBuyerPk,
        sig yesBuyerSig,
        pubkey noBuyerPk,
        sig noBuyerSig,
        int amount
    ) {
        // When YES price + NO price = 1 BCH
        // Mint new token pairs and distribute
    }
}
```

**Tests:**
- [ ] Execute valid trade with matching signatures
- [ ] Reject trade with invalid signature
- [ ] Complementary matching creates new tokens
- [ ] Nonce prevents replay attacks
- [ ] Expired orders rejected

---

## Phase 2: Oracle & Resolution System (Weeks 5-6)

### 2.1 Oracle Resolver Contract (Week 5)

**Purpose:** Decentralized outcome verification with dispute mechanism.

**Design Decisions:**
- Use `datasig` type with `checkDataSig()` for oracle signatures (not regular `sig`)
- Fixed oracle count (3 or 5) since CashScript doesn't support array parameters
- Oracle message format: `bytes8 blockHeight + bytes1 outcome + bytes32 marketId`
- Dispute window via `tx.time` (block height based)

**Contract Functions:**

```solidity
pragma cashscript ^0.12.0;

// Oracle message format (41 bytes):
// bytes8 blockHeight | bytes1 outcome | bytes32 marketId

contract OracleResolver(
    pubkey oracle1Pk,
    pubkey oracle2Pk,
    pubkey oracle3Pk,
    int disputeWindow         // Blocks to wait (e.g., 144 = ~1 day)
) {
    // Resolve with 2-of-3 oracle consensus using checkDataSig
    function resolve(
        bytes oracleMessage,
        datasig oracle1Sig,
        datasig oracle2Sig
    ) {
        // Parse the oracle message
        bytes8 blockHeightBin, bytes remaining = oracleMessage.split(8);
        bytes1 outcome, bytes32 marketId = remaining.split(1);
        
        int blockHeight = int(blockHeightBin);
        
        // Verify block height is not in the future
        require(tx.time >= blockHeight, "Block height in future");
        
        // Verify at least 2 oracle signatures (2-of-3)
        // checkDataSig verifies signature against message + pubkey
        require(checkDataSig(oracle1Sig, oracleMessage, oracle1Pk), "Invalid oracle1 sig");
        require(checkDataSig(oracle2Sig, oracleMessage, oracle2Pk), "Invalid oracle2 sig");
        
        // Log for debugging
        console.log("Resolving market:", marketId, "outcome:", outcome);
        
        // Covenant: Update market state via output constraints
        // Output 0: Market contract with updated NFT commitment
        bytes newCommitment = oracleMessage; // Store resolution data
        require(tx.outputs[0].nftCommitment == newCommitment);
    }
    
    // Alternative: Single oracle with dispute period
    function proposeOutcome(
        bytes oracleMessage,
        datasig oracleSig
    ) {
        // Single oracle proposes, starts dispute window
        require(checkDataSig(oracleSig, oracleMessage, oracle1Pk));
        
        // Store proposal in NFT commitment with timestamp
        bytes8 proposalTime = bytes8(tx.locktime);
        bytes newState = proposalTime + oracleMessage;
        require(tx.outputs[0].nftCommitment == newState);
    }
    
    // Dispute a proposed outcome
    function dispute(
        pubkey disputerPk,
        sig disputerSig,
        int bondAmount
    ) {
        require(checkSig(disputerSig, disputerPk));
        
        // Read current proposal from NFT commitment
        bytes currentState = tx.inputs[this.activeInputIndex].nftCommitment;
        bytes8 proposalTime, bytes proposedOutcome = currentState.split(8);
        
        // Verify within dispute window
        require(tx.time < int(proposalTime) + disputeWindow, "Dispute window closed");
        
        // Verify bond is locked
        require(tx.outputs[0].value >= bondAmount, "Insufficient bond");
        
        // Escalate: require additional oracle signatures
    }
    
    // Finalize after dispute window (no disputes)
    function finalize() {
        // Read proposal from NFT commitment
        bytes currentState = tx.inputs[this.activeInputIndex].nftCommitment;
        bytes8 proposalTime, bytes proposedOutcome = currentState.split(8);
        
        // Verify dispute window has passed
        require(tx.time >= int(proposalTime) + disputeWindow, "Dispute window active");
        
        // Finalize resolution
    }
}
```

**Key Implementation Details:**
- `datasig` is for signing arbitrary data (vs `sig` which signs transactions)
- `checkDataSig(datasig, message, pubkey)` verifies data signatures
- `.split(n)` returns a tuple: `bytes first, bytes rest = data.split(n)`
- Use `console.log()` for debugging (only in debug mode, no bytecode impact)
- Fixed 3-oracle setup avoids array limitation

### 2.2 Oracle Integration Service (Week 6)

**Off-chain Component:**

```typescript
// src/services/oracle/OracleService.ts

interface OracleConfig {
    dataProviders: DataProvider[];  // Sports APIs
    signingKeys: Uint8Array[];
    consensusThreshold: number;
}

class OracleService {
    // Poll sports data APIs for event results
    async fetchEventResult(eventId: string): Promise<EventResult>;
    
    // Sign outcome data
    async signOutcome(marketId: string, outcome: 0 | 1): Promise<SignedOutcome>;
    
    // Submit to blockchain
    async submitResolution(marketId: string, signatures: Signature[]): Promise<TxId>;
    
    // Monitor for disputes
    async watchDisputes(): AsyncGenerator<Dispute>;
}
```

**Data Providers:**
- Primary: SportsDataIO API
- Secondary: ESPN API, TheOddsAPI
- Cross-reference multiple sources for accuracy

---

## Phase 3: Off-Chain Infrastructure (Weeks 7-9)

### 3.1 Order Matching Engine (Week 7)

**Purpose:** High-performance CLOB (Central Limit Order Book) matching.

```typescript
// src/services/orderbook/OrderBook.ts

interface OrderBook {
    marketId: string;
    bids: PriorityQueue<Order>;  // Buy orders (price descending)
    asks: PriorityQueue<Order>;  // Sell orders (price ascending)
}

class OrderMatchingEngine {
    // Add new order to book
    addOrder(order: SignedOrder): MatchResult;
    
    // Match orders using price-time priority
    matchOrders(): Match[];
    
    // Cancel order
    cancelOrder(orderId: string, signature: Signature): boolean;
    
    // Get current orderbook state
    getOrderBook(marketId: string): OrderBookSnapshot;
    
    // Check for complementary matches
    findComplementaryMatches(): ComplementaryMatch[];
}
```

**Matching Logic:**
```
For buy order at price Pb:
  1. Find sell orders where Ps <= Pb
  2. Match at best price (price-time priority)
  3. Execute at midpoint or maker price

For complementary matching:
  If Pyes + Pno >= 1.00:
    Match YES buyer with NO buyer
    Mint new token pairs
    Profit: (Pyes + Pno - 1.00) to protocol
```

### 3.2 Relayer Service (Week 8)

**Purpose:** Submit matched trades to blockchain, manage gas/fees.

```typescript
// src/services/relayer/RelayerService.ts

class RelayerService {
    private provider: ElectrumNetworkProvider;
    private feeWallet: SignatureTemplate;
    
    // Batch and submit matched trades
    async submitTrades(matches: Match[]): Promise<TxId[]>;
    
    // Estimate transaction fees
    estimateFee(match: Match): bigint;
    
    // Monitor pending transactions
    async watchPendingTxs(): AsyncGenerator<TxStatus>;
    
    // Handle failed transactions
    async retryFailed(txId: string): Promise<TxId>;
}
```

### 3.3 API Layer (Week 9)

**REST/GraphQL Endpoints:**

```typescript
// Markets
GET    /api/markets                    // List all markets
GET    /api/markets/:id                // Get market details
POST   /api/markets                    // Create market (admin)
GET    /api/markets/:id/orderbook      // Get orderbook
GET    /api/markets/:id/trades         // Get trade history

// Orders
POST   /api/orders                     // Submit signed order
DELETE /api/orders/:id                 // Cancel order
GET    /api/orders/user/:address       // Get user's orders

// Positions
GET    /api/positions/:address         // Get user's positions
GET    /api/positions/:address/:market // Get position in specific market

// Oracle
GET    /api/oracle/pending             // Pending resolutions
POST   /api/oracle/dispute             // Submit dispute
```

**WebSocket Subscriptions:**
```typescript
// Real-time updates
ws.subscribe('orderbook', marketId)    // Orderbook changes
ws.subscribe('trades', marketId)       // New trades
ws.subscribe('prices', marketId)       // Price updates
ws.subscribe('user', address)          // User's orders/positions
```

---

## Phase 4: Frontend Development (Weeks 10-12)

### 4.1 Core UI Components (Week 10)

**Tech Stack:**
- React 18+ with TypeScript
- CashScript SDK for wallet integration
- TailwindCSS for styling
- Recharts for price charts

**Key Components:**

```
components/
├── markets/
│   ├── MarketCard.tsx          // Market overview card
│   ├── MarketList.tsx          // Filterable market list
│   └── MarketDetail.tsx        // Full market view
├── trading/
│   ├── OrderBook.tsx           // Live orderbook display
│   ├── TradeForm.tsx           // Buy/sell interface
│   ├── PriceChart.tsx          // Historical prices
│   └── PositionManager.tsx     // User's positions
├── wallet/
│   ├── ConnectWallet.tsx       // Wallet connection
│   ├── Balance.tsx             // BCH + token balances
│   └── TransactionHistory.tsx  // User's transactions
└── common/
    ├── Header.tsx
    ├── Footer.tsx
    └── Notifications.tsx
```

### 4.2 Wallet Integration (Week 11)

**Supported Wallets:**
- Electron Cash (desktop)
- Cashonize (web)
- Paytaca (mobile)

**Integration via WalletConnect:**

```typescript
// Using CashScript SDK's WalletConnect support
import { TransactionBuilder, placeholderP2PKHUnlocker } from 'cashscript';

async function createSignedOrder(orderParams: OrderParams) {
    const placeholderUnlocker = placeholderP2PKHUnlocker(userAddress);
    
    const txBuilder = new TransactionBuilder({ provider })
        .addInput(userUtxo, placeholderUnlocker)
        .addOutput({ to: contractAddress, amount: orderParams.amount });
    
    // Generate WalletConnect transaction object
    const wcTxObj = txBuilder.generateWcTransactionObject({
        userPrompt: `Place ${orderParams.side} order for ${orderParams.amount} sats`
    });
    
    // Send to wallet for signing
    const signResult = await walletConnectClient.signTransaction(wcTxObj);
    return signResult;
}
```

### 4.3 Trading Interface (Week 12)

**Features:**
- Real-time orderbook with depth visualization
- One-click trading at market price
- Limit order placement
- Position P&L tracking
- Trade history

---

## Phase 5: Security & Testing (Weeks 13-14)

### 5.1 Smart Contract Security (Week 13)

**Security Checklist:**

- [ ] **Signature verification:** All spending paths require valid signatures
- [ ] **Replay protection:** Nonces prevent order reuse
- [ ] **Integer overflow:** Use bigint, check bounds
- [ ] **Minting capability protection:** All outputs carefully controlled
- [ ] **Time manipulation:** Use block height, not timestamps where critical
- [ ] **Reentrancy:** N/A for UTXO model (atomic transactions)
- [ ] **Oracle manipulation:** Multi-oracle consensus, dispute window

**Testing Strategy (using CashScript Jest Extensions):**

```typescript
// tests/contracts/ConditionalTokens.test.ts
import 'cashscript/jest';  // Enables toLog, toFailRequire, toFailRequireWith
import { 
  Contract, 
  MockNetworkProvider, 
  TransactionBuilder,
  randomUtxo,
  randomToken,
  randomNFT 
} from 'cashscript';
import artifact from '../../artifacts/ConditionalTokens.js';

describe('ConditionalTokens', () => {
    let provider: MockNetworkProvider;
    let contract: Contract;
    const tokenCategory = '0x' + '00'.repeat(32);  // Test category
    
    beforeEach(() => {
        provider = new MockNetworkProvider();
        contract = new Contract(artifact, [tokenCategory], { provider });
    });
    
    describe('mint()', () => {
        it('should mint equal YES/NO tokens for collateral', async () => {
            // Setup: Create UTXO with minting NFT
            const utxo = provider.addUtxo(contract.address, randomUtxo({
                satoshis: 100000n,
                token: {
                    ...randomNFT(),
                    category: tokenCategory,
                    nft: { capability: 'minting', commitment: '' }
                }
            }));
            
            const collateral = 50000n;
            
            // Execute
            const tx = new TransactionBuilder({ provider })
                .addInput(utxo, contract.unlock.mint(collateral))
                .addOutput({ 
                    to: contract.address, 
                    amount: 100000n,
                    token: {
                        category: tokenCategory,
                        amount: 0n,
                        nft: { capability: 'minting', commitment: '' }
                    }
                });
            
            // Assert: Transaction should succeed
            expect(tx).not.toFailRequire();
        });
        
        it('should reject mint without minting capability', async () => {
            // Setup: UTXO without minting NFT
            const utxo = provider.addUtxo(contract.address, randomUtxo({
                satoshis: 100000n
                // No token = no minting capability
            }));
            
            const tx = new TransactionBuilder({ provider })
                .addInput(utxo, contract.unlock.mint(50000n))
                .addOutput({ to: contract.address, amount: 100000n });
            
            // Assert: Should fail with specific error
            expect(tx).toFailRequireWith('missing minting capability');
        });
        
        it('should log minting details in debug mode', async () => {
            const utxo = provider.addUtxo(contract.address, randomUtxo({
                satoshis: 100000n,
                token: {
                    category: tokenCategory,
                    amount: 0n,
                    nft: { capability: 'minting', commitment: '' }
                }
            }));
            
            const tx = new TransactionBuilder({ provider })
                .addInput(utxo, contract.unlock.mint(50000n))
                .addOutput({ to: contract.address, amount: 100000n });
            
            // Assert: Check console.log output from contract
            expect(tx).toLog('Minting tokens: 50000');
        });
    });
    
    describe('redeem()', () => {
        it('should redeem winning tokens after resolution', async () => {
            // Test redemption flow
        });
        
        it('should reject redemption before resolution', async () => {
            // ...
            expect(tx).toFailRequireWith('Market not resolved');
        });
    });
});
```

**Test Utilities:**
```typescript
// tests/helpers.ts
import { randomUtxo, randomToken, randomNFT } from 'cashscript';

// Create a market UTXO with state
export const createMarketUtxo = (status: number, outcome: number) => {
    const commitment = Buffer.alloc(40);
    commitment.writeUInt8(status, 8);   // Status byte
    commitment.writeUInt8(outcome, 9);  // Outcome byte
    
    return randomUtxo({
        satoshis: 10000n,
        token: {
            ...randomNFT(),
            nft: { capability: 'mutable', commitment: commitment.toString('hex') }
        }
    });
};

// Create oracle message
export const createOracleMessage = (
    blockHeight: number,
    price: number,
    outcome: 0 | 1
): Uint8Array => {
    const buffer = Buffer.alloc(9);
    buffer.writeUInt32LE(blockHeight, 0);
    buffer.writeUInt32LE(price, 4);
    buffer.writeUInt8(outcome, 8);
    return new Uint8Array(buffer);
};
```

### 5.2 Integration Testing (Week 14)

**End-to-End Test Scenarios:**

1. **Full Market Lifecycle:**
   - Create market → Place orders → Match trades → Resolve → Redeem

2. **Dispute Flow:**
   - Submit outcome → Dispute → Resolution

3. **Edge Cases:**
   - Expired orders
   - Insufficient balance
   - Concurrent trades
   - Network failures

---

## Phase 6: Deployment & Launch (Weeks 15-16)

### 6.1 Testnet Deployment (Week 15)

**Chipnet (BCH Testnet) Deployment:**

```typescript
// scripts/deploy.ts
import { ElectrumNetworkProvider, Contract, Network } from 'cashscript';

async function deployContracts() {
    const provider = new ElectrumNetworkProvider(Network.CHIPNET);
    
    // Deploy ConditionalTokens
    const conditionalTokens = new Contract(
        conditionalTokensArtifact,
        [tokenCategory],
        { provider }
    );
    
    console.log('ConditionalTokens address:', conditionalTokens.address);
    
    // Fund contract with initial BCH
    // Create genesis transaction for token category
    // ...
}
```

**Testnet Checklist:**
- [ ] All contracts deployed and verified
- [ ] Frontend connected to testnet
- [ ] Test tokens minted
- [ ] Sample markets created
- [ ] Full trading flow tested
- [ ] Oracle integration verified

### 6.2 Mainnet Launch (Week 16)

**Launch Checklist:**
- [ ] Security audit completed
- [ ] Contract addresses published
- [ ] Initial liquidity seeded
- [ ] Monitoring dashboards active
- [ ] Incident response plan ready
- [ ] Documentation complete

**Monitoring:**
- Transaction success rates
- Contract balances
- Oracle response times
- API latency
- User activity metrics

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                        FRONTEND (React)                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │ Market List │  │  Trading UI │  │ Wallet (WalletConnect)  │  │
│  └─────────────┘  └─────────────┘  └─────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     OFF-CHAIN SERVICES                           │
│  ┌──────────────┐  ┌─────────────┐  ┌────────────────────────┐  │
│  │ Order Matcher│  │   Relayer   │  │     REST/WS API        │  │
│  │    (CLOB)    │  │   Service   │  │                        │  │
│  └──────────────┘  └─────────────┘  └────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   BITCOIN CASH BLOCKCHAIN                        │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                    SMART CONTRACTS                          │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌───────────────────────┐ │ │
│  │  │ Conditional │ │   Market    │ │     Trade Proxy       │ │ │
│  │  │   Tokens    │ │  Contract   │ │  (Settlement Layer)   │ │ │
│  │  └─────────────┘ └─────────────┘ └───────────────────────┘ │ │
│  │  ┌─────────────┐ ┌─────────────┐                          │ │
│  │  │   Oracle    │ │   Market    │                          │ │
│  │  │  Resolver   │ │   Factory   │                          │ │
│  │  └─────────────┘ └─────────────┘                          │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                      CASHTOKENS                             │ │
│  │     YES Tokens (Fungible)    │    NO Tokens (Fungible)     │ │
│  │     Market NFTs (State)      │    Receipt NFTs             │ │
│  └────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     ORACLE NETWORK                               │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐   │
│  │ Oracle Node 1│  │ Oracle Node 2│  │  Sports Data APIs    │   │
│  │ (Primary)    │  │ (Secondary)  │  │  (SportsDataIO, etc) │   │
│  └──────────────┘  └──────────────┘  └──────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Key Technical Considerations

### CashScript Type System (from Repo Report)

| Type | Description | Size |
|------|-------------|------|
| `int` | Arbitrary-precision integer (BigInt in SDK) | Variable |
| `bool` | Boolean | 1 byte |
| `string` | UTF-8 string | Variable |
| `bytes` / `bytesN` | Byte array (unbounded or fixed N) | Variable/N |
| `pubkey` | Public key | 33 bytes |
| `sig` | Transaction signature (for `checkSig`) | ~65 bytes |
| `datasig` | Data signature (for `checkDataSig`) | ~65 bytes |

### CashScript Built-in Functions

| Function | Parameters | Returns | Use Case |
|----------|------------|---------|----------|
| `abs(x)` | int | int | Absolute value |
| `min(a, b)` | int, int | int | Minimum |
| `max(a, b)` | int, int | int | Maximum |
| `within(x, min, max)` | int, int, int | bool | Range check |
| `ripemd160(x)` | any | bytes20 | Hash |
| `sha256(x)` | any | bytes32 | Hash |
| `hash160(x)` | any | bytes20 | RIPEMD160(SHA256(x)) |
| `hash256(x)` | any | bytes32 | SHA256(SHA256(x)) |
| `checkSig(s, pk)` | sig, pubkey | bool | Transaction signature |
| `checkMultiSig(sigs, pks)` | sig[], pubkey[] | bool | M-of-N sigs |
| `checkDataSig(s, msg, pk)` | datasig, bytes, pubkey | bool | Oracle data sigs |

### Locking Bytecode Constructors

```solidity
// Create P2PKH output constraint
bytes25 recipientLock = new LockingBytecodeP2PKH(bytes20 pkh);
require(tx.outputs[0].lockingBytecode == recipientLock);

// Create P2SH output constraint (20-byte hash)
bytes23 contractLock = new LockingBytecodeP2SH20(bytes20 scriptHash);

// Create P2SH output constraint (32-byte hash)
bytes35 contractLock32 = new LockingBytecodeP2SH32(bytes32 scriptHash);

// Create OP_RETURN output (for data storage)
bytes opReturn = new LockingBytecodeNullData(bytes[] chunks);
```

### CashScript Limitations & Workarounds

| Limitation | Workaround |
|------------|------------|
| No mutable state | Use NFT commitment field (up to 40 bytes) |
| No loops | Unroll for fixed iterations; move logic off-chain |
| No recursion | Iterative patterns only |
| No floating point | Use integer math (multiply by 10^8 for precision) |
| No array parameters | Use fixed count of individual parameters |
| Script size limits | Split complex logic across multiple contracts |
| 201 opcode limit | Compiler applies 100+ optimizations automatically |

### Compiler & Debugging Tools

**Compilation:**
```bash
# Compile to JSON artifact
cashc contract.cash -o contract.json

# Compile to TypeScript artifact (better type safety)
cashc contract.cash -o contract.ts -f ts

# Show bytecode stats
cashc contract.cash -c -s  # opcount and size
```

**Debugging in Contracts:**
```solidity
// Log values during debug evaluation (no production impact)
console.log("Value:", someVariable);

// Require with error message (debug mode only)
require(condition, "Error message for debugging");
```

**Debugging in SDK:**
```typescript
// Debug transaction locally
const debugResult = transactionBuilder.debug();

// Get VM resource usage
const vmStats = transactionBuilder.getVmResourceUsage(true); // verbose

// Open in Bitauth IDE for visual debugging
const bitauthUri = transactionBuilder.getBitauthUri();
// WARNING: Don't use on mainnet (exposes private keys)
```

### Contract Storage Patterns

**On-chain storage via OP_RETURN (recommended for recoverability):**
```typescript
// Store contract constructor args on-chain during creation
const txBuilder = new TransactionBuilder({ provider })
  .addInput(utxo, unlocker)
  .addOutput({ to: contractAddress, amount: 10000n })
  .addOpReturnOutput([
    '0x50524544',  // "PRED" protocol identifier
    marketId,
    constructorArg1,
    constructorArg2
  ]);
```

This enables recovery of contract details by scanning for the protocol identifier.

### Token Economics

- **Share Pricing:** 0-100 satoshis representing 0-100% probability
- **Collateral:** 100 satoshis = 1 share pair (YES + NO)
- **Redemption:** Winning shares redeem at 100 sats; losing at 0
- **Fees:** 
  - Trading fee: 0.5% of trade value
  - Protocol fee: 0.1% on redemption

### Gas/Fee Estimation

| Operation | Estimated Size | Estimated Fee |
|-----------|---------------|---------------|
| Mint tokens | ~400 bytes | ~400 sats |
| Trade settlement | ~600 bytes | ~600 sats |
| Market resolution | ~500 bytes | ~500 sats |
| Token redemption | ~350 bytes | ~350 sats |

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Oracle manipulation | Multi-oracle consensus + dispute window |
| Smart contract bugs | Extensive testing + security audit |
| Front-running | Off-chain matching; batch settlements |
| Liquidity fragmentation | Market maker incentives |
| Regulatory | Sports focus; non-custodial design |

---

## Success Metrics

**Phase 1-4 (Development):**
- All contracts passing 100% test coverage
- <1 second API response times
- Successful testnet deployment

**Phase 5-6 (Launch):**
- 100+ active markets
- $10k+ daily trading volume
- <0.1% failed transactions
- 99.9% uptime

---

## Next Steps

1. **Immediate:** Set up development environment and project structure
2. **Week 1:** Begin ConditionalTokens contract development
3. **Ongoing:** Weekly progress reviews and plan adjustments

---

## Appendix: Key Insights from CashScript Repo Analysis

Based on analysis of the CashScript GitHub repository, these are the critical implementation details:

### Compiler Pipeline
```
Source (.cash) → ANTLR4 Lexer/Parser → AST → Semantic Analysis → 
Code Generation → Bytecode Optimization (100+ rules) → Artifact
```

### SDK Architecture
- `Contract` class: Instantiates contracts, generates addresses, creates unlockers
- `TransactionBuilder`: Fluent API for building complex transactions
- `SignatureTemplate`: Creates signatures with customizable hash types
- Network providers: Electrum (default), Bitcoin RPC, FullStack.cash, Mock

### Important Patterns from Example Contracts

**HodlVault (Oracle Pattern):**
```solidity
function spend(sig ownerSig, datasig oracleSig, bytes oracleMessage) {
    bytes4 blockHeightBin, bytes4 priceBin = oracleMessage.split(4);
    int blockHeight = int(blockHeightBin);
    int price = int(priceBin);
    
    require(blockHeight >= minBlock);
    require(tx.time >= blockHeight);
    require(checkDataSig(oracleSig, oracleMessage, oraclePk));
    require(checkSig(ownerSig, ownerPk));
}
```

**Mecenas (Covenant Pattern):**
```solidity
function receive() {
    require(this.age >= period);
    
    bytes25 recipientLock = new LockingBytecodeP2PKH(recipient);
    require(tx.outputs[0].lockingBytecode == recipientLock);
    
    int currentValue = tx.inputs[this.activeInputIndex].value;
    // ... enforce output values and change
}
```

### Version Compatibility
- Current: CashScript v0.12.0
- Pragma: `pragma cashscript ^0.12.0;`
- SDK: Pure ESM package (requires `"type": "module"`)

---

*Last Updated: December 2024*
*CashScript Version: ^0.12.0*
*Based on: CashScript GitHub Repository Analysis*

