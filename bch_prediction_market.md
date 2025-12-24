# Comprehensive Infrastructure Report for a Bitcoin Cash-Based Prediction Market Platform

## Executive Summary
This report provides an in-depth analysis of the infrastructure required to build a decentralized prediction market on the Bitcoin Cash (BCH) blockchain, modeled after Polymarket's hybrid Central Limit Order Book (CLOB) architecture. The platform focuses on sports predictions initially, leveraging BCH's low transaction fees, UTXO model, and tools like CashScript for smart contracts and CashTokens for outcome shares. We emphasize a non-custodial, transparent system where users trade shares representing event probabilities, with automatic settlements via oracles.

The infrastructure encompasses on-chain smart contracts (built with CashScript v0.12.0), off-chain services for efficient matching, oracle integrations for resolution, user interfaces, security measures, and scalability considerations. Equations are included where relevant, such as for probability calculations and trade matching logic. This design adapts Polymarket's use of Gnosis' Conditional Tokens Framework (CTF) to BCH's constraints, prioritizing covenants for enforceable rules without mutable state. Estimated development involves 5-6 core contracts, with off-chain components handling performance-intensive tasks.

## 1. On-Chain Smart Contracts
Smart contracts form the trustless backbone, written in CashScript—a high-level language compiling to BCH's Script VM. Version 0.12.0 introduces improved type inference for function arguments and an updated transaction builder, enabling robust covenant-based logic where outputs enforce spending conditions. Contracts lack mutable state, relying on UTXOs for data persistence. Collateral uses native BCH or wrapped CashTokens for stability.

### 1.1 Market Factory Contract
**Purpose**: Serves as the entry point for deploying new markets, standardizing creation and registration. Similar to Polymarket's factory patterns, it generates unique market instances.

**Key Components**:
- **Parameters**: Event description (bytes), resolution timestamp (int), oracle public key (pubkey), collateral token ID (bytes32).
- **Functions**:
  - `createMarket(bytes eventDesc, int resolutionTime, pubkey oraclePk, bytes32 collateralId) -> bytes32 marketId`: Computes a unique market ID (e.g., hash of inputs), deploys a Market Contract UTXO, and initializes outcome tokens via the Conditional Tokens Contract. Emits an OP_RETURN for off-chain indexing.
- **Logic**: Uses covenants to restrict creation to authorized callers (e.g., platform admin). No gas costs, but limits inputs to prevent bloat.

**Pseudocode in CashScript**:
```
contract MarketFactory(pubkey adminPk) {
    function createMarket(bytes eventDesc, int resolutionTime, pubkey oraclePk, bytes32 collateralId) {
        require(checkSig(tx.signature, adminPk));  // Admin authorization
        bytes32 marketId = sha256(eventDesc + resolutionTime + oraclePk + collateralId);
        // Covenant: Output 0 must be new Market Contract with marketId
        require(tx.outputs[0].lockingBytecode == new Market(marketId, resolutionTime, oraclePk).lockingBytecode);
        // Output 1: OP_RETURN for event emission
        require(tx.outputs[1].opcode == OP_RETURN && tx.outputs[1].data == marketId);
    }
}
```
**Equations**: Market ID computation uses cryptographic hashing for uniqueness: \( \text{marketId} = \text{SHA-256}(\text{eventDesc} \oplus \text{resolutionTime} \oplus \text{oraclePk} \oplus \text{collateralId}) \), where \( \oplus \) denotes concatenation.

**Dependencies**: Calls Conditional Tokens for initial token setup. Deployment: Singleton UTXO funded with minimal BCH.

### 1.2 Market Contract (Per-Market Instance)
**Purpose**: Manages a specific event's lifecycle, from trading enablement to resolution. Adapts Polymarket's market logic, defining outcomes and invoking resolution.

**Key Components**:
- **State**: Stored in UTXO data: marketId, resolutionTime, oraclePk, outcomeTokens[] (YES/NO CashToken IDs).
- **Functions**:
  - `resolve(bytes outcome, bytes oracleSig)`: Verifies signature and sets winning outcome (e.g., 0 for NO, 1 for YES). Triggers redemption in Conditional Tokens.
  - `closeMarket()`: Time-locked; after resolutionTime (via tx.age), prevents new trades.
  - `getOutcomeTokens() -> bytes32[]`: Returns token IDs for querying.

**Logic**: Covenants ensure only the oracle can resolve: `require(checkSig(oracleSig, oraclePk) && tx.time >= resolutionTime)`. For binary markets, outcomes are mutually exclusive.

