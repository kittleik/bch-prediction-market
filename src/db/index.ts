import { MongoClient, Db, Collection, ObjectId } from 'mongodb';
import { type MakerOrTaker, determineMakerOrTaker } from '../config/fees.js';

// MongoDB connection string (use env var or default to local Docker). Swap to mongodb://10.0.0.114:27027/bchpredict if at the office.
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/bchpredict';
const DB_NAME = 'bchpredict';

// MongoDB client and database
let client: MongoClient;
let db: Db;
let marketsCollection: Collection<MarketDoc>;
let tradesCollection: Collection<TradeDoc>;
let ordersCollection: Collection<OrderDoc>;
let eventsCollection: Collection<EventDoc>;
let redemptionsCollection: Collection<RedemptionDoc>;
let derivationCountersCollection: Collection<DerivationCounterDoc>;
let tradingFeesCollection: Collection<TradingFeeDoc>;
let redemptionFeesCollection: Collection<RedemptionFeeDoc>;

// Derivation counter document type (for MarketManager wallet indices)
interface DerivationCounterDoc {
  _id: 'binary' | 'linked';  // Counter type
  nextIndex: number;         // Next available derivation index
}

// Types (keeping same interface for compatibility)
export interface Market {
  id: string;
  question: string;
  status: 'pending' | 'active' | 'resolved';
  yes_category: string | null;
  no_category: string | null;
  contract_address: string | null;
  last_yes_price: number | null;
  last_no_price: number | null;
  created_at: number;
  activated_at: number | null;
  // Resolution fields
  outcome: 0 | 1 | null;           // 0=NO wins, 1=YES wins, null=not resolved
  resolved_at: number | null;       // Resolution timestamp
  resolution_txid: string | null;   // Resolution transaction
  // Multi-outcome event fields
  event_id: string | null;          // Reference to parent event (null for standalone markets)
  outcome_index: number | null;     // Index within event (0, 1, 2...)
  outcome_name: string | null;      // Human-readable outcome name ("Home Win", "Draw", etc.)
  // Category/metadata fields
  category: string | null;          // Top-level category (Sports, Politics, Crypto, etc.)
  subcategory: string | null;       // Sub-category (Tennis, US Elections, Bitcoin, etc.)
  description: string | null;       // Extended market description
  resolution_date: number | null;   // Expected resolution date (Unix timestamp)
  resolution_criteria: string | null; // Clear rules for how market resolves
  // Linked market group fields (for multi-outcome markets)
  is_part_of_group: boolean;        // Is this market part of a linked group?
  group_id: string | null;          // ID of the linked market group
  group_name: string | null;        // Human-readable group name
  total_outcomes: number | null;    // How many markets in the group
  // Wallet derivation fields (for MarketManager architecture)
  wallet_derivation_index: number | null;  // HD derivation index
  wallet_derivation_type: 'binary' | 'linked' | null;  // Market type for derivation path
  public_key_hash: string | null;          // Wallet's public key hash (for verification)
}

/**
 * Multi-outcome event (groups multiple markets for mutually exclusive outcomes)
 * 
 * Example: Football match with 3 outcomes (Home Win, Draw, Away Win)
 * Each outcome is represented as a separate market.
 */
export interface Event {
  id: string;
  name: string;                     // "Team A vs Team B"
  description: string;
  outcomes: string[];               // ["Home Win", "Draw", "Away Win"]
  market_ids: string[];             // References to individual markets
  oracle_pk: string;                // Oracle public key (hex)
  min_resolution_block: number;
  status: 'pending' | 'active' | 'resolved';
  winning_outcome: number | null;   // Index of winning outcome (0, 1, 2...)
  contract_address: string | null;  // Shared contract address
  created_at: number;
  activated_at: number | null;
  resolved_at: number | null;
  resolution_txid: string | null;
}

export interface Trade {
  id: number | string;
  market_id: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
  recipient: string;      // Address that received the tokens
  maker: string;
  taker: string | null;
  tx_hash: string | null;
  created_at: number;
}

export interface Order {
  id: string;
  market_id: string;
  side: 'buy' | 'sell';
  token_type: 'yes' | 'no';
  amount: string;          // BigInt as string
  price: string;           // BigInt as string
  maker: string;
  maker_pk: string;
  signature: string;
  nonce: string;
  expiry: number;
  status: 'open' | 'filled' | 'partial' | 'cancelled' | 'locking' | 'intent' | 'expired';
  filled_amount: string;
  created_at: number;
  // Event timestamps
  last_filled_at: number | null;  // When the last fill occurred
  cancelled_at: number | null;    // When the order was cancelled
  // Covenant-locked order fields
  lock_txid: string | null;      // Transaction ID of the lock transaction
  lock_vout: number | null;      // Output index of the covenant UTXO
  covenant_address: string | null; // Covenant contract address
  covenant_type: 'buy' | 'sell' | null; // Type of covenant contract
  maker_pkh: string | null;      // Maker's public key hash (for covenant reconstruction)
  covenant_token_category: string | null; // Token category (LE hex) for covenant reconstruction
  // Intent fields (for atomic lock+submit flow)
  intent_expires_at: number | null;
  intent_fee_type: 'maker' | 'taker' | null;
  intent_required_musd: string | null;
}

// Internal MongoDB document types
interface MarketDoc {
  _id: string;
  question: string;
  status: 'pending' | 'active' | 'resolved';
  yesCategory: string | null;
  noCategory: string | null;
  contractAddress: string | null;
  lastYesPrice: number | null;
  lastNoPrice: number | null;
  createdAt: number;
  activatedAt: number | null;
  // Resolution fields
  outcome: 0 | 1 | null;
  resolvedAt: number | null;
  resolutionTxid: string | null;
  // Multi-outcome event fields
  eventId: string | null;
  outcomeIndex: number | null;
  outcomeName: string | null;
  // Category/metadata fields
  category: string | null;
  subcategory: string | null;
  description: string | null;
  resolutionDate: number | null;
  resolutionCriteria: string | null;
  // Linked market group fields
  isPartOfGroup: boolean;
  groupId: string | null;
  groupName: string | null;
  totalOutcomes: number | null;
  // Wallet derivation fields (for MarketManager architecture)
  walletDerivationIndex: number | null;
  walletDerivationType: 'binary' | 'linked' | null;
  publicKeyHash: string | null;
}

interface EventDoc {
  _id: string;
  name: string;
  description: string;
  outcomes: string[];
  marketIds: string[];
  oraclePk: string;
  minResolutionBlock: number;
  status: 'pending' | 'active' | 'resolved';
  winningOutcome: number | null;
  contractAddress: string | null;
  createdAt: number;
  activatedAt: number | null;
  resolvedAt: number | null;
  resolutionTxid: string | null;
}

interface TradeDoc {
  _id?: ObjectId;
  marketId: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
  recipient?: string;     // Address that received the tokens (optional for backward compat)
  maker: string;
  taker: string | null;
  txHash: string | null;
  createdAt: number;
}

interface OrderDoc {
  _id: string;             // Order ID
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  maker: string;
  makerPk: string;
  signature: string;
  nonce: string;
  expiry: number;
  status: 'open' | 'filled' | 'partial' | 'cancelled' | 'locking' | 'intent' | 'expired';
  filledAmount: string;
  createdAt: number;
  // Event timestamps
  lastFilledAt: number | null;    // When the last fill occurred
  cancelledAt: number | null;     // When the order was cancelled
  // Covenant-locked order fields
  lockTxid: string | null;
  lockVout: number | null;
  covenantAddress: string | null;
  covenantType: 'buy' | 'sell' | null;
  makerPkh: string | null;        // Maker's PKH for covenant reconstruction
  covenantTokenCategory: string | null;  // Token category (LE hex) used in covenant
  // Intent fields (for atomic lock+submit flow)
  intentExpiresAt: number | null;          // When this intent expires (null for non-intent orders)
  intentFeeType: 'maker' | 'taker' | null; // Fee type determined at intent creation
  intentRequiredMusd: string | null;        // Required MUSD calculated at intent creation (for buy orders)
}

interface RedemptionDoc {
  _id?: ObjectId;
  marketId: string;
  userAddress: string;
  tokenType: 'yes' | 'no';
  amount: string;           // Raw token units (bigint as string)
  musdReceived: string;     // Raw MUSD units (bigint as string)
  txid: string;
  createdAt: number;
}

// Public interface for redemption records
export interface Redemption {
  id: string;
  market_id: string;
  user_address: string;
  token_type: 'yes' | 'no';
  amount: string;
  musd_received: string;
  txid: string;
  created_at: number;
}

/** Trading fee record for database storage */
interface TradingFeeDoc {
  _id?: ObjectId;
  marketId: string;
  yesOrderId: string;
  noOrderId: string;
  yesFeeAmount: string;      // BigInt as string (raw MUSD units)
  noFeeAmount: string;       // BigInt as string (raw MUSD units)
  yesMakerOrTaker: MakerOrTaker;
  noMakerOrTaker: MakerOrTaker;
  createdAt: number;
}

/** Public interface for trading fee records */
export interface TradingFee {
  id: string;
  market_id: string;
  yes_order_id: string;
  no_order_id: string;
  yes_fee_amount: string;
  no_fee_amount: string;
  yes_maker_or_taker: MakerOrTaker;
  no_maker_or_taker: MakerOrTaker;
  created_at: number;
}

// =============================================================================
// Redemption Fee Tracking (flat fee model)
// =============================================================================

/** Redemption fee document for analytics */
interface RedemptionFeeDoc {
  _id?: ObjectId;
  marketId: string;
  userAddress: string;
  tokenType: 'yes' | 'no';
  tokensRedeemed: string;        // Raw token units redeemed
  grossPayout: string;           // Full payout before fee (BigInt as string)
  feeAmount: string;             // Fee charged (flat % of gross)
  feeRate: number;               // Fee rate applied (e.g., 0.05 for 5%)
  netPayout: string;             // grossPayout - feeAmount
  redemptionTxid: string;
  createdAt: number;
}

