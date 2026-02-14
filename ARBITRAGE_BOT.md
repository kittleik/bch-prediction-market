# BCH Prediction Market - Arbitrage Bot Documentation

This comprehensive guide provides all the information needed to build an arbitrage bot for stabilizing odds across mutually exclusive outcomes in the BCH Prediction Market platform.

---

## Table of Contents

1. [Platform Overview](#1-platform-overview)
2. [Multi-Outcome Market Structure](#2-multi-outcome-market-structure)
3. [Economic Model](#3-economic-model)
   - [Fee Structure and Revenue Models](#31-fee-structure-and-revenue-models)
   - [Scaling Constants](#32-scaling-constants)
   - [Price Representation](#33-price-representation)
   - [BCH Amount Calculation](#34-bch-amount-calculation)
   - [Token Payout at Resolution](#35-token-payout-at-resolution)
   - [Complete Economic Example](#36-complete-economic-example)
4. [Order Book Mechanics](#4-order-book-mechanics)
5. [API Reference](#5-api-reference)
6. [Arbitrage Theory](#6-arbitrage-theory)
7. [Trade Execution](#7-trade-execution)
8. [Transaction Building](#8-transaction-building)
9. [Bot Implementation Strategy](#9-bot-implementation-strategy)
10. [Code Examples](#10-code-examples)
11. [Risk Management](#11-risk-management)
12. [Appendix](#appendix)
13. [References](#references)

---

## 1. Platform Overview

### 1.1 Architecture

The BCH Prediction Market is a decentralized prediction market platform built on Bitcoin Cash with CashTokens. Key architectural components:

```
┌─────────────────────────────────────────────────────────────────┐
│                    BCH Prediction Market                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐       │
│  │  Frontend    │    │  Order Book  │    │  Coordinator │       │
│  │  (React)     │◄──►│  Server      │◄──►│  Server      │       │
│  │              │    │  Port 3003   │    │  Port 3002   │       │
│  └──────────────┘    └──────────────┘    └──────────────┘       │
│         │                   │                    │              │
│         │                   │                    │              │
│         ▼                   ▼                    ▼              │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │                   BCH Network (Chipnet)                 │    │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐      │    │
│  │  │ BuyOrder    │  │ SellOrder   │  │ Conditional │      │    │
│  │  │ Covenants   │  │ Covenants   │  │ Tokens      │      │    │
│  │  └─────────────┘  └─────────────┘  └─────────────┘      │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 1.2 On-the-Fly Minting Model

Markets use an "on-the-fly minting" approach:

1. **Pending State**: Market is registered but no tokens exist
2. **Activation**: First complementary trade triggers token creation
3. **Active State**: Normal trading proceeds with existing token supply

**Key Insight for Arbitrage**: The arbitrage bot primarily operates on **active markets** where tokens already exist and can be traded.

### 1.3 Central Limit Order Book (CLOB)

The platform uses a CLOB model where:
- Orders are matched by price-time priority
- Orders can be **covenant-locked** (trustless, on-chain) or **signature-based** (off-chain)
- Partial fills are supported
- Settlement happens atomically on-chain

### 1.4 Components Relevant for Arbitrage

| Component | Port | Purpose |
|-----------|------|---------|
| Order Book Server | 3003 | REST API + WebSocket for order management |
| Coordinator Server | 3002 | Market activation and token minting |
| MongoDB | 27027 | Order and trade persistence |
| Electrum Server | - | BCH network connectivity |

---

## 2. Multi-Outcome Market Structure

### 2.1 Football Match Example

A football match with three possible outcomes creates **three separate markets**:

```
Football Match: Team A vs Team B
├── Market 1: "Team A Wins" (Home Win)
│   ├── YES Token (Team A wins)
│   └── NO Token (Team A doesn't win)
│
├── Market 2: "Draw"
│   ├── YES Token (Match is a draw)
│   └── NO Token (Match is not a draw)
│
└── Market 3: "Team B Wins" (Away Win)
    ├── YES Token (Team B wins)
    └── NO Token (Team B doesn't win)
```

### 2.2 Probability Relationship

For mutually exclusive and exhaustive outcomes:

```
P(Home Win) + P(Draw) + P(Away Win) = 100%
```

Each market's YES token price implies a probability:

```
P(outcome) ≈ YES_price / $1.00
```

**Example:**
- Home Win YES @ $0.45 → 45% implied probability
- Draw YES @ $0.30 → 30% implied probability
- Away Win YES @ $0.25 → 25% implied probability
- **Total: 100%** ✓ (Correctly priced)

### 2.3 Market Data Structure

Each market has the following structure:

```typescript
interface ActiveMarket {
  id: string;                    // Unique market identifier
  question: string;              // "Will Team A win?"
  oraclePk: Uint8Array;          // Oracle's public key (33 bytes)
  minResolutionBlock: number;    // Minimum block for resolution
  status: 'active';
  yesCategory: TokenCategory;    // YES token category
  noCategory: TokenCategory;     // NO token category
  contract: Contract;            // CashScript contract instance
  address: string;               // Contract BCH address
  tokenAddress: string;          // Contract token address
}

interface TokenCategory {
  categoryId: Uint8Array;        // 32-byte category ID
  categoryHex: string;           // Hex string representation
  genesisTxid: string;           // Genesis transaction ID
}
```

### 2.4 Token Identification

Each token type has a unique category ID (32 bytes) derived from its genesis transaction:

```typescript
// YES token for "Home Win" market
const homeWinYesCategory = "a1b2c3d4..."; // 64 hex chars

// NO token for "Home Win" market  
const homeWinNoCategory = "e5f6g7h8..."; // 64 hex chars
```

**Critical for Arbitrage**: Track all 6 token categories (3 markets × 2 tokens each) to identify trading opportunities.

---

## 3. Economic Model

### 3.1 Fee Structure and Revenue Models

Understanding fee structures is critical for arbitrage profitability calculations. This section examines how prediction markets typically monetize and how fees affect trading strategies.

#### 3.1.1 Industry Fee Models (Polymarket Reference)

Prediction markets have evolved different fee approaches. Polymarket, as the leading platform, provides useful reference points:

**Model A: Fee on Net Winnings (Polymarket International)**

The original international platform charges a percentage only on successful trades:

| Fee Type | Rate | Description |
|----------|------|-------------|
| Trading Fee | 2% on net winnings | Only charged when redeeming winning shares |
| Maker Fee | None | No fee for providing liquidity |
| Taker Fee | None | No fee for removing liquidity |
| Deposit/Withdrawal | None | No platform fees (intermediary fees may apply) |

**Key Characteristics:**
- Fees are only paid by profitable traders
- No penalty for losses or mid-market exits
- Incentivizes participation and risk-taking
- Revenue scales with market success

**Model B: Maker-Taker Fee (Polymarket US / CFTC-Regulated)**

The regulated US exchange uses traditional exchange-style fees:

| Fee Type | Rate | Description |
|----------|------|-------------|
| Trading Fee | Per-trade basis | Applied on order execution |
| Maker Fee | 0% (No Fee) | Reward for providing liquidity |
| Taker Fee | 0.01% (1 basis point) | Fee for removing liquidity |
| Minimum Fee | $0.0001 | Minimum fee per trade |
| Deposit/Withdrawal | None | No platform fees |

**Key Characteristics:**
- Fees paid regardless of trade outcome
- Makers are rewarded with zero fees
- Encourages limit order placement
- Predictable fee structure

#### 3.1.2 Maker vs Taker Classification

Understanding maker/taker roles is essential for fee optimization:

```typescript
/**
 * Maker: Creates liquidity by placing limit orders that are NOT immediately filled
 * - Order goes to the order book
 * - Waits for matching
 * - Often pays lower or zero fees
 * 
 * Taker: Removes liquidity by placing orders that ARE immediately filled
 * - Market orders are always taker orders
 * - Limit orders that cross the spread are taker orders
 * - Pays higher fees
 */

interface OrderClassification {
  type: 'maker' | 'taker';
  feeRate: number;
}

function classifyOrder(
  order: Order,
  orderBook: OrderBook
): OrderClassification {
  if (order.side === OrderSide.Buy) {
    // Buy order: taker if price >= best ask (will fill immediately)
    const bestAsk = orderBook.asks[0]?.price;
    if (bestAsk && order.price >= bestAsk) {
      return { type: 'taker', feeRate: 0.0001 }; // 0.01%
    }
  } else {
    // Sell order: taker if price <= best bid (will fill immediately)
    const bestBid = orderBook.bids[0]?.price;
    if (bestBid && order.price <= bestBid) {
      return { type: 'taker', feeRate: 0.0001 }; // 0.01%
    }
  }
  
  return { type: 'maker', feeRate: 0 }; // 0%
}
```

#### 3.1.3 How Fees Apply During Order Book Initiation

When a new market is created, the order book is initially empty:

1. **Initial Orders**: First traders place limit orders establishing prices
2. **Minting Shares**: Complementary orders (YES @ $0.60 + NO @ $0.40 = $1.00) trigger share creation
3. **No Initiation Fee**: No special fees for market creation or initial minting
4. **Standard Fees Apply**: Once liquidity exists, normal maker/taker fees apply

```
New Market Lifecycle:
┌─────────────────────────────────────────────────────────────────┐
│ 1. Market Created (Empty Order Book)                            │
│    └─ No fees, no liquidity                                     │
│                                                                 │
│ 2. First Limit Orders Placed                                    │
│    └─ All orders are "maker" (no one to match with)             │
│    └─ Zero fees for initial liquidity providers                 │
│                                                                 │
│ 3. Complementary Orders Matched (Minting)                       │
│    └─ YES buyer @ $0.60 + NO buyer @ $0.40                      │
│    └─ Platform mints tokens, distributes to both                │
│    └─ No minting fees (just standard trading fees)              │
│                                                                 │
│ 4. Active Trading                                               │
│    └─ Standard maker/taker fees apply                           │
│    └─ Makers: 0% fee (add liquidity)                            │
│    └─ Takers: 0.01% fee (remove liquidity)                      │
└─────────────────────────────────────────────────────────────────┘
```

#### 3.1.4 BCH Prediction Market Fee Considerations

For the BCH Prediction Market, fee implementation options include:

**Option 1: No Trading Fees (Current Implementation)**
- Lower barrier to entry
- Higher arbitrage profitability
- Revenue from other sources (e.g., market creation fees)

**Option 2: Fee on Winnings**
- Similar to Polymarket International
- Fee calculated at redemption time
- Reduces winning payout by fee percentage

**Option 3: Maker-Taker Fees**
- Implemented in smart contracts
- Fee collected during trade execution
- Requires covenant modifications

```typescript
/**
 * Fee calculation for arbitrage profitability
 * IMPORTANT: Always factor fees into profit calculations
 */
interface FeeStructure {
  makerFee: number;      // 0 = 0%, 0.0001 = 0.01%
  takerFee: number;      // 0.0001 = 0.01%
  redemptionFee: number; // 0.02 = 2% on winnings
}

function calculateNetProfit(
  grossProfit: bigint,
  fees: FeeStructure,
  tradeType: 'maker' | 'taker',
  isWinningPosition: boolean
): bigint {
  // Trading fee
  const tradingFeeRate = tradeType === 'maker' ? fees.makerFee : fees.takerFee;
  const tradingFee = (grossProfit * BigInt(Math.round(tradingFeeRate * 1e8))) / 100_000_000n;
  
  // Redemption fee (only on winnings)
  let redemptionFee = 0n;
  if (isWinningPosition && fees.redemptionFee > 0) {
    redemptionFee = (grossProfit * BigInt(Math.round(fees.redemptionFee * 1e8))) / 100_000_000n;
  }
  
  return grossProfit - tradingFee - redemptionFee;
}
```

#### 3.1.5 Arbitrage Implications of Fee Structures

Different fee models affect arbitrage strategy:

| Fee Model | Arbitrage Impact | Strategy Adjustment |
|-----------|------------------|---------------------|
| No fees | Maximum profitability | Execute all profitable opportunities |
| 2% on winnings | Reduces locked profit | Increase minimum profit threshold by 2% |
| 0.01% taker | Minor impact per trade | Prefer maker orders when possible |
| Combined fees | Cumulative reduction | Calculate break-even carefully |

```typescript
/**
 * Minimum profit threshold accounting for fees
 */
function calculateMinProfitThreshold(
  fees: FeeStructure,
  desiredNetProfit: number
): number {
  // For 2% redemption fee + 0.01% taker fee
  // Need: gross_profit * (1 - 0.02 - 0.0001 * num_trades) >= desired
  // Simplified for 3-leg arbitrage (6 trades worst case):
  const worstCaseFees = fees.redemptionFee + (fees.takerFee * 6);
  return desiredNetProfit / (1 - worstCaseFees);
}

// Example: Want 0.5% net profit with 2% redemption + 0.01% taker
// Min gross profit = 0.5% / (1 - 0.02 - 0.0006) ≈ 0.51%
```

---

### 3.2 Scaling Constants

The platform uses fixed-point arithmetic with the following scales:

```typescript
// Token amounts
const TOKEN_SCALE = 100_000n;     // 100,000 = 1 token/share

// Prices
const PRICE_SCALE = 100_000_000n; // 100,000,000 = $1.00 USD

// BCH conversion (chipnet)
const BCH_PRICE_USD = 500n;       // 1 BCH = $500 USD

// Satoshi scale
const SATS_PER_BCH = 100_000_000n;
```

### 3.3 Price Representation

Prices are stored as bigints representing fractions of $1.00:

```typescript
// Price examples
const price_30_cents = 30_000_000n;  // $0.30
const price_50_cents = 50_000_000n;  // $0.50
const price_70_cents = 70_000_000n;  // $0.70

// Convert price to implied probability
function priceToProb(price: bigint): number {
  return Number(price) / Number(PRICE_SCALE);
}

// Convert implied probability to price
function probToPrice(prob: number): bigint {
  return BigInt(Math.round(prob * Number(PRICE_SCALE)));
}
```

### 3.4 BCH Amount Calculation

To calculate BCH required for a trade:

```typescript
/**
 * Calculate BCH amount for a trade
 * @param tokenAmount - Amount in token units (scaled by TOKEN_SCALE)
 * @param pricePerToken - Price in USD units (scaled by PRICE_SCALE)
 * @returns BCH amount in satoshis
 */
function calculateBchAmount(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // BCH = (tokens × price_usd) / BCH_price_usd
  // In scaled units:
  // BCH_sats = tokenAmount × pricePerToken / (TOKEN_SCALE × BCH_PRICE_USD)
  
  const DIVISOR = TOKEN_SCALE * BCH_PRICE_USD; // 50,000,000
  return (tokenAmount * pricePerToken) / DIVISOR;
}

// Example: Buy 10 tokens at $0.40
const tokens = 10n * TOKEN_SCALE;           // 1,000,000
const price = 40_000_000n;                  // $0.40
const bchSats = calculateBchAmount(tokens, price);
// = (1,000,000 × 40,000,000) / 50,000,000
// = 800,000 sats = 0.008 BCH = $4.00
```

### 3.5 Token Payout at Resolution

When a market resolves:
- **Winning YES tokens**: Redeem for $1.00 worth of BCH each
- **Winning NO tokens**: Redeem for $1.00 worth of BCH each (if NO wins)
- **Losing tokens**: Worth $0.00

```typescript
// Redemption value per token in sats
const REDEMPTION_VALUE_SATS = SATS_PER_BCH / BCH_PRICE_USD; // 200,000 sats per token
```

### 3.6 Complete Economic Example

```
Scenario: Football match markets

Market Prices (before arbitrage):
├── Home Win YES: $0.50 (50%)
├── Draw YES: $0.35 (35%)
└── Away Win YES: $0.20 (20%)
    Total: 105% → Overpriced by 5%

Arbitrage Opportunity:
- Total probability > 100% means selling all YES tokens is profitable
- If you sell $1.00 of each YES token, you collect $1.05
- After resolution, you pay out $1.00 to the winner
- Guaranteed profit: $0.05 (4.76% return)
```

---

## 4. Order Book Mechanics

### 4.1 Order Types

The platform supports two order types:

```typescript
enum OrderSide {
  Sell = 0,  // Sell tokens for BCH
  Buy = 1,   // Buy tokens with BCH
}

enum OrderTokenType {
  YES = 'YES',
  NO = 'NO',
}

enum OrderStatus {
  Open = 'open',
  PartiallyFilled = 'partially_filled',
  Filled = 'filled',
  Cancelled = 'cancelled',
  Expired = 'expired',
}
```

### 4.2 Order Structure

```typescript
interface Order {
  maker: string;              // Creator's token address
  makerPk?: Uint8Array;       // Creator's public key (33 bytes)
  side: OrderSide;            // Buy or sell
  tokenCategory: string;      // Token category hex
  tokenType: OrderTokenType;  // YES or NO
  orderType?: OrderType;      // Limit or Market
  amount: bigint;             // Token amount to trade
  price: bigint;              // Price per token (PRICE_SCALE)
  nonce: bigint;              // Unique order ID
  expiry: bigint;             // Expiration timestamp
  signature?: string;         // Maker's signature
  filledAmount?: bigint;      // Amount filled so far
  status?: OrderStatus;       // Current status
  createdAt?: Date;           // Creation timestamp
}
```

### 4.3 Order Book Structure

Each market has two order books (YES and NO tokens):

```typescript
interface OrderBook {
  tokenType: OrderTokenType;
  bids: Order[];  // Buy orders (highest to lowest price)
  asks: Order[];  // Sell orders (lowest to highest price)
}

interface MarketOrderBook {
  yes: OrderBook;
  no: OrderBook;
  yesBestBid?: bigint;
  yesBestAsk?: bigint;
  noBestBid?: bigint;
  noBestAsk?: bigint;
  impliedProbability?: number;
}
```

### 4.4 Order Book Levels

Aggregated view at each price level:

```typescript
interface OrderBookLevel {
  price: bigint;      // Price at this level
  quantity: bigint;   // Total quantity available
  orderCount: number; // Number of orders
}
```

### 4.5 Order Matching Rules

1. **Price-Time Priority**: Orders are matched by best price first, then earliest time
2. **Crossing Orders**: A buy at $0.60 crosses with a sell at $0.55
3. **Execution Price**: Maker's price (passive order sets the price)
4. **Partial Fills**: Supported for both covenant and signature orders

```typescript
/**
 * Check if two orders can be matched
 */
function canMatchOrders(order1: Order, order2: Order): boolean {
  // Must be same token
  if (order1.tokenCategory !== order2.tokenCategory) return false;
  
  // Must be opposite sides
  if (order1.side === order2.side) return false;
  
  // Both must be active
  const validStatuses = [OrderStatus.Open, OrderStatus.PartiallyFilled];
  if (!validStatuses.includes(order1.status!) || 
      !validStatuses.includes(order2.status!)) return false;
  
  // Determine buy and sell
  const buyOrder = order1.side === OrderSide.Buy ? order1 : order2;
  const sellOrder = order1.side === OrderSide.Sell ? order1 : order2;
  
  // Buy price >= sell price
  return buyOrder.price >= sellOrder.price;
}
```

### 4.6 Covenant-Locked Orders

For trustless execution, orders can lock funds in smart contracts:

```typescript
interface BookOrder extends Order {
  id: string;
  marketId: string;
  // Covenant fields
  lockTxid?: string;         // TX that locked the funds
  lockVout?: number;         // Output index of covenant UTXO
  covenantAddress?: string;  // Smart contract address
  covenantType?: 'buy' | 'sell';
}
```

**BuyOrder Covenant**: Locks BCH, releases it when tokens are provided
**SellOrder Covenant**: Locks tokens, releases them when BCH is provided

---

## 5. API Reference

### 5.1 Server Endpoints

Base URL: `http://localhost:3003`

### 5.2 Market Endpoints

#### GET /markets
List all markets.

```typescript
// Response
{
  markets: [
    {
      id: string;
      contractAddress: string;
      yesCategory: string;
      noCategory: string;
      status: 'pending' | 'active';
      yesBestBid: string | null;   // BigInt as string
      yesBestAsk: string | null;
      noBestBid: string | null;
      noBestAsk: string | null;
      impliedProbability: number | null;
      volume24h: string;
      trades24h: number;
    }
  ]
}
```

#### GET /markets/:id
Get market details with full order book.

```typescript
// Response
{
  id: string;
  status: 'active';
  contractAddress: string;
  yesCategory: string;
  noCategory: string;
  yesOrderBook: {
    bestBid: string | null;
    bestAsk: string | null;
    spread: string | null;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
  noOrderBook: {
    bestBid: string | null;
    bestAsk: string | null;
    spread: string | null;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
  impliedProbability: number | null;
  volume24h: string;
  trades24h: number;
}
```

#### GET /markets/:id/orderbook/:token
Get order book for specific token type.

```typescript
// GET /markets/{marketId}/orderbook/YES?depth=20

// Response
{
  marketId: string;
  tokenType: 'YES' | 'NO';
  status: 'active';
  bestBid: string | null;
  bestAsk: string | null;
  spread: string | null;
  bids: [
    { price: string; quantity: string; orderCount: number }
  ];
  asks: [
    { price: string; quantity: string; orderCount: number }
  ];
  timestamp: string;  // ISO date
}
```

#### GET /markets/:id/price
Get last traded prices.

```typescript
// Response
{
  marketId: string;
  status: 'active';
  yesPrice: number | null;  // Last trade price (0-1 scale)
  noPrice: number | null;
  yesCategory: string;
  noCategory: string;
  contractAddress: string;
  activatedAt: number;
}
```

#### GET /markets/:id/fillable
Get covenant-locked orders ready to fill.

```typescript
// Response
{
  marketId: string;
  fillableOrders: [
    {
      orderId: string;
      marketId: string;
      tokenType: 'YES' | 'NO';
      side: 'buy' | 'sell';
      amount: string;
      filledAmount: string;
      remainingAmount: string;
      price: string;
      maker: string;
      covenantAddress: string;
      covenantType: 'buy' | 'sell';
      lockTxid: string;
      lockVout: number;
      createdAt: number;
    }
  ];
  count: number;
}
```

### 5.3 Order Endpoints

#### POST /orders
Submit a new order.

```typescript
// Request
{
  marketId: string;
  side: 0 | 1;              // 0=Sell, 1=Buy
  tokenType: 'YES' | 'NO';
  amount: string;           // BigInt as string
  price: string;            // BigInt as string
  expiry: number;           // Block height
  nonce: string;            // BigInt as string
  makerPk: string;          // Hex public key
  maker: string;            // Token address
  signature: string;        // Hex signature
  // Optional covenant fields
  lockTxid?: string;
  lockVout?: number;
  covenantAddress?: string;
}

// Response
{
  orderId: string;
  status: 'open' | 'partially_filled' | 'filled';
  matches?: [
    {
      id: string;
      fillAmount: string;
      bchAmount: string;
      expiresAt: string;
    }
  ]
}
```

#### GET /orders/:id
Get order status.

```typescript
// Response
{
  id: string;
  marketId: string;
  maker: string;
  side: 0 | 1;
  tokenType: 'YES' | 'NO';
  amount: string;
  price: string;
  filledAmount: string;
  remainingAmount: string;
  status: string;
  createdAt: string;
}
```

#### DELETE /orders/:id
Cancel an order.

```typescript
// Response
{
  success: boolean;
  orderId: string;
  status: 'cancelled';
}
```

#### POST /orders/:id/fill
Record a covenant fill (after on-chain execution).

```typescript
// Request
{
  fillAmount: string;
  bchAmount: string;
  taker: string;
  txid: string;
}

// Response
{
  success: boolean;
  orderId: string;
  fillAmount: string;
  bchAmount: string;
  txid: string;
  newStatus: 'partial' | 'filled';
  remainingAmount: string;
  fullyFilled: boolean;
}
```

### 5.4 Trade Endpoints

#### GET /trades
Get recent trades.

```typescript
// GET /trades?marketId={id}&limit=50

// Response
{
  trades: [
    {
      id: string;
      marketId: string;
      tokenType: 'YES' | 'NO';
      price: string;
      amount: string;
      bchAmount: string;
      txid: string | null;
      timestamp: string;
    }
  ]
}
```

### 5.5 Health Check

#### GET /health
Server health status.

```typescript
// Response
{
  status: 'ok';
  architecture: 'on-the-fly-minting';
  markets: {
    pending: number;
    active: number;
    total: number;
  };
  pendingMatches: number;
  timestamp: string;
}
```

### 5.6 WebSocket API

Connect to: `ws://localhost:3003/ws`

#### Subscribe Message
```json
{
  "type": "subscribe",
  "payload": {
    "marketId": "market-123",
    "channels": ["orderbook", "trades", "orders"],
    "userAddress": "bchtest:qz..."
  }
}
```

#### Order Book Update Event
```json
{
  "type": "orderbook:update",
  "payload": {
    "marketId": "market-123",
    "tokenType": "YES",
    "bids": [{ "price": "50000000", "quantity": "1000000", "orderCount": 2 }],
    "asks": [{ "price": "55000000", "quantity": "500000", "orderCount": 1 }]
  }
}
```

#### Trade Executed Event
```json
{
  "type": "trade:executed",
  "payload": {
    "id": "trade-456",
    "marketId": "market-123",
    "tokenType": "YES",
    "price": "52000000",
    "amount": "100000",
    "bchAmount": "10400",
    "txid": "abc123...",
    "timestamp": "2024-01-15T12:00:00Z"
  }
}
```

### 5.7 BigInt Serialization

All BigInt values are serialized as strings in JSON:

```typescript
// Conversion helpers
function bigIntToString(value: bigint): string {
  return value.toString();
}

function stringToBigInt(value: string): bigint {
  return BigInt(value);
}
```

---

## 6. Arbitrage Theory

### 6.1 Dutch Book Detection

A **Dutch Book** exists when the sum of implied probabilities deviates from 100%:

```typescript
interface MarketPrices {
  marketId: string;
  yesPrice: bigint;   // YES token best ask
  noPrice: bigint;    // NO token best ask (for completeness)
}

/**
 * Calculate total implied probability across outcomes
 */
function calculateTotalProb(markets: MarketPrices[]): number {
  let total = 0;
  for (const market of markets) {
    // YES price approximates probability
    total += Number(market.yesPrice) / Number(PRICE_SCALE);
  }
  return total;
}
```

### 6.2 Arbitrage Opportunity Types

#### Type 1: Overpriced Market (Total > 100%)
When the sum of all YES prices exceeds $1.00, **sell all YES tokens**.

```
Example:
- Home YES ask: $0.50
- Draw YES ask: $0.35
- Away YES ask: $0.20
Total: $1.05 (105%)

Strategy: SELL all three YES tokens
- Collect: $1.05 per unit
- Pay at resolution: $1.00 to winner
- Profit: $0.05 (4.76%)
```

#### Type 2: Underpriced Market (Total < 100%)
When the sum of all YES prices is less than $1.00, **buy all YES tokens**.

```
Example:
- Home YES ask: $0.40
- Draw YES ask: $0.25
- Away YES ask: $0.30
Total: $0.95 (95%)

Strategy: BUY all three YES tokens
- Pay: $0.95 per unit
- Receive at resolution: $1.00 from winner
- Profit: $0.05 (5.26%)
```

#### Type 3: YES/NO Mispricing
Within a single market, YES + NO should equal $1.00.

```
Example:
- Home YES ask: $0.55
- Home NO bid: $0.50

The YES seller is willing to sell at $0.55
The NO buyer is willing to buy at $0.50
If you SELL YES at $0.55 and SELL NO at $0.50, you collect $1.05
(But this is equivalent to betting NO, which contradicts selling NO)

Actually, the correct arbitrage is:
- Home YES bid: $0.45
- Home NO ask: $0.50
Total: $0.95 < $1.00

BUY both YES and NO at $0.95, guaranteed $1.00 payout
```

### 6.3 Arbitrage Detection Algorithm

```typescript
interface ArbitrageOpportunity {
  type: 'overpriced' | 'underpriced' | 'yes_no_mispricing';
  markets: string[];           // Market IDs involved
  totalProb: number;           // Sum of probabilities
  expectedProfit: number;      // Per unit profit in USD
  profitPercent: number;       // Percentage profit
  trades: TradeInstruction[];  // Instructions to execute
}

interface TradeInstruction {
  marketId: string;
  tokenType: 'YES' | 'NO';
  side: 'BUY' | 'SELL';
  amount: bigint;
  maxPrice: bigint;  // For buys
  minPrice: bigint;  // For sells
}

/**
 * Detect arbitrage opportunities across related markets
 */
function detectArbitrage(
  markets: Map<string, MarketOrderBook>,
  minProfitPercent: number = 0.5
): ArbitrageOpportunity[] {
  const opportunities: ArbitrageOpportunity[] = [];
  
  // Group markets by event (e.g., same football match)
  const eventGroups = groupMarketsByEvent(markets);
  
  for (const [eventId, eventMarkets] of eventGroups) {
    // Calculate total implied probability from best asks
    let totalAskProb = 0;
    let totalBidProb = 0;
    
    for (const [marketId, orderBook] of eventMarkets) {
      // YES best ask = cost to buy YES
      if (orderBook.yesBestAsk) {
        totalAskProb += Number(orderBook.yesBestAsk) / Number(PRICE_SCALE);
      }
      // YES best bid = revenue from selling YES
      if (orderBook.yesBestBid) {
        totalBidProb += Number(orderBook.yesBestBid) / Number(PRICE_SCALE);
      }
    }
    
    // Type 1: Overpriced (sell all YES)
    if (totalBidProb > 1.0 + minProfitPercent / 100) {
      const profit = totalBidProb - 1.0;
      opportunities.push({
        type: 'overpriced',
        markets: Array.from(eventMarkets.keys()),
        totalProb: totalBidProb,
        expectedProfit: profit,
        profitPercent: profit * 100,
        trades: Array.from(eventMarkets.entries()).map(([id, ob]) => ({
          marketId: id,
          tokenType: 'YES' as const,
          side: 'SELL' as const,
          amount: calculateOptimalSize(ob),
          maxPrice: 0n,
          minPrice: ob.yesBestBid!,
        })),
      });
    }
    
    // Type 2: Underpriced (buy all YES)
    if (totalAskProb < 1.0 - minProfitPercent / 100) {
      const profit = 1.0 - totalAskProb;
      opportunities.push({
        type: 'underpriced',
        markets: Array.from(eventMarkets.keys()),
        totalProb: totalAskProb,
        expectedProfit: profit,
        profitPercent: (profit / totalAskProb) * 100,
        trades: Array.from(eventMarkets.entries()).map(([id, ob]) => ({
          marketId: id,
          tokenType: 'YES' as const,
          side: 'BUY' as const,
          amount: calculateOptimalSize(ob),
          maxPrice: ob.yesBestAsk!,
          minPrice: 0n,
        })),
      });
    }
  }
  
  return opportunities;
}
```

### 6.4 Liquidity Constraints

Available arbitrage size is limited by order book depth:

```typescript
/**
 * Calculate maximum arbitrage size given order book depths
 */
function calculateMaxArbitrageSize(
  orderBooks: MarketOrderBook[],
  opportunity: ArbitrageOpportunity
): bigint {
  let minAvailable = BigInt(Number.MAX_SAFE_INTEGER);
  
  for (let i = 0; i < orderBooks.length; i++) {
    const ob = orderBooks[i];
    const trade = opportunity.trades[i];
    
    if (trade.side === 'BUY') {
      // Sum available quantity at acceptable prices
      let available = 0n;
      for (const level of ob.yes.asks) {
        if (level.price <= trade.maxPrice) {
          available += level.quantity;
        }
      }
      if (available < minAvailable) minAvailable = available;
    } else {
      // Sum available bid depth
      let available = 0n;
      for (const level of ob.yes.bids) {
        if (level.price >= trade.minPrice) {
          available += level.quantity;
        }
      }
      if (available < minAvailable) minAvailable = available;
    }
  }
  
  return minAvailable;
}
```

### 6.5 Slippage Calculation

```typescript
/**
 * Calculate average execution price given size
 */
function calculateAvgPrice(
  levels: OrderBookLevel[],
  size: bigint,
  side: 'BUY' | 'SELL'
): bigint {
  let remaining = size;
  let totalCost = 0n;
  
  for (const level of levels) {
    const fillAtLevel = remaining < level.quantity ? remaining : level.quantity;
    totalCost += fillAtLevel * level.price;
    remaining -= fillAtLevel;
    
    if (remaining <= 0n) break;
  }
  
  if (remaining > 0n) {
    throw new Error('Insufficient liquidity');
  }
  
  return totalCost / size;
}

/**
 * Calculate profit after slippage
 */
function calculateNetProfit(
  opportunity: ArbitrageOpportunity,
  orderBooks: MarketOrderBook[],
  size: bigint
): { grossProfit: bigint; fees: bigint; netProfit: bigint } {
  let totalCost = 0n;
  let totalRevenue = 0n;
  
  for (let i = 0; i < orderBooks.length; i++) {
    const ob = orderBooks[i];
    const trade = opportunity.trades[i];
    
    if (trade.side === 'BUY') {
      const avgPrice = calculateAvgPrice(ob.yes.asks, size, 'BUY');
      totalCost += size * avgPrice / PRICE_SCALE;
    } else {
      const avgPrice = calculateAvgPrice(ob.yes.bids, size, 'SELL');
      totalRevenue += size * avgPrice / PRICE_SCALE;
    }
  }
  
  // Guaranteed payout of $1 per unit at resolution
  const guaranteedPayout = size * PRICE_SCALE / TOKEN_SCALE;
  
  let grossProfit: bigint;
  if (opportunity.type === 'overpriced') {
    // Sell all YES: collect revenue now, pay $1 at resolution
    grossProfit = totalRevenue - guaranteedPayout;
  } else {
    // Buy all YES: pay cost now, receive $1 at resolution
    grossProfit = guaranteedPayout - totalCost;
  }
  
  // Estimate fees (transaction fees)
  const fees = estimateFees(opportunity.trades.length);
  
  return {
    grossProfit,
    fees,
    netProfit: grossProfit - fees,
  };
}
```

---

## 7. Trade Execution

### 7.1 Execution Methods

The platform supports two execution methods:

#### Method 1: Covenant-Locked Orders (Trustless)
```
1. Create order → Lock funds in covenant
2. Submit order to order book
3. Wait for matching
4. Anyone can fill by providing counterparty
```

#### Method 2: Direct Fill of Existing Covenants
```
1. Query fillable orders
2. Select order to fill
3. Build fill transaction
4. Broadcast and confirm
5. Report fill to order book server
```

### 7.2 Filling Buy Orders (Sell Tokens)

When you have tokens and want to sell them to an existing buy order:

```typescript
/**
 * Fill a buy order by providing tokens
 * 
 * BuyOrder covenant structure:
 * - Input 0: Covenant (BCH locked)
 * - Input 1: Your tokens
 * 
 * Full fill outputs:
 * - Output 0: Tokens to maker
 * - Output 1: BCH to you (filler)
 * 
 * Partial fill outputs:
 * - Output 0: Covenant continues
 * - Output 1: Tokens to maker
 * - Output 2: BCH to you
 */

interface FillBuyOrderParams {
  covenantUtxo: Utxo;        // The locked BCH
  contract: Contract;         // BuyOrder contract instance
  fillAmount: bigint;         // Tokens to provide
  tokenUtxo: Utxo;           // Your token UTXO
  fillerWallet: Wallet;       // Your wallet
  makerTokenAddress: string;  // Where maker wants tokens
}
```

### 7.3 Filling Sell Orders (Buy Tokens)

When you have BCH and want to buy tokens from an existing sell order:

```typescript
/**
 * Fill a sell order by providing BCH
 * 
 * SellOrder covenant structure:
 * - Input 0: Covenant (tokens locked)
 * - Input 1: Your BCH
 * 
 * Full fill outputs:
 * - Output 0: BCH to maker
 * - Output 1: Tokens to you (filler)
 * 
 * Partial fill outputs:
 * - Output 0: Covenant continues
 * - Output 1: BCH to maker
 * - Output 2: Tokens to you
 */

interface FillSellOrderParams {
  covenantUtxo: Utxo;        // The locked tokens
  contract: Contract;         // SellOrder contract instance
  fillAmount: bigint;         // Tokens to buy
  bchUtxo: Utxo;             // Your BCH UTXO
  fillerWallet: Wallet;       // Your wallet
  makerBchAddress: string;    // Where maker wants BCH
}
```

### 7.4 Atomic Multi-Market Execution

For arbitrage, you need to execute across multiple markets atomically:

```typescript
/**
 * Execute arbitrage trade across all markets
 * 
 * Strategy: Build separate transactions for each market,
 * then broadcast all at once (or in quick succession)
 * 
 * Note: True atomicity would require a custom smart contract
 * that handles all trades in a single transaction.
 */
async function executeArbitrage(
  opportunity: ArbitrageOpportunity,
  orderBooks: Map<string, MarketOrderBook>,
  wallet: Wallet,
  provider: ElectrumNetworkProvider
): Promise<{ success: boolean; txids: string[]; profit?: bigint }> {
  const txids: string[] = [];
  
  try {
    // Phase 1: Validate all trades can execute
    for (const trade of opportunity.trades) {
      const fillable = await getFillableOrders(trade.marketId);
      if (!hasRequiredLiquidity(fillable, trade)) {
        throw new Error(`Insufficient liquidity in ${trade.marketId}`);
      }
    }
    
    // Phase 2: Execute each trade
    for (const trade of opportunity.trades) {
      const txid = await executeSingleTrade(trade, wallet, provider);
      txids.push(txid);
      
      // Report fill to server
      await recordFill(trade.orderId, {
        fillAmount: trade.amount.toString(),
        bchAmount: calculateBchAmount(trade.amount, trade.price).toString(),
        taker: wallet.address,
        txid,
      });
    }
    
    // Phase 3: Calculate realized profit
    const profit = calculateRealizedProfit(opportunity, txids);
    
    return { success: true, txids, profit };
  } catch (error) {
    console.error('Arbitrage execution failed:', error);
    
    // Note: Partial execution may have occurred
    return { success: false, txids };
  }
}
```

---

## 8. Transaction Building

### 8.1 BuyOrder Contract

```solidity
// BuyOrder.cash parameters
contract BuyOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Token category to buy
    int pricePerToken,       // Price per token in satoshis
    bytes20 makerTokenPkh    // Maker's token address (p2pkh hash)
)
```

#### Fill Function
```solidity
function fill(int fillAmount) {
    require(this.activeInputIndex == 0);
    require(fillAmount > 0);
    
    int bchAmount = fillAmount * pricePerToken;
    
    // Input 1 must provide correct tokens
    require(tx.inputs[1].tokenCategory == tokenCategory);
    require(tx.inputs[1].tokenAmount >= fillAmount);
    
    // Build outputs based on partial/full fill
    // ... (see contract source)
}
```

### 8.2 SellOrder Contract

```solidity
// SellOrder.cash parameters
contract SellOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Token category being sold
    int pricePerToken,       // Price per token in satoshis
    bytes20 makerBchPkh      // Maker's BCH address (p2pkh hash)
)
```

#### Fill Function
```solidity
function fill(int fillAmount) {
    require(this.activeInputIndex == 0);
    require(fillAmount > 0);
    
    int bchAmount = fillAmount * pricePerToken;
    
    // Covenant must have tokens
    require(tx.inputs[0].tokenCategory == tokenCategory);
    require(tx.inputs[0].tokenAmount >= fillAmount);
    
    // Input 1 must provide sufficient BCH
    require(tx.inputs[1].value >= bchAmount);
    
    // Build outputs based on partial/full fill
    // ... (see contract source)
}
```

### 8.3 Reconstructing Contract Instances

To interact with an existing covenant, you need to reconstruct the contract:

```typescript
import BuyOrderArtifact from './artifacts/BuyOrder.json';
import SellOrderArtifact from './artifacts/SellOrder.json';
import { Contract, ElectrumNetworkProvider } from 'cashscript';
import { hexToBin, hash160 } from '@bitauth/libauth';

/**
 * Reconstruct BuyOrder contract from order data
 */
function reconstructBuyOrder(
  order: FillableOrder,
  provider: ElectrumNetworkProvider
): Contract {
  // Extract parameters from order
  const makerPkh = hash160(hexToBin(order.makerPk));
  const tokenCategory = hexToBin(order.tokenCategory);
  const pricePerToken = BigInt(order.price);
  const makerTokenPkh = extractPkhFromAddress(order.maker);
  
  return new Contract(
    BuyOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerTokenPkh],
    { provider }
  );
}

/**
 * Reconstruct SellOrder contract from order data
 */
function reconstructSellOrder(
  order: FillableOrder,
  provider: ElectrumNetworkProvider
): Contract {
  const makerPkh = hash160(hexToBin(order.makerPk));
  const tokenCategory = hexToBin(order.tokenCategory);
  const pricePerToken = BigInt(order.price);
  const makerBchPkh = extractPkhFromAddress(order.makerBchAddress);
  
  return new Contract(
    SellOrderArtifact,
    [makerPkh, tokenCategory, pricePerToken, makerBchPkh],
    { provider }
  );
}
```

### 8.4 Building Fill Transactions

```typescript
import { TransactionBuilder, SignatureTemplate } from 'cashscript';

/**
 * Build and execute a fill transaction
 */
async function buildFillTransaction(
  fillParams: {
    covenant: Contract;
    covenantUtxo: Utxo;
    fillAmount: bigint;
    counterpartyUtxo: Utxo;  // Tokens for buy, BCH for sell
    isBuyOrder: boolean;
  },
  wallet: Wallet,
  provider: ElectrumNetworkProvider
): Promise<string> {
  const { covenant, covenantUtxo, fillAmount, counterpartyUtxo, isBuyOrder } = fillParams;
  
  const sigTemplate = new SignatureTemplate(wallet.privateKey);
  
  // Start building the transaction
  const tx = covenant.functions.fill(fillAmount)
    .from(covenantUtxo)
    .fromP2PKH(counterpartyUtxo, sigTemplate);
  
  if (isBuyOrder) {
    // Filling a buy order: you provide tokens, receive BCH
    const pricePerToken = extractPriceFromContract(covenant);
    const bchAmount = fillAmount * pricePerToken;
    const remainingBch = covenantUtxo.satoshis - bchAmount;
    const isPartial = remainingBch > 1000n;
    
    if (isPartial) {
      tx.to(covenant.address, remainingBch - 500n)  // Covenant continues
        .to(getMakerTokenAddress(covenant), 546n, {
          category: counterpartyUtxo.token!.category,
          amount: fillAmount,
        })
        .to(wallet.address, bchAmount - 500n);
    } else {
      tx.to(getMakerTokenAddress(covenant), 546n, {
          category: counterpartyUtxo.token!.category,
          amount: fillAmount,
        })
        .to(wallet.address, bchAmount - 500n);
    }
  } else {
    // Filling a sell order: you provide BCH, receive tokens
    const pricePerToken = extractPriceFromContract(covenant);
    const bchAmount = fillAmount * pricePerToken;
    const remainingTokens = covenantUtxo.token!.amount - fillAmount;
    const isPartial = remainingTokens > 0n;
    
    if (isPartial) {
      tx.to(covenant.tokenAddress, 1000n, {
          category: covenantUtxo.token!.category,
          amount: remainingTokens,
        })
        .to(getMakerBchAddress(covenant), bchAmount - 500n)
        .to(wallet.tokenAddress, 546n, {
          category: covenantUtxo.token!.category,
          amount: fillAmount,
        });
    } else {
      tx.to(getMakerBchAddress(covenant), bchAmount - 500n)
        .to(wallet.tokenAddress, 546n, {
          category: covenantUtxo.token!.category,
          amount: fillAmount,
        });
    }
    
    // Return change BCH if any
    const bchChange = counterpartyUtxo.satoshis - bchAmount - 500n;
    if (bchChange > 546n) {
      tx.to(wallet.address, bchChange);
    }
  }
  
  // Send the transaction
  const result = await tx.send();
  return typeof result === 'string' ? result : result.txid;
}
```

### 8.5 UTXO Management

```typescript
/**
 * Get available UTXOs for trading
 */
async function getAvailableUtxos(
  provider: ElectrumNetworkProvider,
  address: string,
  tokenAddress: string
): Promise<{
  bchUtxos: Utxo[];
  tokenUtxos: Map<string, Utxo[]>;  // category -> UTXOs
}> {
  const bchUtxos = await provider.getUtxos(address);
  const tokenUtxos = await provider.getUtxos(tokenAddress);
  
  const tokensByCategory = new Map<string, Utxo[]>();
  
  for (const utxo of tokenUtxos) {
    if (utxo.token) {
      const category = utxo.token.category;
      if (!tokensByCategory.has(category)) {
        tokensByCategory.set(category, []);
      }
      tokensByCategory.get(category)!.push(utxo);
    }
  }
  
  return {
    bchUtxos: bchUtxos.filter(u => !u.token),
    tokenUtxos: tokensByCategory,
  };
}

/**
 * Select optimal UTXO for amount
 */
function selectUtxo(
  utxos: Utxo[],
  requiredAmount: bigint,
  isToken: boolean
): Utxo | null {
  if (isToken) {
    // Find smallest UTXO with enough tokens
    const sorted = utxos
      .filter(u => u.token && u.token.amount >= requiredAmount)
      .sort((a, b) => Number(a.token!.amount - b.token!.amount));
    return sorted[0] || null;
  } else {
    // Find smallest UTXO with enough BCH
    const sorted = utxos
      .filter(u => !u.token && u.satoshis >= requiredAmount)
      .sort((a, b) => Number(a.satoshis - b.satoshis));
    return sorted[0] || null;
  }
}
```

---

## 9. Bot Implementation Strategy

### 9.1 Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                     Arbitrage Bot                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐      │
│  │  Data        │    │  Detection   │    │  Execution   │      │
│  │  Collector   │───►│  Engine      │───►│  Engine      │      │
│  │              │    │              │    │              │      │
│  └──────────────┘    └──────────────┘    └──────────────┘      │
│         │                   │                    │              │
│         │                   │                    │              │
│         ▼                   ▼                    ▼              │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                    Wallet Manager                        │   │
│  │  - UTXO tracking                                         │   │
│  │  - Balance management                                    │   │
│  │  - Key signing                                          │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 9.2 Core Components

```typescript
interface ArbitrageBotConfig {
  // Network
  network: 'mainnet' | 'chipnet';
  electrumServers: string[];
  orderBookUrl: string;
  
  // Trading
  minProfitPercent: number;      // e.g., 0.5%
  maxPositionSize: bigint;       // Max tokens per market
  minTradeSize: bigint;          // Minimum viable trade
  
  // Risk
  maxExposurePerEvent: bigint;   // Max BCH at risk per event
  slippageTolerance: number;     // e.g., 0.01 (1%)
  
  // Timing
  pollIntervalMs: number;        // REST API poll interval
  executionTimeoutMs: number;    // Max time for execution
}

class ArbitrageBot {
  private config: ArbitrageBotConfig;
  private wallet: WalletManager;
  private dataCollector: DataCollector;
  private detector: ArbitrageDetector;
  private executor: TradeExecutor;
  private running: boolean = false;
  
  constructor(config: ArbitrageBotConfig) {
    this.config = config;
    this.wallet = new WalletManager(config);
    this.dataCollector = new DataCollector(config);
    this.detector = new ArbitrageDetector(config);
    this.executor = new TradeExecutor(config, this.wallet);
  }
  
  async start(): Promise<void> {
    this.running = true;
    
    // Initialize connections
    await this.dataCollector.connect();
    await this.wallet.initialize();
    
    // Main loop
    while (this.running) {
      try {
        await this.tick();
      } catch (error) {
        console.error('Tick error:', error);
      }
      
      await sleep(this.config.pollIntervalMs);
    }
  }
  
  async stop(): Promise<void> {
    this.running = false;
    await this.dataCollector.disconnect();
  }
  
  private async tick(): Promise<void> {
    // 1. Fetch latest order books
    const orderBooks = await this.dataCollector.getOrderBooks();
    
    // 2. Detect opportunities
    const opportunities = this.detector.detect(orderBooks);
    
    // 3. Filter and prioritize
    const viable = opportunities.filter(o => this.isViable(o));
    const prioritized = this.prioritize(viable);
    
    // 4. Execute best opportunity
    if (prioritized.length > 0) {
      const best = prioritized[0];
      await this.execute(best, orderBooks);
    }
  }
  
  private isViable(opportunity: ArbitrageOpportunity): boolean {
    // Check minimum profit
    if (opportunity.profitPercent < this.config.minProfitPercent) {
      return false;
    }
    
    // Check position limits
    const exposure = this.wallet.getExposure(opportunity.markets);
    if (exposure >= this.config.maxExposurePerEvent) {
      return false;
    }
    
    // Check UTXO availability
    if (!this.wallet.hasRequiredUtxos(opportunity)) {
      return false;
    }
    
    return true;
  }
  
  private prioritize(opportunities: ArbitrageOpportunity[]): ArbitrageOpportunity[] {
    return opportunities.sort((a, b) => {
      // Prioritize by expected profit
      const profitDiff = b.profitPercent - a.profitPercent;
      if (Math.abs(profitDiff) > 0.1) return profitDiff;
      
      // Then by liquidity
      return Number(b.trades[0].amount - a.trades[0].amount);
    });
  }
  
  private async execute(
    opportunity: ArbitrageOpportunity,
    orderBooks: Map<string, MarketOrderBook>
  ): Promise<void> {
    console.log(`Executing arbitrage: ${opportunity.type}`);
    console.log(`Expected profit: ${opportunity.profitPercent.toFixed(2)}%`);
    
    try {
      const result = await this.executor.execute(opportunity, orderBooks);
      
      if (result.success) {
        console.log(`✅ Arbitrage successful!`);
        console.log(`  TXIDs: ${result.txids.join(', ')}`);
        console.log(`  Profit: ${result.profit} sats`);
      } else {
        console.log(`❌ Arbitrage failed`);
      }
    } catch (error) {
      console.error('Execution error:', error);
    }
  }
}
```

### 9.3 Data Collection

```typescript
class DataCollector {
  private config: ArbitrageBotConfig;
  private wsConnections: Map<string, WebSocket> = new Map();
  private orderBooks: Map<string, MarketOrderBook> = new Map();
  
  constructor(config: ArbitrageBotConfig) {
    this.config = config;
  }
  
  async connect(): Promise<void> {
    // Get list of markets
    const markets = await this.fetchMarkets();
    
    // Optionally connect via WebSocket for real-time updates
    for (const market of markets) {
      this.subscribeToMarket(market.id);
    }
  }
  
  async disconnect(): Promise<void> {
    for (const ws of this.wsConnections.values()) {
      ws.close();
    }
    this.wsConnections.clear();
  }
  
  async getOrderBooks(): Promise<Map<string, MarketOrderBook>> {
    // Fetch fresh data via REST
    const markets = await this.fetchMarkets();
    
    for (const market of markets) {
      if (market.status !== 'active') continue;
      
      const [yesBook, noBook] = await Promise.all([
        this.fetchOrderBook(market.id, 'YES'),
        this.fetchOrderBook(market.id, 'NO'),
      ]);
      
      this.orderBooks.set(market.id, {
        yes: yesBook,
        no: noBook,
        yesBestBid: yesBook.bids[0]?.price,
        yesBestAsk: yesBook.asks[0]?.price,
        noBestBid: noBook.bids[0]?.price,
        noBestAsk: noBook.asks[0]?.price,
      });
    }
    
    return this.orderBooks;
  }
  
  private async fetchMarkets(): Promise<MarketSummary[]> {
    const response = await fetch(`${this.config.orderBookUrl}/markets`);
    const data = await response.json();
    return data.markets;
  }
  
  private async fetchOrderBook(marketId: string, tokenType: 'YES' | 'NO'): Promise<OrderBook> {
    const response = await fetch(
      `${this.config.orderBookUrl}/markets/${marketId}/orderbook/${tokenType}`
    );
    const data = await response.json();
    
    return {
      tokenType: tokenType as OrderTokenType,
      bids: data.bids.map((l: any) => ({
        price: BigInt(l.price),
        quantity: BigInt(l.quantity),
        orderCount: l.orderCount,
      })),
      asks: data.asks.map((l: any) => ({
        price: BigInt(l.price),
        quantity: BigInt(l.quantity),
        orderCount: l.orderCount,
      })),
    };
  }
  
  private subscribeToMarket(marketId: string): void {
    const wsUrl = this.config.orderBookUrl
      .replace('http://', 'ws://')
      .replace('https://', 'wss://');
    
    const ws = new WebSocket(`${wsUrl}/ws`);
    
    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: 'subscribe',
        payload: {
          marketId,
          channels: ['orderbook', 'trades'],
        },
      }));
    };
    
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'orderbook:update') {
        this.handleOrderBookUpdate(msg.payload);
      }
    };
    
    this.wsConnections.set(marketId, ws);
  }
  
  private handleOrderBookUpdate(payload: any): void {
    const { marketId, tokenType, bids, asks } = payload;
    
    const book = this.orderBooks.get(marketId);
    if (!book) return;
    
    // Update the relevant side
    if (tokenType === 'YES') {
      book.yes.bids = bids.map(this.parseLevel);
      book.yes.asks = asks.map(this.parseLevel);
      book.yesBestBid = book.yes.bids[0]?.price;
      book.yesBestAsk = book.yes.asks[0]?.price;
    } else {
      book.no.bids = bids.map(this.parseLevel);
      book.no.asks = asks.map(this.parseLevel);
      book.noBestBid = book.no.bids[0]?.price;
      book.noBestAsk = book.no.asks[0]?.price;
    }
  }
  
  private parseLevel(l: any): OrderBookLevel {
    return {
      price: BigInt(l.price),
      quantity: BigInt(l.quantity),
      orderCount: l.orderCount,
    };
  }
}
```

### 9.4 Execution Engine

```typescript
class TradeExecutor {
  private config: ArbitrageBotConfig;
  private wallet: WalletManager;
  private provider: ElectrumNetworkProvider;
  
  constructor(config: ArbitrageBotConfig, wallet: WalletManager) {
    this.config = config;
    this.wallet = wallet;
    this.provider = new ElectrumNetworkProvider(config.network);
  }
  
  async execute(
    opportunity: ArbitrageOpportunity,
    orderBooks: Map<string, MarketOrderBook>
  ): Promise<ExecutionResult> {
    // 1. Calculate optimal size
    const size = this.calculateOptimalSize(opportunity, orderBooks);
    
    if (size < this.config.minTradeSize) {
      return { success: false, txids: [], reason: 'Size too small' };
    }
    
    // 2. Fetch fillable orders for each market
    const fillableByMarket = new Map<string, FillableOrder[]>();
    for (const trade of opportunity.trades) {
      const response = await getFillableOrders(trade.marketId, trade.tokenType);
      fillableByMarket.set(trade.marketId, response.fillableOrders);
    }
    
    // 3. Execute trades
    const txids: string[] = [];
    
    for (const trade of opportunity.trades) {
      const fillable = fillableByMarket.get(trade.marketId)!;
      
      // Select best order to fill
      const order = this.selectBestOrder(fillable, trade);
      if (!order) {
        return { success: false, txids, reason: `No fillable order in ${trade.marketId}` };
      }
      
      // Execute the trade
      const txid = await this.executeTrade(trade, order, size);
      txids.push(txid);
      
      // Report to server
      await recordFill(order.orderId, {
        fillAmount: size.toString(),
        bchAmount: calculateBchAmount(size, BigInt(order.price)).toString(),
        taker: this.wallet.address,
        txid,
      });
    }
    
    // 4. Calculate realized profit
    const profit = await this.calculateRealizedProfit(txids);
    
    return { success: true, txids, profit };
  }
  
  private calculateOptimalSize(
    opportunity: ArbitrageOpportunity,
    orderBooks: Map<string, MarketOrderBook>
  ): bigint {
    // Find minimum available across all markets
    let minAvailable = BigInt(Number.MAX_SAFE_INTEGER);
    
    for (const trade of opportunity.trades) {
      const book = orderBooks.get(trade.marketId)!;
      const levels = trade.side === 'BUY' ? book.yes.asks : book.yes.bids;
      
      let available = 0n;
      for (const level of levels) {
        const isPriceAcceptable = trade.side === 'BUY'
          ? level.price <= trade.maxPrice
          : level.price >= trade.minPrice;
        
        if (isPriceAcceptable) {
          available += level.quantity;
        }
      }
      
      if (available < minAvailable) {
        minAvailable = available;
      }
    }
    
    // Apply position limits
    const maxFromConfig = this.config.maxPositionSize;
    
    // Apply wallet balance limits
    const maxFromBalance = this.wallet.getAvailableForTrading();
    
    return min(minAvailable, maxFromConfig, maxFromBalance);
  }
  
  private selectBestOrder(
    fillable: FillableOrder[],
    trade: TradeInstruction
  ): FillableOrder | null {
    const candidates = fillable.filter(order => {
      // Match side (if we're buying, we need sell orders)
      const isMatchingSide = (trade.side === 'BUY' && order.side === 'sell') ||
                             (trade.side === 'SELL' && order.side === 'buy');
      if (!isMatchingSide) return false;
      
      // Check price
      const orderPrice = BigInt(order.price);
      if (trade.side === 'BUY' && orderPrice > trade.maxPrice) return false;
      if (trade.side === 'SELL' && orderPrice < trade.minPrice) return false;
      
      // Check remaining amount
      const remaining = BigInt(order.remainingAmount);
      if (remaining < this.config.minTradeSize) return false;
      
      return true;
    });
    
    if (candidates.length === 0) return null;
    
    // Sort by best price
    candidates.sort((a, b) => {
      const priceA = BigInt(a.price);
      const priceB = BigInt(b.price);
      if (trade.side === 'BUY') {
        return Number(priceA - priceB); // Lowest first
      } else {
        return Number(priceB - priceA); // Highest first
      }
    });
    
    return candidates[0];
  }
  
  private async executeTrade(
    trade: TradeInstruction,
    order: FillableOrder,
    size: bigint
  ): Promise<string> {
    // Reconstruct the covenant contract
    const contract = order.covenantType === 'buy'
      ? reconstructBuyOrder(order, this.provider)
      : reconstructSellOrder(order, this.provider);
    
    // Fetch the covenant UTXO
    const covenantUtxos = await this.provider.getUtxos(order.covenantAddress);
    const covenantUtxo = covenantUtxos.find(u => 
      u.txid === order.lockTxid && u.vout === order.lockVout
    );
    
    if (!covenantUtxo) {
      throw new Error('Covenant UTXO not found');
    }
    
    // Get counterparty UTXO (tokens or BCH)
    const counterpartyUtxo = order.covenantType === 'buy'
      ? await this.wallet.getTokenUtxo(order.tokenCategory, size)
      : await this.wallet.getBchUtxo(calculateBchAmount(size, BigInt(order.price)));
    
    // Build and send
    return buildFillTransaction(
      {
        covenant: contract,
        covenantUtxo,
        fillAmount: size,
        counterpartyUtxo,
        isBuyOrder: order.covenantType === 'buy',
      },
      this.wallet.signingWallet,
      this.provider
    );
  }
}
```

### 9.5 Wallet Management

```typescript
class WalletManager {
  private config: ArbitrageBotConfig;
  private provider: ElectrumNetworkProvider;
  
  public address: string;
  public tokenAddress: string;
  public signingWallet: Wallet;
  
  private bchUtxos: Utxo[] = [];
  private tokenUtxos: Map<string, Utxo[]> = new Map();
  private pendingTxs: Set<string> = new Set();
  
  constructor(config: ArbitrageBotConfig) {
    this.config = config;
    this.provider = new ElectrumNetworkProvider(config.network);
  }
  
  async initialize(): Promise<void> {
    // Load wallet from environment or config
    const privateKey = hexToBin(process.env.BOT_PRIVATE_KEY!);
    const publicKey = secp256k1.derivePublicKeyCompressed(privateKey);
    
    const prefix = this.config.network === 'mainnet' ? 'bitcoincash:' : 'bchtest:';
    
    this.signingWallet = {
      privateKey,
      publicKey,
      address: deriveBchAddress(publicKey, prefix),
      tokenAddress: deriveTokenAddress(publicKey, prefix),
    };
    
    this.address = this.signingWallet.address;
    this.tokenAddress = this.signingWallet.tokenAddress;
    
    await this.refreshUtxos();
  }
  
  async refreshUtxos(): Promise<void> {
    const bchUtxos = await this.provider.getUtxos(this.address);
    const tokenUtxos = await this.provider.getUtxos(this.tokenAddress);
    
    // Filter out pending transactions
    this.bchUtxos = bchUtxos.filter(u => !this.pendingTxs.has(u.txid));
    
    this.tokenUtxos.clear();
    for (const utxo of tokenUtxos) {
      if (!utxo.token || this.pendingTxs.has(utxo.txid)) continue;
      
      const category = utxo.token.category;
      if (!this.tokenUtxos.has(category)) {
        this.tokenUtxos.set(category, []);
      }
      this.tokenUtxos.get(category)!.push(utxo);
    }
  }
  
  getBchBalance(): bigint {
    return this.bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
  }
  
  getTokenBalance(category: string): bigint {
    const utxos = this.tokenUtxos.get(category) || [];
    return utxos.reduce((sum, u) => sum + (u.token?.amount || 0n), 0n);
  }
  
  async getBchUtxo(minAmount: bigint): Promise<Utxo> {
    await this.refreshUtxos();
    
    const sorted = this.bchUtxos
      .filter(u => u.satoshis >= minAmount)
      .sort((a, b) => Number(a.satoshis - b.satoshis));
    
    if (sorted.length === 0) {
      throw new Error(`Insufficient BCH: need ${minAmount} sats`);
    }
    
    return sorted[0];
  }
  
  async getTokenUtxo(category: string, minAmount: bigint): Promise<Utxo> {
    await this.refreshUtxos();
    
    const utxos = this.tokenUtxos.get(category) || [];
    const sorted = utxos
      .filter(u => u.token && u.token.amount >= minAmount)
      .sort((a, b) => Number(a.token!.amount - b.token!.amount));
    
    if (sorted.length === 0) {
      throw new Error(`Insufficient tokens: need ${minAmount} of ${category}`);
    }
    
    return sorted[0];
  }
  
  getAvailableForTrading(): bigint {
    // Reserve some BCH for fees
    const reserved = 100_000n; // 0.001 BCH
    const available = this.getBchBalance() - reserved;
    return available > 0n ? available : 0n;
  }
  
  hasRequiredUtxos(opportunity: ArbitrageOpportunity): boolean {
    for (const trade of opportunity.trades) {
      if (trade.side === 'SELL') {
        // Need tokens to sell
        const balance = this.getTokenBalance(trade.tokenCategory);
        if (balance < trade.amount) return false;
      } else {
        // Need BCH to buy
        const bchNeeded = calculateBchAmount(trade.amount, trade.maxPrice);
        if (this.getBchBalance() < bchNeeded) return false;
      }
    }
    return true;
  }
  
  getExposure(marketIds: string[]): bigint {
    // Calculate current token exposure across markets
    let totalExposure = 0n;
    
    for (const marketId of marketIds) {
      // Would need market metadata to get token categories
      // This is a simplified placeholder
      for (const [category, utxos] of this.tokenUtxos) {
        const balance = utxos.reduce((sum, u) => sum + (u.token?.amount || 0n), 0n);
        totalExposure += balance;
      }
    }
    
    return totalExposure;
  }
  
  markPending(txid: string): void {
    this.pendingTxs.add(txid);
  }
  
  confirmTx(txid: string): void {
    this.pendingTxs.delete(txid);
  }
}
```

---

## 10. Code Examples

### 10.1 Complete Bot Setup

```typescript
// bot.ts
import { ArbitrageBot, ArbitrageBotConfig } from './arbitrage';
import 'dotenv/config';

async function main() {
  const config: ArbitrageBotConfig = {
    // Network
    network: 'chipnet',
    electrumServers: ['chipnet.chaingraph.cash:50004'],
    orderBookUrl: 'http://localhost:3003',
    
    // Trading
    minProfitPercent: 0.5,           // 0.5% minimum profit
    maxPositionSize: 1_000_000n,     // 10 tokens max
    minTradeSize: 10_000n,           // 0.1 token minimum
    
    // Risk
    maxExposurePerEvent: 500_000n,   // 5 tokens per event
    slippageTolerance: 0.01,         // 1% slippage
    
    // Timing
    pollIntervalMs: 1000,            // Check every second
    executionTimeoutMs: 30000,       // 30s timeout
  };
  
  const bot = new ArbitrageBot(config);
  
  // Handle shutdown
  process.on('SIGINT', async () => {
    console.log('Shutting down...');
    await bot.stop();
    process.exit(0);
  });
  
  console.log('Starting arbitrage bot...');
  await bot.start();
}

main().catch(console.error);
```

### 10.2 Opportunity Detection

```typescript
// detector.ts
interface EventMarkets {
  eventId: string;
  homeMarketId: string;
  drawMarketId: string;
  awayMarketId: string;
}

function detectCrossMarketArbitrage(
  events: EventMarkets[],
  orderBooks: Map<string, MarketOrderBook>,
  minProfitPct: number
): ArbitrageOpportunity[] {
  const opportunities: ArbitrageOpportunity[] = [];
  
  for (const event of events) {
    const homeBook = orderBooks.get(event.homeMarketId);
    const drawBook = orderBooks.get(event.drawMarketId);
    const awayBook = orderBooks.get(event.awayMarketId);
    
    if (!homeBook || !drawBook || !awayBook) continue;
    
    // Check overpricing (sell all YES)
    const totalBidProb = 
      (homeBook.yesBestBid ? Number(homeBook.yesBestBid) : 0) +
      (drawBook.yesBestBid ? Number(drawBook.yesBestBid) : 0) +
      (awayBook.yesBestBid ? Number(awayBook.yesBestBid) : 0);
    
    const totalBidPct = totalBidProb / Number(PRICE_SCALE);
    
    if (totalBidPct > 1.0 + minProfitPct / 100) {
      opportunities.push({
        type: 'overpriced',
        markets: [event.homeMarketId, event.drawMarketId, event.awayMarketId],
        totalProb: totalBidPct,
        expectedProfit: totalBidPct - 1.0,
        profitPercent: (totalBidPct - 1.0) * 100,
        trades: [
          {
            marketId: event.homeMarketId,
            tokenType: 'YES',
            side: 'SELL',
            amount: 0n, // Calculate based on liquidity
            maxPrice: 0n,
            minPrice: homeBook.yesBestBid!,
          },
          {
            marketId: event.drawMarketId,
            tokenType: 'YES',
            side: 'SELL',
            amount: 0n,
            maxPrice: 0n,
            minPrice: drawBook.yesBestBid!,
          },
          {
            marketId: event.awayMarketId,
            tokenType: 'YES',
            side: 'SELL',
            amount: 0n,
            maxPrice: 0n,
            minPrice: awayBook.yesBestBid!,
          },
        ],
      });
    }
    
    // Check underpricing (buy all YES)
    const totalAskProb = 
      (homeBook.yesBestAsk ? Number(homeBook.yesBestAsk) : Number(PRICE_SCALE)) +
      (drawBook.yesBestAsk ? Number(drawBook.yesBestAsk) : Number(PRICE_SCALE)) +
      (awayBook.yesBestAsk ? Number(awayBook.yesBestAsk) : Number(PRICE_SCALE));
    
    const totalAskPct = totalAskProb / Number(PRICE_SCALE);
    
    if (totalAskPct < 1.0 - minProfitPct / 100) {
      opportunities.push({
        type: 'underpriced',
        markets: [event.homeMarketId, event.drawMarketId, event.awayMarketId],
        totalProb: totalAskPct,
        expectedProfit: 1.0 - totalAskPct,
        profitPercent: ((1.0 - totalAskPct) / totalAskPct) * 100,
        trades: [
          {
            marketId: event.homeMarketId,
            tokenType: 'YES',
            side: 'BUY',
            amount: 0n,
            maxPrice: homeBook.yesBestAsk!,
            minPrice: 0n,
          },
          {
            marketId: event.drawMarketId,
            tokenType: 'YES',
            side: 'BUY',
            amount: 0n,
            maxPrice: drawBook.yesBestAsk!,
            minPrice: 0n,
          },
          {
            marketId: event.awayMarketId,
            tokenType: 'YES',
            side: 'BUY',
            amount: 0n,
            maxPrice: awayBook.yesBestAsk!,
            minPrice: 0n,
          },
        ],
      });
    }
  }
  
  return opportunities;
}
```

### 10.3 API Client

```typescript
// client.ts
class PredictionMarketClient {
  private baseUrl: string;
  
  constructor(baseUrl: string = 'http://localhost:3003') {
    this.baseUrl = baseUrl;
  }
  
  async getMarkets(): Promise<MarketSummary[]> {
    const response = await fetch(`${this.baseUrl}/markets`);
    const data = await response.json();
    return data.markets;
  }
  
  async getOrderBook(marketId: string, tokenType: 'YES' | 'NO'): Promise<OrderBookSnapshot> {
    const response = await fetch(
      `${this.baseUrl}/markets/${marketId}/orderbook/${tokenType}`
    );
    return response.json();
  }
  
  async getFillableOrders(marketId: string): Promise<FillableOrder[]> {
    const response = await fetch(`${this.baseUrl}/markets/${marketId}/fillable`);
    const data = await response.json();
    return data.fillableOrders;
  }
  
  async submitOrder(order: SubmitOrderRequest): Promise<SubmitOrderResponse> {
    const response = await fetch(`${this.baseUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order),
    });
    return response.json();
  }
  
  async recordFill(
    orderId: string,
    fillAmount: string,
    bchAmount: string,
    taker: string,
    txid: string
  ): Promise<FillOrderResponse> {
    const response = await fetch(`${this.baseUrl}/orders/${orderId}/fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fillAmount, bchAmount, taker, txid }),
    });
    return response.json();
  }
}
```

---

## 11. Risk Management

### 11.1 Key Risks

| Risk | Description | Mitigation |
|------|-------------|------------|
| Execution Risk | Partial execution of multi-leg trades | Use atomic execution where possible; set strict size limits |
| Oracle Risk | Oracle reports incorrect outcome | Diversify across oracles; limit exposure per oracle |
| Smart Contract Risk | Bugs in covenants | Audit contracts; use battle-tested versions |
| Network Risk | BCH network issues | Monitor mempool; use multiple Electrum servers |
| Liquidity Risk | Orders disappear before execution | Use real-time WebSocket updates; refresh before execution |
| Counterparty Risk | Centralized order book manipulation | Cross-reference multiple data sources |
| Fee Risk | Fee changes erode profitability | Build fee awareness into profit calculations; set buffers |
| Slippage Risk | Large orders move price unfavorably | Calculate average execution price; use limit orders |

### 11.2 Position Limits

```typescript
interface RiskLimits {
  // Per-trade limits
  maxTradeSize: bigint;
  minTradeSize: bigint;
  
  // Per-market limits
  maxPositionPerMarket: bigint;
  
  // Per-event limits
  maxExposurePerEvent: bigint;
  
  // Global limits
  maxTotalExposure: bigint;
  maxDailyVolume: bigint;
  
  // Profit thresholds
  minProfitPercent: number;
  minProfitAmount: bigint;
}

function checkRiskLimits(
  opportunity: ArbitrageOpportunity,
  limits: RiskLimits,
  currentPositions: Map<string, bigint>
): { allowed: boolean; reason?: string } {
  // Check minimum profit
  if (opportunity.profitPercent < limits.minProfitPercent) {
    return { allowed: false, reason: 'Profit below threshold' };
  }
  
  // Check position limits
  for (const trade of opportunity.trades) {
    const currentPosition = currentPositions.get(trade.marketId) || 0n;
    const newPosition = currentPosition + trade.amount;
    
    if (newPosition > limits.maxPositionPerMarket) {
      return { allowed: false, reason: `Position limit exceeded in ${trade.marketId}` };
    }
  }
  
  return { allowed: true };
}
```

### 11.3 Error Handling

```typescript
async function executeWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  delayMs: number = 1000
): Promise<T> {
  let lastError: Error;
  
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;
      console.error(`Attempt ${i + 1} failed:`, error);
      
      if (i < maxRetries - 1) {
        await sleep(delayMs * (i + 1));
      }
    }
  }
  
  throw lastError!;
}

async function safeExecuteArbitrage(
  bot: ArbitrageBot,
  opportunity: ArbitrageOpportunity
): Promise<void> {
  try {
    // Lock funds to prevent double-spending
    const lock = await bot.wallet.lockFunds(opportunity);
    
    try {
      await bot.executor.execute(opportunity);
    } finally {
      // Always release lock
      await bot.wallet.releaseFunds(lock);
    }
  } catch (error) {
    console.error('Arbitrage execution failed:', error);
    
    // Log for investigation
    await bot.logger.logFailedTrade(opportunity, error);
  }
}
```

---

## Appendix

### A.1 Contract Addresses

Testnet (Chipnet):
- BuyOrder template: Deploy per-order
- SellOrder template: Deploy per-order

### A.2 Server Ports

| Service | Default Port |
|---------|--------------|
| Order Book Server | 3003 |
| Coordinator Server | 3002 |
| MongoDB | 27027 |

### A.3 Token Categories

Token categories are 32-byte values derived from genesis transactions:
- Format: Reversed txid bytes (little-endian)
- Hex representation: 64 characters

### A.4 Useful Libraries

```typescript
// CashScript for BCH smart contracts
import { Contract, ElectrumNetworkProvider, TransactionBuilder } from 'cashscript';

// libauth for cryptographic operations
import { secp256k1, hash160, binToHex, hexToBin } from '@bitauth/libauth';

// Environment configuration
import 'dotenv/config';
```

### A.5 Environment Variables

```bash
# .env file for arbitrage bot
BOT_PRIVATE_KEY=<hex_private_key>
NETWORK=chipnet
ORDERBOOK_URL=http://localhost:3003
MIN_PROFIT_PCT=0.5
MAX_POSITION_SIZE=1000000
```

### A.6 Monitoring Metrics

Track these metrics for bot performance:

```typescript
interface BotMetrics {
  // Performance
  opportunitiesDetected: number;
  tradesExecuted: number;
  tradesFailed: number;
  totalProfitSats: bigint;
  
  // Timing
  avgDetectionTimeMs: number;
  avgExecutionTimeMs: number;
  
  // Risk
  currentExposure: bigint;
  maxDrawdown: bigint;
  
  // API
  apiRequestsTotal: number;
  apiErrorsTotal: number;
}
```

---

## Changelog

- **v1.1** - Added comprehensive fee structure documentation (Polymarket reference), maker/taker fee models, and fee implications for arbitrage strategies
- **v1.0** - Initial documentation for arbitrage bot development

---

## References

- [Polymarket Documentation - Trading Fees](https://docs.polymarket.com/polymarket-learn/trading/fees)
- [Polymarket US - Trading Fees & Operating Hours](https://www.polymarketexchange.com/fees-hours.html)
- [Rock'n'Block - How Polymarket Works](https://rocknblock.io/blog/how-polymarket-works-the-tech-behind-prediction-markets)
- [Changelly - What Is Polymarket](https://changelly.com/blog/what-is-polymarket-and-how-does-it-work/)
- [Allied Venture Partners - Polymarket Case Study](https://www.allied.vc/articles/polymarket-case-study-prediction-markets-lessons-founders-investors)

---

*This documentation is provided for educational and development purposes. Always test thoroughly on chipnet before deploying with real funds.*