**Pseudocode**:
```
contract Market(bytes32 marketId, int resolutionTime, pubkey oraclePk) {
    bytes32[2] outcomeTokens;  // YES at [0], NO at [1]
    function resolve(bytes outcome, bytes oracleSig) {
        require(tx.time >= resolutionTime);
        require(checkSig(oracleSig, oraclePk));
        int winningIndex = (outcome == "YES") ? 0 : 1;
        // Covenant: Call ConditionalTokens.redeem with winningIndex
        require(tx.outputs[0].lockingBytecode == ConditionalTokens.redeem(marketId, winningIndex).lockingBytecode);
    }
}
```
**Equations**: Implied probability from share prices: For YES share price \( p \), probability \( P(\text{event}) = p \), as winning shares redeem at 1, losers at 0. Complementary: \( P(\text{NO}) = 1 - p \).

**Dependencies**: Oracle Resolver for disputes; Conditional Tokens for payouts. Instantiated per market via Factory.

### 1.3 Conditional Tokens Contract
**Purpose**: Tokenizes outcomes using CashTokens, mimicking Gnosis CTF where tokens represent conditional claims. Supports minting, merging, splitting, and redeeming.

**Key Components**:
- **Token Structure**: Fungible CashTokens with category IDs per outcome (e.g., marketId + "YES").
- **Functions**:
  - `mint(bytes32 positionId, int amount, int collateral)`: Locks collateral, mints equal YES/NO tokens.
  - `redeem(bytes32 positionId, int amount)`: Post-resolution, burns losers, releases collateral proportional to winners.
  - `merge(bytes32 positionId, int amount)`: Burns equal YES/NO, releases collateral.
  - `split(bytes32 positionId, int amount)`: Inverse of merge.

**Logic**: Enforces balance: Mint requires \( \text{collateral} = amount \times 1 \) (normalized to $1 payout). Redemption: If YES wins, \( \text{payout} = amount \times 1 \); else 0.

**Pseudocode**:
```
contract ConditionalTokens() {
    function mint(bytes32 marketId, int amount, int collateral) {
        require(collateral == amount);  // $1 per share pair
        // Covenant: Output tokens as CashTokens GENESIS for YES/NO
        bytes32 yesId = sha256(marketId + "YES");
        require(tx.outputs[0].category == yesId && tx.outputs[0].amount == amount);
        bytes32 noId = sha256(marketId + "NO");
        require(tx.outputs[1].category == noId && tx.outputs[1].amount == amount);
    }
    function redeem(bytes32 marketId, int winningIndex, int amount) {
        // Assume resolved; burn loser, payout winner
        require(tx.inputs[0].category == (winningIndex == 0 ? yesId : noId) && tx.inputs[0].amount == amount);
        require(tx.outputs[0].value == amount);  // Release collateral
    }
}
```
**Equations**: Payout calculation: \( \text{payout}_w = a \times v \), where \( a \) is amount, \( v = 1 \) for winner, 0 for loser. Liquidity provision: Initial mint creates shares at cost \( c = a \), yielding \( a \) YES + \( a \) NO.

**Dependencies**: Market Contract for resolution signals. Global singleton for all markets.

### 1.4 BuyOrder and SellOrder Covenants
**Purpose**: Trustless limit orders where users lock funds (MUSD or outcome tokens) in covenants that can be filled by anyone or cancelled by the maker.

**Key Components**:
- **BuyOrder**: Locks MUSD in a covenant. Anyone providing correct outcome tokens can fill the order.
- **SellOrder**: Locks outcome tokens in a covenant. Anyone providing MUSD can fill the order.
- **Parameters**: makerPkh, tokenCategory, pricePerShare, makerTokenPkh/makerMusdPkh, musdCategory, coordinatorPkh

**Functions**:
- `fill(int fillAmount)`: Fills the order by providing the required asset. Supports partial fills.
- `atomicFill(int fillAmount, bytes25 counterpartyBytecode)`: For covenant-to-covenant swaps (cross-book matching).
- `cancel(pubkey makerPk, sig makerSig)`: Maker reclaims locked funds with signature.
- `coordinatorCancel(pubkey coordinatorPk, sig coordinatorSig)`: Coordinator can cancel on behalf of maker. Funds always return to maker (enforced by contract). This enables cancellation when wallet-side covenant signing is not supported (e.g., WalletConnect/Cashonize).

**Security**: The `coordinatorCancel` function ensures funds can only be returned to the original maker (enforced in contract), preventing coordinator theft. The coordinator merely facilitates the cancellation transaction.