/** Public interface for redemption fee records */
export interface RedemptionFee {
  id: string;
  market_id: string;
  user_address: string;
  token_type: 'yes' | 'no';
  tokens_redeemed: string;
  gross_payout: string;
  fee_amount: string;
  fee_rate: number;
  net_payout: string;
  redemption_txid: string;
  created_at: number;
}

// Convert MongoDB document to Market interface
function docToMarket(doc: MarketDoc): Market {
  return {
    id: doc._id,
    question: doc.question,
    status: doc.status,
    yes_category: doc.yesCategory,
    no_category: doc.noCategory,
    contract_address: doc.contractAddress,
    last_yes_price: doc.lastYesPrice,
    last_no_price: doc.lastNoPrice,
    created_at: doc.createdAt,
    activated_at: doc.activatedAt,
    outcome: doc.outcome ?? null,
    resolved_at: doc.resolvedAt ?? null,
    resolution_txid: doc.resolutionTxid ?? null,
    // Multi-outcome event fields
    event_id: doc.eventId ?? null,
    outcome_index: doc.outcomeIndex ?? null,
    outcome_name: doc.outcomeName ?? null,
    // Category/metadata fields (with null-coalescing for backward compatibility)
    category: doc.category ?? null,
    subcategory: doc.subcategory ?? null,
    description: doc.description ?? null,
    resolution_date: doc.resolutionDate ?? null,
    resolution_criteria: doc.resolutionCriteria ?? null,
    // Linked market group fields
    is_part_of_group: doc.isPartOfGroup ?? false,
    group_id: doc.groupId ?? null,
    group_name: doc.groupName ?? null,
    total_outcomes: doc.totalOutcomes ?? null,
    // Wallet derivation fields
    wallet_derivation_index: doc.walletDerivationIndex ?? null,
    wallet_derivation_type: doc.walletDerivationType ?? null,
    public_key_hash: doc.publicKeyHash ?? null,
  };
}

// Convert MongoDB document to Event interface
function docToEvent(doc: EventDoc): Event {
  return {
    id: doc._id,
    name: doc.name,
    description: doc.description,
    outcomes: doc.outcomes,
    market_ids: doc.marketIds,
    oracle_pk: doc.oraclePk,
    min_resolution_block: doc.minResolutionBlock,
    status: doc.status,
    winning_outcome: doc.winningOutcome,
    contract_address: doc.contractAddress,
    created_at: doc.createdAt,
    activated_at: doc.activatedAt ?? null,
    resolved_at: doc.resolvedAt ?? null,
    resolution_txid: doc.resolutionTxid ?? null,
  };
}

// Convert MongoDB document to Trade interface
function docToTrade(doc: TradeDoc & { _id: ObjectId }): Trade {
  return {
    id: doc._id.toString(),
    market_id: doc.marketId,
    side: doc.side,
    price: doc.price,
    amount: doc.amount,
    // For backward compatibility: use recipient if set, otherwise fallback to maker
    // (old trades before this field was added used maker as the token recipient)
    recipient: doc.recipient || doc.maker,
    maker: doc.maker,
    taker: doc.taker,
    tx_hash: doc.txHash,
    created_at: doc.createdAt,
  };
}

// Convert MongoDB document to Order interface
function docToOrder(doc: OrderDoc): Order {
  return {
    id: doc._id,
    market_id: doc.marketId,
    side: doc.side,
    token_type: doc.tokenType,
    amount: doc.amount,
    price: doc.price,
    maker: doc.maker,
    maker_pk: doc.makerPk,
    signature: doc.signature,
    nonce: doc.nonce,
    expiry: doc.expiry,
    status: doc.status,
    filled_amount: doc.filledAmount,
    created_at: doc.createdAt,
    // Event timestamps
    last_filled_at: doc.lastFilledAt ?? null,
    cancelled_at: doc.cancelledAt ?? null,
    // Covenant fields
    lock_txid: doc.lockTxid ?? null,
    lock_vout: doc.lockVout ?? null,
    covenant_address: doc.covenantAddress ?? null,
    covenant_type: doc.covenantType ?? null,
    maker_pkh: doc.makerPkh ?? null,
    covenant_token_category: doc.covenantTokenCategory ?? null,
    // Intent fields
    intent_expires_at: doc.intentExpiresAt ?? null,
    intent_fee_type: doc.intentFeeType ?? null,
    intent_required_musd: doc.intentRequiredMusd ?? null,
  };
}

// Convert MongoDB document to Redemption interface
function docToRedemption(doc: RedemptionDoc & { _id: ObjectId }): Redemption {
  return {
    id: doc._id.toString(),
    market_id: doc.marketId,
    user_address: doc.userAddress,
    token_type: doc.tokenType,
    amount: doc.amount,
    musd_received: doc.musdReceived,
    txid: doc.txid,
    created_at: doc.createdAt,
  };
}

// Initialize MongoDB connection
async function initDb(): Promise<void> {
  if (db) return; // Already initialized
  
  try {
    client = new MongoClient(MONGO_URI);
    await client.connect();
    db = client.db(DB_NAME);
    marketsCollection = db.collection('markets');
    tradesCollection = db.collection('trades');
    ordersCollection = db.collection('orders');
    eventsCollection = db.collection('events');
    redemptionsCollection = db.collection('redemptions');
    derivationCountersCollection = db.collection('derivationCounters');
    tradingFeesCollection = db.collection('trading_fees');
    redemptionFeesCollection = db.collection('redemption_fees');

    // Create indexes
    await marketsCollection.createIndex({ createdAt: -1 });
    await marketsCollection.createIndex({ eventId: 1 });
    await marketsCollection.createIndex({ category: 1 });
    await marketsCollection.createIndex({ category: 1, subcategory: 1 });
    await marketsCollection.createIndex({ resolutionDate: 1 });
    await marketsCollection.createIndex({ groupId: 1 });
    await marketsCollection.createIndex({ isPartOfGroup: 1 });
    await marketsCollection.createIndex({ walletDerivationIndex: 1 });
    await marketsCollection.createIndex({ walletDerivationType: 1 });
    await tradesCollection.createIndex({ marketId: 1 });
    await tradesCollection.createIndex({ createdAt: -1 });
    await ordersCollection.createIndex({ marketId: 1 });
    await ordersCollection.createIndex({ maker: 1 });
    await ordersCollection.createIndex({ status: 1 });
    await ordersCollection.createIndex({ createdAt: -1 });
    await ordersCollection.createIndex({ status: 1, intentExpiresAt: 1 });
    await eventsCollection.createIndex({ createdAt: -1 });
    await eventsCollection.createIndex({ status: 1 });
    // Redemption indexes
    await redemptionsCollection.createIndex({ marketId: 1, userAddress: 1 });
    await redemptionsCollection.createIndex({ userAddress: 1 });
    await redemptionsCollection.createIndex({ createdAt: -1 });
    // Redemption fee indexes (for analytics)
    await redemptionFeesCollection.createIndex({ marketId: 1, userAddress: 1 });
    await redemptionFeesCollection.createIndex({ userAddress: 1 });
    await redemptionFeesCollection.createIndex({ createdAt: -1 });

    console.log('[DB] MongoDB connected to:', MONGO_URI);
  } catch (error) {
    console.error('[DB] MongoDB connection error:', error);
    throw error;
  }
}

// Ensure DB is initialized before any operation
async function ensureDb(): Promise<void> {
  if (!db) {
    await initDb();
  }
}

// CRUD Functions

export async function createMarket(
  id: string,
  question: string,
  options?: {
    eventId?: string;
    outcomeIndex?: number;
    outcomeName?: string;
    // Category/metadata fields
    category?: string;
    subcategory?: string;
    description?: string;
    resolutionDate?: number;
    resolutionCriteria?: string;
    // Linked market group fields
    isPartOfGroup?: boolean;
    groupId?: string;
    groupName?: string;
    totalOutcomes?: number;
    // Market status (default: 'pending', use 'active' for instant markets)
    status?: 'pending' | 'active';
    // Wallet derivation fields (for MarketManager architecture)
    walletDerivationIndex?: number;
    walletDerivationType?: 'binary' | 'linked';
    publicKeyHash?: string;
  }
): Promise<Market> {
  await ensureDb();

  const now = Date.now();
  const doc: MarketDoc = {
    _id: id,
    question,
    status: options?.status ?? 'pending',
    yesCategory: null,
    noCategory: null,
    contractAddress: null,
    lastYesPrice: null,
    lastNoPrice: null,
    createdAt: now,
    activatedAt: null,
    outcome: null,
    resolvedAt: null,
    resolutionTxid: null,
    // Multi-outcome event fields
    eventId: options?.eventId ?? null,
    outcomeIndex: options?.outcomeIndex ?? null,
    outcomeName: options?.outcomeName ?? null,
    // Category/metadata fields
    category: options?.category ?? null,
    subcategory: options?.subcategory ?? null,
    description: options?.description ?? null,
    resolutionDate: options?.resolutionDate ?? null,
    resolutionCriteria: options?.resolutionCriteria ?? null,
    // Linked market group fields
    isPartOfGroup: options?.isPartOfGroup ?? false,
    groupId: options?.groupId ?? null,
    groupName: options?.groupName ?? null,
    totalOutcomes: options?.totalOutcomes ?? null,
    // Wallet derivation fields (null for legacy markets)
    walletDerivationIndex: options?.walletDerivationIndex ?? null,
    walletDerivationType: options?.walletDerivationType ?? null,
    publicKeyHash: options?.publicKeyHash ?? null,
  };

  await marketsCollection.insertOne(doc);
  console.log(`[DB] Created market: ${id}${options?.eventId ? ` (event: ${options.eventId}, outcome: ${options.outcomeIndex})` : ''}${options?.category ? ` [${options.category}]` : ''}`);
  return docToMarket(doc);
}

export async function getMarket(id: string): Promise<Market | null> {
  await ensureDb();
  
  const doc = await marketsCollection.findOne({ _id: id }) as MarketDoc | null;
  return doc ? docToMarket(doc) : null;
}

export async function getAllMarketsFromDb(): Promise<Market[]> {
  await ensureDb();
  
  const docs = await marketsCollection
    .find({})
    .sort({ createdAt: -1 })
    .toArray() as MarketDoc[];
  
  return docs.map(docToMarket);
}

export async function activateMarket(
  id: string,
  yesCategory: string,
  noCategory: string,
  contractAddress: string,
  yesPrice: number | null = null,
  noPrice: number | null = null
): Promise<Market | null> {
  await ensureDb();

  const now = Date.now();
  await marketsCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'active',
        yesCategory,
        noCategory,
        contractAddress,
        lastYesPrice: yesPrice,
        lastNoPrice: noPrice,
        activatedAt: now,
      },
    }
  );

  const priceStr = yesPrice !== null ? `YES: $${yesPrice.toFixed(2)}, NO: $${noPrice?.toFixed(2)}` : 'no initial price';
  console.log(`[DB] Activated market: ${id} (${priceStr})`);
  return getMarket(id);
}

export async function updatePrices(id: string, yesPrice: number, noPrice: number): Promise<void> {
  await ensureDb();
  
  await marketsCollection.updateOne(
    { _id: id },
    {
      $set: {
        lastYesPrice: yesPrice,
        lastNoPrice: noPrice,
      },
    }
  );
  
  console.log(`[DB] Updated prices for ${id}: YES=$${yesPrice.toFixed(2)}, NO=$${noPrice.toFixed(2)}`);
}

export async function updateSidePrice(
  id: string,
  side: 'yes' | 'no',
  price: number,
): Promise<void> {
  await ensureDb();
  const field = side === 'yes' ? 'lastYesPrice' : 'lastNoPrice';
  await marketsCollection.updateOne({ _id: id }, { $set: { [field]: price } });
  console.log(`[DB] Updated ${side.toUpperCase()} price for ${id}: $${price.toFixed(2)}`);
}

export async function resolveMarket(
  id: string,
  outcome: 0 | 1,
  resolutionTxid: string
): Promise<Market | null> {
  await ensureDb();
  
  const now = Date.now();
  await marketsCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'resolved',
        outcome,
        resolvedAt: now,
        resolutionTxid,
      },
    }
  );
  
  const outcomeLabel = outcome === 1 ? 'YES' : 'NO';
  console.log(`[DB] Resolved market: ${id} → ${outcomeLabel} wins (tx: ${resolutionTxid})`);
  return getMarket(id);
}

export async function recordTrade(
  marketId: string,
  side: 'yes' | 'no',
  price: number,
  amount: number,
  recipient: string,
  maker: string,
  taker?: string,
  txHash?: string
): Promise<Trade> {
  await ensureDb();

  const now = Date.now();
  const doc: TradeDoc = {
    marketId,
    side,
    price,
    amount,
    recipient,
    maker,
    taker: taker || null,
    txHash: txHash || null,
    createdAt: now,
  };

  const result = await tradesCollection.insertOne(doc);
  console.log(`[DB] Recorded trade: ${side.toUpperCase()} ${amount} @ $${price.toFixed(2)} for market ${marketId} (recipient: ${recipient.slice(0, 12)}...)`);

  return {
    id: result.insertedId.toString(),
    market_id: marketId,
    side,
    price,
    amount,
    recipient,
    maker,
    taker: taker || null,
    tx_hash: txHash || null,
    created_at: now,
  };
}

export async function getRecentTrades(marketId: string, limit: number = 50): Promise<Trade[]> {
  await ensureDb();

  const docs = await tradesCollection
    .find({ marketId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray() as (TradeDoc & { _id: ObjectId })[];

  return docs.map(docToTrade);
}

/**
 * Get total volume for a market since creation
 * Aggregates all trades by side (YES/NO) and calculates total MUSD volume
 */
export interface MarketVolume {
  totalVolume: number;    // Total MUSD traded (price * amount summed)
  tradeCount: number;     // Total number of trades
  yesVolume: number;      // Volume for YES side
  noVolume: number;       // Volume for NO side
}

export async function getMarketVolume(marketId: string): Promise<MarketVolume> {
  await ensureDb();

  // Aggregate trades by side, summing price * amount for volume
  const pipeline = [
    { $match: { marketId } },
    {
      $group: {
        _id: '$side',
        volume: { $sum: { $multiply: ['$price', '$amount'] } },
        count: { $sum: 1 },
      },
    },
  ];

  const results = await tradesCollection.aggregate(pipeline).toArray();

  let yesVolume = 0;
  let noVolume = 0;
  let tradeCount = 0;

  for (const r of results) {
    if (r._id === 'yes') {
      yesVolume = r.volume;
      tradeCount += r.count;
    } else if (r._id === 'no') {
      noVolume = r.volume;
      tradeCount += r.count;
    }
  }

  return {
    totalVolume: yesVolume + noVolume,
    tradeCount,
    yesVolume,
    noVolume,
  };
}

/**
 * Get top token holders for a market
 * Aggregates trades by recipient and side to compute holdings
 */
export interface MarketHolder {
  address: string;
  shares: number;
  side: 'yes' | 'no';
}

export interface MarketHolders {
  yesHolders: MarketHolder[];
  noHolders: MarketHolder[];
}

export async function getMarketHolders(marketId: string, limit: number = 10): Promise<MarketHolders> {
  await ensureDb();

  // Aggregate trades by recipient and side, summing amounts
  // For backward compatibility, use $ifNull to fallback to maker if recipient not set
  const pipeline = [
    { $match: { marketId } },
    {
      $group: {
        _id: {
          recipient: { $ifNull: ['$recipient', '$maker'] },
          side: '$side',
        },
        totalShares: { $sum: '$amount' },
      },
    },
    { $sort: { totalShares: -1 as const } },
  ];

  const results = await tradesCollection.aggregate(pipeline).toArray();

  const yesHolders: MarketHolder[] = [];
  const noHolders: MarketHolder[] = [];

  for (const r of results) {
    const holder: MarketHolder = {
      address: r._id.recipient,
      shares: r.totalShares,
      side: r._id.side,
    };

    if (r._id.side === 'yes') {
      if (yesHolders.length < limit) {
        yesHolders.push(holder);
      }
    } else if (r._id.side === 'no') {
      if (noHolders.length < limit) {
        noHolders.push(holder);
      }
    }
  }

  return { yesHolders, noHolders };
}

/**
 * Get price history for a market, aggregated by time buckets
 * Returns normalized probabilities (0-1) for YES and NO
 */
export interface PriceHistoryPoint {
  timestamp: Date;
  yesPrice: number;  // 0-1 normalized
  noPrice: number;   // 0-1 normalized
}

export async function getMarketPriceHistory(
  marketId: string,
  bucketMinutes: number = 60,
  limitBuckets: number = 168  // 7 days of hourly data
): Promise<PriceHistoryPoint[]> {
  await ensureDb();

  const bucketMs = bucketMinutes * 60 * 1000;

  // Aggregate trades by time bucket and side
  // Use the last trade price in each bucket (not volume-weighted average)
  const pipeline = [
    { $match: { marketId } },
    { $sort: { createdAt: 1 as const } },
    {
      $group: {
        _id: {
          bucket: {
            $subtract: [
              '$createdAt',
              { $mod: ['$createdAt', bucketMs] }
            ]
          },
          side: '$side',
        },
        lastPrice: { $last: '$price' },
      },
    },
    { $sort: { '_id.bucket': 1 as const } },
  ];

  const results = await tradesCollection.aggregate(pipeline).toArray();

  // Group results by bucket, combining YES and NO prices
  const bucketMap = new Map<number, { yesPrice?: number; noPrice?: number }>();

  for (const r of results) {
    const bucket = r._id.bucket as number;
    const side = r._id.side as 'yes' | 'no';
    const price = r.lastPrice as number;

    if (!bucketMap.has(bucket)) {
      bucketMap.set(bucket, {});
    }

    const entry = bucketMap.get(bucket)!;
    // Prices are already stored as decimals (0.52 = 52%), just clamp to 0-1 range
    const normalizedPrice = Math.min(1, Math.max(0, price));

    if (side === 'yes') {
      entry.yesPrice = normalizedPrice;
    } else {
      entry.noPrice = normalizedPrice;
    }
  }

  // Get sorted buckets that have actual trades
  const sortedBuckets = Array.from(bucketMap.keys()).sort((a, b) => a - b);

  // If no trades, return empty history
  if (sortedBuckets.length === 0) {
    return [];
  }

  // Generate ALL buckets from first trade to now for continuous lines
  const firstBucket = sortedBuckets[0];
  const now = Date.now();
  const nowBucket = now - (now % bucketMs);
  const allBuckets: number[] = [];

  for (let bucket = firstBucket; bucket <= nowBucket; bucket += bucketMs) {
    allBuckets.push(bucket);
  }

  // Convert to array and fill in missing buckets
  const history: PriceHistoryPoint[] = [];

  // Track last known prices for forward-filling
  let lastYes = 0.5;
  let lastNo = 0.5;

  for (const bucket of allBuckets) {
    const entry = bucketMap.get(bucket);

    // Use known price or forward-fill from last known
    let yesPrice = entry?.yesPrice;
    let noPrice = entry?.noPrice;

    if (yesPrice !== undefined && noPrice === undefined) {
      noPrice = lastNo;
    } else if (noPrice !== undefined && yesPrice === undefined) {
      yesPrice = lastYes;
    } else if (yesPrice === undefined && noPrice === undefined) {
      // No trade in this bucket - forward-fill from last known
      yesPrice = lastYes;
      noPrice = lastNo;
    }

    lastYes = yesPrice!;
    lastNo = noPrice!;

    history.push({
      timestamp: new Date(bucket),
      yesPrice: yesPrice!,
      noPrice: noPrice!,
    });
  }

  // Return last N buckets
  return history.slice(-limitBuckets);
}

// =============================================================================
// Order Functions
// =============================================================================

export async function createOrder(order: {
  id: string;
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  maker: string;
  makerPk: string;
  signature: string;
  nonce: string;
  expiry: number;
  // Covenant fields (optional for backward compatibility)
  lockTxid?: string;
  lockVout?: number;
  covenantAddress?: string;
  covenantType?: 'buy' | 'sell';
  makerPkh?: string;  // Maker's PKH for covenant reconstruction
  covenantTokenCategory?: string;  // Token category (LE hex) used in covenant
}): Promise<Order> {
  await ensureDb();
  
  const now = Date.now();
  const hasCovenant = !!order.lockTxid;
  
  const doc: OrderDoc = {
    _id: order.id,
    marketId: order.marketId,
    side: order.side,
    tokenType: order.tokenType,
    amount: order.amount,
    price: order.price,
    maker: order.maker,
    makerPk: order.makerPk,
    signature: order.signature,
    nonce: order.nonce,
    expiry: order.expiry,
    status: hasCovenant ? 'open' : 'locking',  // 'locking' if no covenant yet
    filledAmount: '0',
    createdAt: now,
    // Event timestamps
    lastFilledAt: null,
    cancelledAt: null,
    // Covenant fields
    lockTxid: order.lockTxid ?? null,
    lockVout: order.lockVout ?? null,
    covenantAddress: order.covenantAddress ?? null,
    covenantType: order.covenantType ?? null,
    makerPkh: order.makerPkh ?? null,
    covenantTokenCategory: order.covenantTokenCategory ?? null,
    // Intent fields (null for regular orders)
    intentExpiresAt: null,
    intentFeeType: null,
    intentRequiredMusd: null,
  };

  await ordersCollection.insertOne(doc);
  const covenantInfo = hasCovenant ? ` [covenant: ${order.lockTxid}:${order.lockVout}]` : ' [pending lock]';
  console.log(`[DB] Created order: ${order.id} (${order.tokenType.toUpperCase()} ${order.side.toUpperCase()})${covenantInfo}`);
  return docToOrder(doc);
}

export async function getOrder(id: string): Promise<Order | null> {
  await ensureDb();
  
  const doc = await ordersCollection.findOne({ _id: id }) as OrderDoc | null;
  return doc ? docToOrder(doc) : null;
}

export async function getOrdersByMarket(marketId: string, status?: 'open' | 'filled' | 'partial' | 'cancelled'): Promise<Order[]> {
  await ensureDb();
  
  const query: any = { marketId };
  if (status) {
    query.status = status;
  }
  
  const docs = await ordersCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray() as OrderDoc[];
  
  return docs.map(docToOrder);
}

export async function getOpenOrdersByMarket(marketId: string): Promise<Order[]> {
  return getOrdersByMarket(marketId, 'open');
}

export async function getOrdersByMaker(maker: string, status?: 'open' | 'filled' | 'partial' | 'cancelled' | 'expired'): Promise<Order[]> {
  await ensureDb();
  
  const query: any = { maker };
  if (status) {
    query.status = status;
  }
  
  const docs = await ordersCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray() as OrderDoc[];
  
  return docs.map(docToOrder);
}

export async function updateOrderStatus(
  id: string,
  status: 'open' | 'filled' | 'partial' | 'cancelled' | 'locking' | 'intent' | 'expired',
  filledAmount?: string
): Promise<Order | null> {
  await ensureDb();

  const updateFields: Record<string, unknown> = { status };
  if (filledAmount !== undefined) {
    updateFields.filledAmount = filledAmount;
    // Set lastFilledAt when fill amount changes (partial or full fill)
    updateFields.lastFilledAt = Date.now();
  }
  // Set cancelledAt when order is cancelled
  if (status === 'cancelled') {
    updateFields.cancelledAt = Date.now();
  }

  await ordersCollection.updateOne(
    { _id: id },
    { $set: updateFields }
  );

  console.log(`[DB] Updated order ${id}: status=${status}${filledAmount ? `, filled=${filledAmount}` : ''}`);
  return getOrder(id);
}

/**
 * Update order with covenant lock details
 * Called after the user has locked funds in a covenant
 */
export async function updateOrderCovenant(
  id: string,
  lockTxid: string,
  lockVout: number,
  covenantAddress: string,
  covenantType: 'buy' | 'sell'
): Promise<Order | null> {
  await ensureDb();
  
  await ordersCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'open',  // Order becomes active once covenant is locked
        lockTxid,
        lockVout,
        covenantAddress,
        covenantType,
      },
    }
  );
  
  console.log(`[DB] Updated order ${id} with covenant: ${lockTxid}:${lockVout} (${covenantType})`);
  return getOrder(id);
}