**Pseudocode**:
```
contract BuyOrder(bytes20 makerPkh, bytes32 tokenCategory, int pricePerShare,
                  bytes20 makerTokenPkh, bytes32 musdCategory, bytes20 coordinatorPkh) {
    function fill(int fillAmount) {
        // Verify tokens provided, calculate MUSD, transfer assets
    }
    function cancel(pubkey makerPk, sig makerSig) {
        require(hash160(makerPk) == makerPkh);
        require(checkSig(makerSig, makerPk));
        // Return MUSD to maker
    }
    function coordinatorCancel(pubkey coordinatorPk, sig coordinatorSig) {
        require(hash160(coordinatorPk) == coordinatorPkh);
        require(checkSig(coordinatorSig, coordinatorPk));
        // Return MUSD to maker (not coordinator!)
        require(tx.outputs[0].lockingBytecode == makerLockingBytecode);
    }
}
```

### 1.5 Trade Proxy/Settlement Contract (Legacy)
**Purpose**: Settles off-chain matched orders on-chain, like Polymarket's proxy for efficient trades. Verifies signatures and executes atomic swaps.

**Key Components**:
- **Orders**: Signed structs: {maker, tokenId, amount, price, nonce}.
- **Functions**:
  - `executeTrade(bytes[] signedOrders, bytes matchData)`: Verifies sigs, transfers tokens/collateral.
  - `cancelOrder(bytes32 orderHash)`: Invalidates nonce.

**Logic**: Atomicity via covenants: All-or-nothing execution. For complementary matches: Buy YES at \( p \) + buy NO at \( 1-p \) mints new shares.

**Pseudocode**:
```
contract TradeProxy() {
    function executeTrade(bytes[] sigs, Order[] orders) {
        for (int i = 0; i < orders.length; i++) {
            require(checkSig(sigs[i], orders[i].makerPk));
        }
        // Covenant: Transfer tokens atomically
        // e.g., If match: tx.outputs include token transfers
    }
}
```
**Equations**: Match condition: For direct trade, \( p_b \geq p_s \) (buy price >= sell price). Complementary: \( p_{YES} + p_{NO} = 1 \).

**Dependencies**: Conditional Tokens for minting during matches.

### 1.6 Oracle Resolver Contract
**Purpose**: Handles outcome verification, adapting UMA-like optimistic oracles for BCH.

**Key Components**:
- **Functions**:
  - `submitOutcome(bytes32 marketId, bytes outcome, bytes sig)`: Submits signed data.
  - `dispute(bytes32 marketId, bytes altOutcome, int bond)`: Challenges with bond; escalates if needed.
  - `finalize(bytes32 marketId)`: After window (e.g., 1 day via block height), confirms.

**Logic**: Multi-oracle: Require k-of-n sigs. Dispute window: \( t_d = \text{currentBlock} + \Delta \), where \( \Delta \) is blocks (~144 for 1 day).

**Pseudocode**:
```
contract OracleResolver(pubkey[] oraclePks) {
    function submitOutcome(bytes32 marketId, bytes outcome, bytes[] sigs) {
        int validSigs = 0;
        for (bytes sig : sigs) if (checkMultiSig(sig, oraclePks)) validSigs++;
        require(validSigs >= oraclePks.length / 2 + 1);  // Majority
    }
}
```
**Equations**: Consensus threshold: \( t = \lfloor n/2 \rfloor + 1 \), where n is oracle count.

**Dependencies**: Market Contract calls this for resolution.

### 1.7 Collateral Token Contract (Optional)
**Purpose**: Wraps BCH into stable tokens if needed.

**Functions**: `deposit(int amount) -> mint`, `withdraw(int amount) -> burn`.

**Logic**: 1:1 peg via covenants.

## 2. Off-Chain Components
**Order Matcher Service**: Node.js app for CLOB: Aggregates orders, matches via price-time priority, submits batches to Trade Proxy. No custody; uses websockets for real-time.

**Relayer**: Submits matched TXs, funded by fees.

**API Layer**: REST/GraphQL for querying markets, using BCH nodes like Fulcrum.

## 3. Oracle Integration
Use oracles.cash for sports data (e.g., APIs like SportsDataIO). Off-chain server polls, signs, submits to Resolver. Decentralize with 3-5 oracles.

## 4. User Interface and Wallets
**Frontend**: React app with CashScript SDK for signing orders. Integrates wallets like Electron Cash.

**Mobile**: iOS/Android apps for on-the-go betting.

## 5. Security and Auditing
**Audits**: Focus on covenants, sig verification. Common pitfalls: Malleability, replay attacks (nonces).

**Best Practices**: Multi-sig oracles, bonded disputes.

## 6. Scalability and Performance
BCH handles ~100 TPS; off-chain matching scales to thousands. Costs: <0.01 BCH per trade.

## 7. Deployment and Maintenance
**Testnet**: BCH testnet for prototyping.
**Mainnet Launch**: Seed liquidity, monitor via explorers.
**Upgrades**: Use v0.12.0 features; plan for future CashScript releases.

This infrastructure enables a robust, Polymarket-like platform on BCH, with potential for expansion beyond sports.