/**
 * Update order's covenant UTXO reference after a partial fill
 * Called when a covenant is partially filled and a new UTXO is created
 */
export async function updateOrderCovenantUtxo(
  id: string,
  newLockTxid: string,
  newLockVout: number,
  filledAmount: string
): Promise<Order | null> {
  await ensureDb();

  await ordersCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'partial',
        lockTxid: newLockTxid,
        lockVout: newLockVout,
        filledAmount,
        lastFilledAt: Date.now(),
      },
    }
  );

  console.log(`[DB] Updated order ${id} covenant UTXO after partial fill: ${newLockTxid}:${newLockVout} (filled: ${filledAmount})`);
  return getOrder(id);
}

/**
 * Get orders that have locked covenants (ready to fill)
 */
export async function getLockedOrders(marketId: string): Promise<Order[]> {
  await ensureDb();

  const query = {
    marketId,
    status: { $in: ['open', 'partial'] as const },
    lockTxid: { $ne: null },
  };
  console.log(`[DB] getLockedOrders query:`, JSON.stringify(query));

  const docs = await ordersCollection
    .find(query)
    .sort({ createdAt: 1 })
    .toArray() as OrderDoc[];

  console.log(`[DB] getLockedOrders found ${docs.length} orders for market ${marketId}`);
  if (docs.length > 0) {
    console.log(`[DB] Sample order:`, JSON.stringify({
      id: docs[0]._id,
      status: docs[0].status,
      lockTxid: docs[0].lockTxid,
      maker: docs[0].maker,
    }));
  }

  // Also check how many orders exist for this market (for debugging)
  const allDocs = await ordersCollection.find({ marketId }).toArray() as OrderDoc[];
  console.log(`[DB] Total orders in market ${marketId}: ${allDocs.length}`);
  if (allDocs.length > 0 && docs.length === 0) {
    console.log(`[DB] Sample non-matching order:`, JSON.stringify({
      id: allDocs[0]._id,
      status: allDocs[0].status,
      lockTxid: allDocs[0].lockTxid,
    }));
  }

  return docs.map(docToOrder);
}

/**
 * Cross-book minting match result from database
 */
export interface DbMintingMatch {
  yesOrder: Order;
  noOrder: Order;
  matchAmount: bigint;
  yesPrice: bigint;
  noPrice: bigint;
  effectiveYesPrice: bigint;
  effectiveNoPrice: bigint;
  yesMusdAmount: bigint;
  noMusdAmount: bigint;
  /** Maker/taker classification for YES buyer (FIFO: earlier = maker) */
  yesMakerOrTaker: MakerOrTaker;
  /** Maker/taker classification for NO buyer (FIFO: earlier = maker) */
  noMakerOrTaker: MakerOrTaker;
  priceImprovement?: {
    side: 'yes' | 'no';
    amount: bigint;
  };
}

/**
 * Find cross-book minting matches from database
 *
 * Queries active YES BUY + NO BUY orders where prices sum to >= $1.00.
 * This is the source of truth for matching - NOT in-memory state.
 *
 * Price Scale: 100,000,000 = $1.00
 */
export async function findCrossBookMatches(marketId: string): Promise<DbMintingMatch[]> {
  await ensureDb();

  const PRICE_SCALE = 100_000_000n;

  // Get all active BUY orders with locked covenants
  const docs = await ordersCollection
    .find({
      marketId,
      side: 'buy',
      status: { $in: ['open', 'partial'] as const },
      lockTxid: { $ne: null },
    })
    .sort({ createdAt: 1 })  // FIFO order
    .toArray() as OrderDoc[];

  const orders = docs.map(docToOrder);

  // Separate YES and NO buy orders
  const yesBuys = orders.filter(o => o.token_type === 'yes');
  const noBuys = orders.filter(o => o.token_type === 'no');

  console.log(`[DB] findCrossBookMatches: ${yesBuys.length} YES buys, ${noBuys.length} NO buys`);

  if (yesBuys.length === 0 || noBuys.length === 0) {
    return [];
  }

  const matches: DbMintingMatch[] = [];

  // Check all pairs for complementary prices
  for (const yesOrder of yesBuys) {
    const yesAmount = BigInt(yesOrder.amount);
    const yesFilled = BigInt(yesOrder.filled_amount);
    const yesRemaining = yesAmount - yesFilled;
    if (yesRemaining <= 0n) continue;

    const yesPrice = BigInt(yesOrder.price);

    for (const noOrder of noBuys) {
      const noAmount = BigInt(noOrder.amount);
      const noFilled = BigInt(noOrder.filled_amount);
      const noRemaining = noAmount - noFilled;
      if (noRemaining <= 0n) continue;

      const noPrice = BigInt(noOrder.price);

      // Check if prices sum to >= $1.00
      const priceSum = yesPrice + noPrice;
      if (priceSum < PRICE_SCALE) continue;

      // Calculate match amount (minimum of both remaining amounts)
      const matchAmount = yesRemaining < noRemaining ? yesRemaining : noRemaining;

      // Calculate execution prices with price improvement (FIFO)
      let effectiveYesPrice = yesPrice;
      let effectiveNoPrice = noPrice;
      let priceImprovement: { side: 'yes' | 'no'; amount: bigint } | undefined;

      if (priceSum > PRICE_SCALE) {
        // Price improvement goes to the later order (FIFO)
        const surplus = priceSum - PRICE_SCALE;
        const yesTime = yesOrder.created_at;
        const noTime = noOrder.created_at;

        if (yesTime <= noTime) {
          // YES was first, NO gets improvement
          effectiveNoPrice = PRICE_SCALE - yesPrice;
          priceImprovement = { side: 'no', amount: surplus };
        } else {
          // NO was first, YES gets improvement
          effectiveYesPrice = PRICE_SCALE - noPrice;
          priceImprovement = { side: 'yes', amount: surplus };
        }
      }

      // Calculate MUSD amounts
      // Formula: (amount × price) / 10,000,000
      const yesMusdAmount = (matchAmount * effectiveYesPrice) / 10_000_000n;
      const noMusdAmount = (matchAmount * effectiveNoPrice) / 10_000_000n;

      // Determine maker/taker based on FIFO (earlier order = maker)
      // YES is maker if it came first or at same time (<=), NO is maker only if strictly earlier (<)
      const yesTime = yesOrder.created_at;
      const noTime = noOrder.created_at;
      const yesMakerOrTaker = determineMakerOrTaker(yesTime, noTime);
      const noMakerOrTaker: MakerOrTaker = noTime < yesTime ? 'maker' : 'taker';

      matches.push({
        yesOrder,
        noOrder,
        matchAmount,
        yesPrice,
        noPrice,
        effectiveYesPrice,
        effectiveNoPrice,
        yesMusdAmount,
        noMusdAmount,
        yesMakerOrTaker,
        noMakerOrTaker,
        priceImprovement,
      });
    }
  }

  // Price-time priority: best execution first (highest surplus = most price improvement for taker)
  // Tiebreaker: earlier maker (resting order) gets matched first (FIFO)
  matches.sort((a, b) => {
    const surplusA = Number(a.yesPrice + a.noPrice - PRICE_SCALE);
    const surplusB = Number(b.yesPrice + b.noPrice - PRICE_SCALE);
    if (surplusA !== surplusB) return surplusB - surplusA;
    const makerTimeA = Math.min(a.yesOrder.created_at, a.noOrder.created_at);
    const makerTimeB = Math.min(b.yesOrder.created_at, b.noOrder.created_at);
    return makerTimeA - makerTimeB;
  });

  console.log(`[DB] findCrossBookMatches: found ${matches.length} potential match(es)`);

  return matches;
}

/**
 * Check if a new order would match immediately (used for pre-flight fee type check)
 *
 * For BuyOrders, cross-book matching happens when:
 * - YES BUY + NO BUY prices sum to >= $1.00
 *
 * This function checks if there are existing orders on the opposite side
 * that would create a match at the given price.
 *
 * @param marketId - Market to check
 * @param tokenType - Token type of the NEW order ('yes' or 'no')
 * @param price - Price of the NEW order (in PRICE_SCALE, 100_000_000 = $1.00)
 * @returns true if matching orders exist (new order will be TAKER), false if not (new order will be MAKER)
 */
export async function checkForCrossBookMatch(
  marketId: string,
  tokenType: 'yes' | 'no',
  price: bigint
): Promise<boolean> {
  await ensureDb();

  const PRICE_SCALE = 100_000_000n;

  // Calculate the minimum price needed on the opposite side for a match
  // If new order is YES @ $0.55, we need NO @ >= $0.45 ($1.00 - $0.55)
  const oppositeTokenType = tokenType === 'yes' ? 'no' : 'yes';
  const minOppositePrice = PRICE_SCALE - price;

  // Query for active BUY orders on the opposite side with sufficient price
  // Include 'intent' orders (not yet confirmed) so new intents see them and get correct fee type
  const now = Date.now();
  const matchingOrder = await ordersCollection.findOne({
    marketId,
    side: 'buy',
    tokenType: oppositeTokenType,
    $or: [
      // Confirmed orders with covenant locks
      { status: { $in: ['open', 'partial'] as const }, lockTxid: { $ne: null } },
      // Intent orders that haven't expired yet
      { status: 'intent' as const, intentExpiresAt: { $gt: now } },
    ],
  });

  if (!matchingOrder) {
    return false;
  }

  // Check if the price is sufficient (compare as BigInt since stored as string)
  const oppositePrice = BigInt(matchingOrder.price);
  const hasMatch = oppositePrice >= minOppositePrice;

  console.log(`[DB] checkForCrossBookMatch: ${tokenType} @ ${price}, opposite ${oppositeTokenType} @ ${oppositePrice}, minNeeded: ${minOppositePrice}, hasMatch: ${hasMatch}`);

  return hasMatch;
}

// =============================================================================
// Secondary Market Matching (BUY vs SELL on Same Token)
// =============================================================================

/**
 * Secondary market match result from database
 */
export interface DbSecondaryMatch {
  buyOrder: Order;
  sellOrder: Order;
  matchAmount: bigint;        // min(buyRemaining, sellRemaining) in token units
  executionPrice: bigint;     // Resting (maker) order's price — PRICE_SCALE
  musdAmount: bigint;         // (matchAmount * executionPrice) / 10_000_000
  buyerMakerOrTaker: MakerOrTaker;  // FIFO: earlier = maker
  sellerMakerOrTaker: MakerOrTaker;
}

/**
 * Find secondary market matches from database (BUY vs SELL on same token)
 *
 * Queries active BUY and SELL orders on the same token type where
 * buyPrice >= sellPrice. This is the source of truth for matching.
 *
 * Price Scale: 100,000,000 = $1.00
 */
export async function findSecondaryMatches(
  marketId: string,
  tokenType: 'yes' | 'no',
): Promise<DbSecondaryMatch[]> {
  await ensureDb();

  // Get all active orders with locked covenants for this token type
  const docs = await ordersCollection
    .find({
      marketId,
      tokenType,
      status: { $in: ['open', 'partial'] as const },
      lockTxid: { $ne: null },
    })
    .sort({ createdAt: 1 })  // FIFO order
    .toArray() as OrderDoc[];

  const orders = docs.map(docToOrder);

  // Separate into BUY and SELL arrays
  const buys = orders.filter(o => o.side === 'buy');
  const sells = orders.filter(o => o.side === 'sell');

  console.log(`[DB] findSecondaryMatches: ${buys.length} buys, ${sells.length} sells for ${tokenType.toUpperCase()}`);

  if (buys.length === 0 || sells.length === 0) {
    return [];
  }

  const matches: DbSecondaryMatch[] = [];

  // Check all pairs for compatible prices (buyPrice >= sellPrice)
  for (const buyOrder of buys) {
    const buyAmount = BigInt(buyOrder.amount);
    const buyFilled = BigInt(buyOrder.filled_amount);
    const buyRemaining = buyAmount - buyFilled;
    if (buyRemaining <= 0n) continue;

    const buyPrice = BigInt(buyOrder.price);

    for (const sellOrder of sells) {
      const sellAmount = BigInt(sellOrder.amount);
      const sellFilled = BigInt(sellOrder.filled_amount);
      const sellRemaining = sellAmount - sellFilled;
      if (sellRemaining <= 0n) continue;

      const sellPrice = BigInt(sellOrder.price);

      // Buy price must be >= sell price for a match
      if (buyPrice < sellPrice) continue;

      // Match amount = minimum of both remaining amounts
      const matchAmount = buyRemaining < sellRemaining ? buyRemaining : sellRemaining;

      // Execution price = resting (maker) order's price
      // FIFO: earlier order is the maker
      const buyTime = buyOrder.created_at;
      const sellTime = sellOrder.created_at;
      const executionPrice = buyTime <= sellTime ? buyPrice : sellPrice;

      // Calculate MUSD amount: (matchAmount * executionPrice) / 10_000_000
      const musdAmount = (matchAmount * executionPrice) / 10_000_000n;

      // Determine maker/taker based on FIFO
      const buyerMakerOrTaker = determineMakerOrTaker(buyTime, sellTime);
      const sellerMakerOrTaker: MakerOrTaker = sellTime < buyTime ? 'maker' : 'taker';

      matches.push({
        buyOrder,
        sellOrder,
        matchAmount,
        executionPrice,
        musdAmount,
        buyerMakerOrTaker,
        sellerMakerOrTaker,
      });
    }
  }

  // Sort by best price for incoming order, FIFO tiebreaker
  // Best execution = lowest sell price (for buyer) or highest buy price (for seller)
  matches.sort((a, b) => {
    // Best execution price first (lower execution price = better for buyer)
    const priceDiff = Number(a.executionPrice - b.executionPrice);
    if (priceDiff !== 0) return priceDiff;
    // FIFO tiebreaker: earlier resting order first
    const makerTimeA = Math.min(a.buyOrder.created_at, a.sellOrder.created_at);
    const makerTimeB = Math.min(b.buyOrder.created_at, b.sellOrder.created_at);
    return makerTimeA - makerTimeB;
  });

  console.log(`[DB] findSecondaryMatches: found ${matches.length} potential match(es)`);

  return matches;
}

/**
 * Check if a new order would match in the secondary market (BUY vs SELL on same token)
 *
 * Used for pre-flight fee type determination alongside checkForCrossBookMatch().
 *
 * @param marketId - Market to check
 * @param side - Side of the NEW order ('buy' or 'sell')
 * @param tokenType - Token type ('yes' or 'no')
 * @param price - Price of the NEW order (in PRICE_SCALE)
 * @returns true if matching orders exist (new order will be TAKER)
 */
export async function checkForSecondaryMatch(
  marketId: string,
  side: 'buy' | 'sell',
  tokenType: 'yes' | 'no',
  price: bigint,
): Promise<boolean> {
  await ensureDb();

  const now = Date.now();

  if (side === 'buy') {
    // Buying: look for sell orders at or below our price
    const matchingSell = await ordersCollection.findOne({
      marketId,
      side: 'sell',
      tokenType,
      $or: [
        { status: { $in: ['open', 'partial'] as const }, lockTxid: { $ne: null } },
        { status: 'intent' as const, intentExpiresAt: { $gt: now } },
      ],
    });
    if (!matchingSell) return false;
    const sellPrice = BigInt(matchingSell.price);
    return price >= sellPrice;
  } else {
    // Selling: look for buy orders at or above our price
    const matchingBuy = await ordersCollection.findOne({
      marketId,
      side: 'buy',
      tokenType,
      $or: [
        { status: { $in: ['open', 'partial'] as const }, lockTxid: { $ne: null } },
        { status: 'intent' as const, intentExpiresAt: { $gt: now } },
      ],
    });
    if (!matchingBuy) return false;
    const buyPrice = BigInt(matchingBuy.price);
    return buyPrice >= price;
  }
}

/**
 * Market order depth result
 */
export interface MarketOrderDepth {
  fillableMusd: bigint;
  fillableTokens: bigint;
  worstFillPrice: bigint;
  levels: { price: bigint; amount: bigint; musd: bigint }[];
}

/**
 * Compute market order fill depth by scanning the opposite side of the book.
 *
 * For a BUY market order, scans SELL orders from lowest to highest price.
 * For a SELL market order, scans BUY orders from highest to lowest price.
 *
 * @param marketId - Market to check
 * @param side - Side of the incoming market order ('buy' or 'sell')
 * @param tokenType - Token type ('yes' or 'no')
 * @param maxMusd - Maximum MUSD the user wants to spend (for buys) or undefined
 * @param maxTokens - Maximum tokens the user wants to sell (for sells) or undefined
 */
export async function computeMarketOrderDepth(
  marketId: string,
  side: 'buy' | 'sell',
  tokenType: 'yes' | 'no',
  maxMusd?: bigint,
  maxTokens?: bigint,
): Promise<MarketOrderDepth> {
  await ensureDb();

  const oppositeSide = side === 'buy' ? 'sell' : 'buy';

  // Get all active orders on the opposite side with locked covenants
  const docs = await ordersCollection
    .find({
      marketId,
      side: oppositeSide,
      tokenType,
      status: { $in: ['open', 'partial'] as const },
      lockTxid: { $ne: null },
    })
    .sort({ createdAt: 1 })
    .toArray() as OrderDoc[];

  const orders = docs.map(docToOrder);

  // Sort by price: lowest first for sells (best for buyer), highest first for buys (best for seller)
  if (oppositeSide === 'sell') {
    orders.sort((a, b) => Number(BigInt(a.price) - BigInt(b.price)));
  } else {
    orders.sort((a, b) => Number(BigInt(b.price) - BigInt(a.price)));
  }

  // Treat 0 or undefined as "no limit" (market orders send amount=0)
  let remainingMusd = (maxMusd && maxMusd > 0n) ? maxMusd : BigInt(Number.MAX_SAFE_INTEGER);
  let remainingTokens = (maxTokens && maxTokens > 0n) ? maxTokens : BigInt(Number.MAX_SAFE_INTEGER);
  let totalMusd = 0n;
  let totalTokens = 0n;
  let worstFillPrice = 0n;
  const levels: { price: bigint; amount: bigint; musd: bigint }[] = [];

  for (const order of orders) {
    if (remainingMusd <= 0n || remainingTokens <= 0n) break;

    const orderPrice = BigInt(order.price);
    const orderAmount = BigInt(order.amount);
    const orderFilled = BigInt(order.filled_amount);
    const orderRemaining = orderAmount - orderFilled;
    if (orderRemaining <= 0n) continue;

    if (side === 'buy') {
      // For buying: how many tokens can we get with remaining MUSD at this price?
      // musd = (tokens * price) / 10_000_000
      // tokens = (musd * 10_000_000) / price
      const maxTokensAtPrice = (remainingMusd * 10_000_000n) / orderPrice;
      const fillByMusd = orderRemaining < maxTokensAtPrice ? orderRemaining : maxTokensAtPrice;
      const fillAmount = fillByMusd < remainingTokens ? fillByMusd : remainingTokens;
      if (fillAmount <= 0n) break;

      const musdCost = (fillAmount * orderPrice) / 10_000_000n;
      totalMusd += musdCost;
      totalTokens += fillAmount;
      remainingMusd -= musdCost;
      remainingTokens -= fillAmount;
      worstFillPrice = orderPrice;
      levels.push({ price: orderPrice, amount: fillAmount, musd: musdCost });
    } else {
      // For selling: how many tokens can we sell at this price?
      const fillAmount = orderRemaining < remainingTokens ? orderRemaining : remainingTokens;
      if (fillAmount <= 0n) break;

      const musdReceived = (fillAmount * orderPrice) / 10_000_000n;
      totalMusd += musdReceived;
      totalTokens += fillAmount;
      remainingTokens -= fillAmount;
      worstFillPrice = orderPrice;
      levels.push({ price: orderPrice, amount: fillAmount, musd: musdReceived });
    }
  }

  console.log(`[DB] computeMarketOrderDepth: ${levels.length} levels, ${totalTokens} tokens, ${totalMusd} MUSD, worst price ${worstFillPrice}`);

  return {
    fillableMusd: totalMusd,
    fillableTokens: totalTokens,
    worstFillPrice,
    levels,
  };
}

/**
 * Record trading fees from a secondary market fill
 */
export async function recordSecondaryTradingFees(
  marketId: string,
  match: DbSecondaryMatch,
  buyerFee: bigint,
  sellerFee: bigint,
): Promise<void> {
  await ensureDb();

  // Reuse the same trading fees collection — store buyer as "yes" and seller as "no"
  // to keep the schema consistent (the analytics sum total fees regardless)
  const doc: TradingFeeDoc = {
    marketId,
    yesOrderId: match.buyOrder.id,    // buyer
    noOrderId: match.sellOrder.id,    // seller
    yesFeeAmount: buyerFee.toString(),
    noFeeAmount: sellerFee.toString(),
    yesMakerOrTaker: match.buyerMakerOrTaker,
    noMakerOrTaker: match.sellerMakerOrTaker,
    createdAt: Date.now(),
  };

  await tradingFeesCollection.insertOne(doc);
  console.log(
    `[DB] Recorded secondary trading fees: buyer ${buyerFee} (${match.buyerMakerOrTaker}), ` +
    `seller ${sellerFee} (${match.sellerMakerOrTaker}), market ${marketId}`
  );
}

/**
 * Get orders that are pending covenant lock
 */
export async function getPendingLockOrders(marketId: string): Promise<Order[]> {
  await ensureDb();
  
  const docs = await ordersCollection
    .find({
      marketId,
      status: 'locking',
    })
    .sort({ createdAt: 1 })
    .toArray() as OrderDoc[];
  
  return docs.map(docToOrder);
}

export async function deleteOrder(id: string): Promise<boolean> {
  await ensureDb();

  const result = await ordersCollection.deleteOne({ _id: id });
  if (result.deletedCount > 0) {
    console.log(`[DB] Deleted order: ${id}`);
    return true;
  }
  return false;
}

// =============================================================================
// Intent Functions (Atomic Lock+Submit)
// =============================================================================

/**
 * Create an order intent (reserves a slot for fee-type determination).
 * Intent orders are visible to checkForCrossBookMatch() but not matchable.
 */
export async function createIntent(params: {
  id: string;
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  maker: string;
  makerPk: string;
  feeType: 'maker' | 'taker';
  requiredMusd: string;
  expiresAt: number;
}): Promise<Order> {
  await ensureDb();

  const now = Date.now();
  const doc: OrderDoc = {
    _id: params.id,
    marketId: params.marketId,
    side: params.side,
    tokenType: params.tokenType,
    amount: params.amount,
    price: params.price,
    maker: params.maker,
    makerPk: params.makerPk,
    signature: '',           // Set on confirm
    nonce: '',               // Set on confirm
    expiry: 0,               // Set on confirm
    status: 'intent',
    filledAmount: '0',
    createdAt: now,
    lastFilledAt: null,
    cancelledAt: null,
    // Covenant fields (set on confirm)
    lockTxid: null,
    lockVout: null,
    covenantAddress: null,
    covenantType: null,
    makerPkh: null,
    covenantTokenCategory: null,
    // Intent fields
    intentExpiresAt: params.expiresAt,
    intentFeeType: params.feeType,
    intentRequiredMusd: params.requiredMusd,
  };

  await ordersCollection.insertOne(doc);
  console.log(`[DB] Created intent: ${params.id} (${params.tokenType.toUpperCase()} ${params.side.toUpperCase()}) feeType=${params.feeType} expires=${new Date(params.expiresAt).toISOString()}`);
  return docToOrder(doc);
}

/**
 * Confirm an intent by providing covenant proof. Transitions status from 'intent' to 'open'.
 * Returns null if intent not found, expired, or already confirmed.
 */
export async function confirmIntent(
  id: string,
  covenantData: {
    lockTxid: string;
    lockVout: number;
    covenantAddress: string;
    covenantType: 'buy' | 'sell';
    makerPkh: string;
    covenantTokenCategory?: string;
    signature: string;
    nonce: string;
    expiry: number;
  }
): Promise<{ order: Order | null; error?: string }> {
  await ensureDb();

  const doc = await ordersCollection.findOne({ _id: id }) as OrderDoc | null;
  if (!doc) {
    return { order: null, error: 'INTENT_NOT_FOUND' };
  }
  if (doc.status !== 'intent') {
    return { order: null, error: 'INTENT_ALREADY_CONFIRMED' };
  }
  if (doc.intentExpiresAt && doc.intentExpiresAt < Date.now()) {
    // Clean up expired intent
    await ordersCollection.deleteOne({ _id: id });
    return { order: null, error: 'INTENT_EXPIRED' };
  }

  await ordersCollection.updateOne(
    { _id: id, status: 'intent' },
    {
      $set: {
        status: 'open',
        lockTxid: covenantData.lockTxid,
        lockVout: covenantData.lockVout,
        covenantAddress: covenantData.covenantAddress,
        covenantType: covenantData.covenantType,
        makerPkh: covenantData.makerPkh,
        covenantTokenCategory: covenantData.covenantTokenCategory ?? null,
        signature: covenantData.signature,
        nonce: covenantData.nonce,
        expiry: covenantData.expiry,
      },
    }
  );

  const updatedDoc = await ordersCollection.findOne({ _id: id }) as OrderDoc;
  console.log(`[DB] Confirmed intent: ${id} → open [covenant: ${covenantData.lockTxid}:${covenantData.lockVout}]`);
  return { order: docToOrder(updatedDoc) };
}

/**
 * Remove expired intents. Called periodically by background cleanup.
 * @returns Number of intents removed
 */
export async function cleanExpiredIntents(): Promise<number> {
  await ensureDb();

  // Mark expired intents as 'expired' instead of deleting them.
  // This preserves the record for orphan covenant recovery — if the user
  // locked funds on-chain but crashed before confirming, we can reconstruct
  // the covenant address from the intent's stored params and check for UTXOs.
  const result = await ordersCollection.updateMany(
    { status: 'intent', intentExpiresAt: { $lt: Date.now() } },
    { $set: { status: 'expired' } },
  );

  return result.modifiedCount;
}

export async function getPendingMarketOrders(marketId: string): Promise<{ yesOrders: Order[]; noOrders: Order[] }> {
  await ensureDb();
  
  const docs = await ordersCollection
    .find({ marketId, status: 'open' })
    .sort({ createdAt: 1 })
    .toArray() as OrderDoc[];
  
  const orders = docs.map(docToOrder);
  
  return {
    yesOrders: orders.filter(o => o.token_type === 'yes'),
    noOrders: orders.filter(o => o.token_type === 'no'),
  };
}

export async function getAllPendingOrders(): Promise<Map<string, { yesOrders: Order[]; noOrders: Order[] }>> {
  await ensureDb();
  
  const docs = await ordersCollection
    .find({ status: 'open' })
    .sort({ createdAt: 1 })
    .toArray() as OrderDoc[];
  
  const orders = docs.map(docToOrder);
  const result = new Map<string, { yesOrders: Order[]; noOrders: Order[] }>();
  
  for (const order of orders) {
    if (!result.has(order.market_id)) {
      result.set(order.market_id, { yesOrders: [], noOrders: [] });
    }
    const bucket = result.get(order.market_id)!;
    if (order.token_type === 'yes') {
      bucket.yesOrders.push(order);
    } else {
      bucket.noOrders.push(order);
    }
  }
  
  return result;
}

// =============================================================================
// Event Functions (Multi-Outcome Markets)
// =============================================================================

/**
 * Create a new multi-outcome event with its associated markets
 */
export async function createEvent(params: {
  id: string;
  name: string;
  description: string;
  outcomes: string[];
  oraclePk: string;
  minResolutionBlock: number;
}): Promise<{ event: Event; markets: Market[] }> {
  await ensureDb();
  
  const now = Date.now();
  const marketIds: string[] = [];
  const markets: Market[] = [];
  
  // Create a market for each outcome
  for (let i = 0; i < params.outcomes.length; i++) {
    const outcomeName = params.outcomes[i];
    const marketId = `${params.id}_outcome_${i}`;
    const question = `Will "${outcomeName}" happen? (${params.name})`;
    
    const market = await createMarket(marketId, question, {
      eventId: params.id,
      outcomeIndex: i,
      outcomeName,
    });
    
    marketIds.push(marketId);
    markets.push(market);
  }
  
  // Create the event document
  const eventDoc: EventDoc = {
    _id: params.id,
    name: params.name,
    description: params.description,
    outcomes: params.outcomes,
    marketIds,
    oraclePk: params.oraclePk,
    minResolutionBlock: params.minResolutionBlock,
    status: 'pending',
    winningOutcome: null,
    contractAddress: null,
    createdAt: now,
    activatedAt: null,
    resolvedAt: null,
    resolutionTxid: null,
  };
  
  await eventsCollection.insertOne(eventDoc);
  console.log(`[DB] Created event: ${params.id} with ${params.outcomes.length} outcomes`);
  
  return {
    event: docToEvent(eventDoc),
    markets,
  };
}

export async function getEvent(id: string): Promise<Event | null> {
  await ensureDb();
  
  const doc = await eventsCollection.findOne({ _id: id }) as EventDoc | null;
  return doc ? docToEvent(doc) : null;
}

export async function getAllEvents(): Promise<Event[]> {
  await ensureDb();
  
  const docs = await eventsCollection
    .find({})
    .sort({ createdAt: -1 })
    .toArray() as EventDoc[];
  
  return docs.map(docToEvent);
}

export async function getEventsByStatus(status: 'pending' | 'active' | 'resolved'): Promise<Event[]> {
  await ensureDb();
  
  const docs = await eventsCollection
    .find({ status })
    .sort({ createdAt: -1 })
    .toArray() as EventDoc[];
  
  return docs.map(docToEvent);
}

/**
 * Get all markets belonging to an event
 */
export async function getEventMarkets(eventId: string): Promise<Market[]> {
  await ensureDb();
  
  const docs = await marketsCollection
    .find({ eventId })
    .sort({ outcomeIndex: 1 })
    .toArray() as MarketDoc[];
  
  return docs.map(docToMarket);
}

/**
 * Activate an event and all its markets
 */
export async function activateEvent(
  id: string,
  contractAddress: string,
  marketActivations: Array<{
    marketId: string;
    yesCategory: string;
    noCategory: string;
    yesPrice: number;
    noPrice: number;
  }>
): Promise<Event | null> {
  await ensureDb();
  
  const now = Date.now();
  
  // Update each market
  for (const activation of marketActivations) {
    await marketsCollection.updateOne(
      { _id: activation.marketId },
      {
        $set: {
          status: 'active',
          yesCategory: activation.yesCategory,
          noCategory: activation.noCategory,
          contractAddress,
          lastYesPrice: activation.yesPrice,
          lastNoPrice: activation.noPrice,
          activatedAt: now,
        },
      }
    );
  }
  
  // Update the event
  await eventsCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'active',
        contractAddress,
        activatedAt: now,
      },
    }
  );
  
  console.log(`[DB] Activated event: ${id} with ${marketActivations.length} markets`);
  return getEvent(id);
}

/**
 * Resolve an event and all its markets atomically
 */
export async function resolveEvent(
  id: string,
  winningOutcome: number,
  resolutionTxid: string
): Promise<Event | null> {
  await ensureDb();
  
  const now = Date.now();
  const event = await getEvent(id);
  if (!event) return null;
  
  // Update all markets: winner gets outcome=1, losers get outcome=0
  for (let i = 0; i < event.market_ids.length; i++) {
    const marketId = event.market_ids[i];
    const isWinner = i === winningOutcome;
    
    await marketsCollection.updateOne(
      { _id: marketId },
      {
        $set: {
          status: 'resolved',
          outcome: isWinner ? 1 : 0,
          resolvedAt: now,
          resolutionTxid,
        },
      }
    );
  }
  
  // Update the event
  await eventsCollection.updateOne(
    { _id: id },
    {
      $set: {
        status: 'resolved',
        winningOutcome,
        resolvedAt: now,
        resolutionTxid,
      },
    }
  );
  
  const winnerName = event.outcomes[winningOutcome];
  console.log(`[DB] Resolved event: ${id} → "${winnerName}" wins (outcome ${winningOutcome})`);
  return getEvent(id);
}

/**
 * Get event with all its markets populated
 */
export async function getEventWithMarkets(id: string): Promise<{ event: Event; markets: Market[] } | null> {
  const event = await getEvent(id);
  if (!event) return null;
  
  const markets = await getEventMarkets(id);
  return { event, markets };
}

/**
 * Calculate implied probabilities for an event
 * Returns the sum of all YES prices (should be ~1.0 for fair pricing)
 */
export async function getEventProbabilities(id: string): Promise<{
  outcomes: Array<{ name: string; probability: number; marketId: string }>;
  total: number;
  arbitrageOpportunity: boolean;
} | null> {
  const result = await getEventWithMarkets(id);
  if (!result) return null;
  
  const { event, markets } = result;
  
  const outcomes = markets.map((market, i) => ({
    name: event.outcomes[i],
    probability: market.last_yes_price ?? 0,
    marketId: market.id,
  }));
  
  const total = outcomes.reduce((sum, o) => sum + o.probability, 0);
  
  // Arbitrage exists if probabilities don't sum to ~1.0 (with 5% tolerance)
  const arbitrageOpportunity = Math.abs(total - 1.0) > 0.05;
  
  return {
    outcomes,
    total,
    arbitrageOpportunity,
  };
}

// =============================================================================
// Redemption Functions
// =============================================================================

/**
 * Record a new redemption
 */
export async function recordRedemption(
  marketId: string,
  userAddress: string,
  tokenType: 'yes' | 'no',
  amount: string,
  musdReceived: string,
  txid: string,
): Promise<Redemption> {
  await ensureDb();

  const now = Date.now();
  const doc: RedemptionDoc = {
    marketId,
    userAddress,
    tokenType,
    amount,
    musdReceived,
    txid,
    createdAt: now,
  };

  const result = await redemptionsCollection.insertOne(doc);
  console.log(`[DB] Recorded redemption: ${txid} for market ${marketId} (user: ${userAddress.slice(0, 12)}...)`);

  return {
    id: result.insertedId.toString(),
    market_id: marketId,
    user_address: userAddress,
    token_type: tokenType,
    amount,
    musd_received: musdReceived,
    txid,
    created_at: now,
  };
}

/**
 * Get redemptions for a specific user and market
 */
export async function getRedemptionsByUserAndMarket(
  marketId: string,
  userAddress: string,
): Promise<Redemption[]> {
  await ensureDb();

  const docs = await redemptionsCollection
    .find({ marketId, userAddress })
    .sort({ createdAt: -1 })
    .toArray() as (RedemptionDoc & { _id: ObjectId })[];

  return docs.map(docToRedemption);
}

/**
 * Get all redemptions for a user
 */
export async function getRedemptionsByUser(
  userAddress: string,
  limit: number = 100,
): Promise<Redemption[]> {
  await ensureDb();

  const docs = await redemptionsCollection
    .find({ userAddress })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray() as (RedemptionDoc & { _id: ObjectId })[];

  return docs.map(docToRedemption);
}

/**
 * Get all redemptions for a market
 */
export async function getRedemptionsByMarket(
  marketId: string,
  limit: number = 100,
): Promise<Redemption[]> {
  await ensureDb();

  const docs = await redemptionsCollection
    .find({ marketId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray() as (RedemptionDoc & { _id: ObjectId })[];

  return docs.map(docToRedemption);
}

// =============================================================================
// Derivation Counter Functions (for MarketManager wallet indices)
// =============================================================================

/**
 * Get and increment the next available derivation index for a market type
 * Uses atomic findOneAndUpdate to prevent race conditions
 *
 * @param type - 'binary' for standalone markets, 'linked' for linked submarkets
 * @returns The next available index (0-based)
 */
export async function getNextDerivationIndex(type: 'binary' | 'linked'): Promise<number> {
  await ensureDb();

  const result = await derivationCountersCollection.findOneAndUpdate(
    { _id: type },
    { $inc: { nextIndex: 1 } },
    { upsert: true, returnDocument: 'after' }
  );

  // The result contains the AFTER state, so subtract 1 to get the index we're using
  const index = (result?.nextIndex ?? 1) - 1;
  console.log(`[DB] Allocated derivation index: ${type}/${index}`);
  return index;
}

/**
 * Allocate multiple derivation indices at once (for linked markets)
 * More efficient than calling getNextDerivationIndex N times
 *
 * @param type - Market type ('binary' or 'linked')
 * @param count - Number of indices to allocate
 * @returns Array of allocated indices
 */
export async function allocateDerivationIndices(
  type: 'binary' | 'linked',
  count: number
): Promise<number[]> {
  await ensureDb();

  if (count <= 0) {
    return [];
  }

  const result = await derivationCountersCollection.findOneAndUpdate(
    { _id: type },
    { $inc: { nextIndex: count } },
    { upsert: true, returnDocument: 'after' }
  );

  const lastIndex = (result?.nextIndex ?? count) - 1;
  const firstIndex = lastIndex - count + 1;

  const indices = Array.from({ length: count }, (_, i) => firstIndex + i);
  console.log(`[DB] Allocated ${count} derivation indices: ${type}/${firstIndex}-${lastIndex}`);
  return indices;
}

/**
 * Get the current state of derivation counters (for debugging/monitoring)
 */
export async function getDerivationCounterState(): Promise<{
  binary: number;
  linked: number;
}> {
  await ensureDb();

  const binaryDoc = await derivationCountersCollection.findOne({ _id: 'binary' });
  const linkedDoc = await derivationCountersCollection.findOne({ _id: 'linked' });

  return {
    binary: binaryDoc?.nextIndex ?? 0,
    linked: linkedDoc?.nextIndex ?? 0,
  };
}

/**
 * Set derivation counter to a specific value (for migration scripts)
 * WARNING: Only use this during initial migration!
 */
export async function setDerivationCounter(type: 'binary' | 'linked', value: number): Promise<void> {
  await ensureDb();

  await derivationCountersCollection.updateOne(
    { _id: type },
    { $set: { nextIndex: value } },
    { upsert: true }
  );

  console.log(`[DB] Set derivation counter: ${type} = ${value}`);
}

/**
 * Update a market with derivation info
 */
export async function updateMarketDerivationInfo(
  marketId: string,
  derivationInfo: {
    walletDerivationIndex: number;
    walletDerivationType: 'binary' | 'linked';
    publicKeyHash: string;
  }
): Promise<Market | null> {
  await ensureDb();

  await marketsCollection.updateOne(
    { _id: marketId },
    {
      $set: {
        walletDerivationIndex: derivationInfo.walletDerivationIndex,
        walletDerivationType: derivationInfo.walletDerivationType,
        publicKeyHash: derivationInfo.publicKeyHash,
      },
    }
  );

  console.log(
    `[DB] Updated market ${marketId} with derivation info: ` +
      `${derivationInfo.walletDerivationType}/${derivationInfo.walletDerivationIndex}`
  );
  return getMarket(marketId);
}

/**
 * Update off-chain market metadata fields
 *
 * Only updates fields that are explicitly provided (undefined fields are skipped).
 * Pass null to clear a field.
 */
export async function updateMarketMetadata(
  id: string,
  fields: {
    question?: string;
    category?: string | null;
    subcategory?: string | null;
    description?: string | null;
    resolutionDate?: number | null;
    resolutionCriteria?: string | null;
    groupName?: string | null;
  }
): Promise<Market | null> {
  await ensureDb();

  // Build $set object only for fields that are explicitly provided
  const updates: Record<string, unknown> = {};
  if (fields.question !== undefined) updates.question = fields.question;
  if (fields.category !== undefined) updates.category = fields.category;
  if (fields.subcategory !== undefined) updates.subcategory = fields.subcategory;
  if (fields.description !== undefined) updates.description = fields.description;
  if (fields.resolutionDate !== undefined) updates.resolutionDate = fields.resolutionDate;
  if (fields.resolutionCriteria !== undefined) updates.resolutionCriteria = fields.resolutionCriteria;
  if (fields.groupName !== undefined) updates.groupName = fields.groupName;

  if (Object.keys(updates).length === 0) {
    return getMarket(id);
  }

  const result = await marketsCollection.updateOne({ _id: id }, { $set: updates });
  if (result.matchedCount === 0) {
    return null;
  }

  console.log(`[DB] Updated market metadata for ${id}: ${Object.keys(updates).join(', ')}`);
  return getMarket(id);
}

/**
 * Get all markets with derivation info (for loading MarketManagers on startup)
 */
export async function getMarketsWithDerivation(): Promise<Market[]> {
  await ensureDb();

  const docs = await marketsCollection
    .find({ walletDerivationIndex: { $ne: null } })
    .sort({ createdAt: -1 })
    .toArray() as MarketDoc[];

  return docs.map(docToMarket);
}

/**
 * Get all markets without derivation info (legacy markets)
 */
export async function getMarketsWithoutDerivation(): Promise<Market[]> {
  await ensureDb();

  const docs = await marketsCollection
    .find({ walletDerivationIndex: null })
    .sort({ createdAt: -1 })
    .toArray() as MarketDoc[];

  return docs.map(docToMarket);
}

// =============================================================================
// Trading Fees Functions
// =============================================================================

/**
 * Record trading fees collected from a match
 *
 * Called after a successful distribution to track maker/taker fees.
 */
export async function recordTradingFees(
  marketId: string,
  match: DbMintingMatch,
  yesFee: bigint,
  noFee: bigint,
): Promise<void> {
  await ensureDb();

  const doc: TradingFeeDoc = {
    marketId,
    yesOrderId: match.yesOrder.id,
    noOrderId: match.noOrder.id,
    yesFeeAmount: yesFee.toString(),
    noFeeAmount: noFee.toString(),
    yesMakerOrTaker: match.yesMakerOrTaker,
    noMakerOrTaker: match.noMakerOrTaker,
    createdAt: Date.now(),
  };

  await tradingFeesCollection.insertOne(doc);
  console.log(
    `[DB] Recorded trading fees: YES ${yesFee} (${match.yesMakerOrTaker}), ` +
    `NO ${noFee} (${match.noMakerOrTaker}), market ${marketId}`
  );
}

/**
 * Get total fees collected for a market
 */
export async function getTotalFeesForMarket(marketId: string): Promise<{ totalYesFees: bigint; totalNoFees: bigint; totalFees: bigint }> {
  await ensureDb();

  const docs = await tradingFeesCollection.find({ marketId }).toArray() as TradingFeeDoc[];

  let totalYesFees = 0n;
  let totalNoFees = 0n;

  for (const doc of docs) {
    totalYesFees += BigInt(doc.yesFeeAmount);
    totalNoFees += BigInt(doc.noFeeAmount);
  }

  return {
    totalYesFees,
    totalNoFees,
    totalFees: totalYesFees + totalNoFees,
  };
}

/**
 * Get all trading fees (for analytics/reporting)
 */
export async function getAllTradingFees(): Promise<TradingFee[]> {
  await ensureDb();

  const docs = await tradingFeesCollection.find({}).sort({ createdAt: -1 }).toArray() as TradingFeeDoc[];

  return docs.map(doc => ({
    id: doc._id?.toString() || '',
    market_id: doc.marketId,
    yes_order_id: doc.yesOrderId,
    no_order_id: doc.noOrderId,
    yes_fee_amount: doc.yesFeeAmount,
    no_fee_amount: doc.noFeeAmount,
    yes_maker_or_taker: doc.yesMakerOrTaker,
    no_maker_or_taker: doc.noMakerOrTaker,
    created_at: doc.createdAt,
  }));
}

// =============================================================================
// Redemption Fee Tracking (Flat Fee Model)
// =============================================================================

/**
 * Record redemption fee collected
 *
 * Called after successful redemption to track fees for analytics.
 */
export async function recordRedemptionFee(
  marketId: string,
  userAddress: string,
  tokenType: 'yes' | 'no',
  tokensRedeemed: bigint,
  grossPayout: bigint,
  feeAmount: bigint,
  feeRate: number,
  netPayout: bigint,
  redemptionTxid: string,
): Promise<void> {
  await ensureDb();

  const doc: RedemptionFeeDoc = {
    marketId,
    userAddress,
    tokenType,
    tokensRedeemed: tokensRedeemed.toString(),
    grossPayout: grossPayout.toString(),
    feeAmount: feeAmount.toString(),
    feeRate,
    netPayout: netPayout.toString(),
    redemptionTxid,
    createdAt: Date.now(),
  };

  await redemptionFeesCollection.insertOne(doc);

  console.log(
    `[DB] Recorded redemption fee: ${userAddress} redeemed ${tokensRedeemed} ${tokenType.toUpperCase()}, ` +
    `gross ${grossPayout}, fee ${feeAmount} (${feeRate * 100}%), market ${marketId}`
  );
}

/**
 * Get total redemption fees collected for a market
 */
export async function getTotalRedemptionFeesForMarket(marketId: string): Promise<{
  totalFees: bigint;
  redemptionCount: number;
}> {
  await ensureDb();

  const docs = await redemptionFeesCollection.find({ marketId }).toArray();

  let totalFees = 0n;

  for (const doc of docs) {
    totalFees += BigInt(doc.feeAmount);
  }

  return {
    totalFees,
    redemptionCount: docs.length,
  };
}

/**
 * Get all redemption fees for a user
 */
export async function getRedemptionFeesByUser(userAddress: string): Promise<RedemptionFee[]> {
  await ensureDb();

  const docs = await redemptionFeesCollection.find({ userAddress }).sort({ createdAt: -1 }).toArray();

  return docs.map(doc => ({
    id: doc._id?.toString() || '',
    market_id: doc.marketId,
    user_address: doc.userAddress,
    token_type: doc.tokenType,
    tokens_redeemed: doc.tokensRedeemed,
    gross_payout: doc.grossPayout,
    fee_amount: doc.feeAmount,
    fee_rate: doc.feeRate,
    net_payout: doc.netPayout,
    redemption_txid: doc.redemptionTxid,
    created_at: doc.createdAt,
  }));
}

// Initialize on module load
initDb().catch(console.error);

// Export for cleanup if needed
export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    console.log('[DB] MongoDB connection closed');
  }
}
