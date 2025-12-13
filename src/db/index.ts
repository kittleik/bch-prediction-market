import { MongoClient, Db, Collection, ObjectId } from 'mongodb';

// MongoDB connection string
const MONGO_URI = 'mongodb://10.0.0.114:27027/bchpredict';
const DB_NAME = 'bchpredict';

// MongoDB client and database
let client: MongoClient;
let db: Db;
let marketsCollection: Collection;
let tradesCollection: Collection;
let ordersCollection: Collection;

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
}

export interface Trade {
  id: number | string;
  market_id: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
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
  status: 'open' | 'filled' | 'partial' | 'cancelled';
  filled_amount: string;
  created_at: number;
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
}

interface TradeDoc {
  _id?: ObjectId;
  marketId: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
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
  status: 'open' | 'filled' | 'partial' | 'cancelled';
  filledAmount: string;
  createdAt: number;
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
    
    // Create indexes
    await marketsCollection.createIndex({ createdAt: -1 });
    await tradesCollection.createIndex({ marketId: 1 });
    await tradesCollection.createIndex({ createdAt: -1 });
    await ordersCollection.createIndex({ marketId: 1 });
    await ordersCollection.createIndex({ maker: 1 });
    await ordersCollection.createIndex({ status: 1 });
    await ordersCollection.createIndex({ createdAt: -1 });
    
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

export async function createMarket(id: string, question: string): Promise<Market> {
  await ensureDb();
  
  const now = Date.now();
  const doc: MarketDoc = {
    _id: id,
    question,
    status: 'pending',
    yesCategory: null,
    noCategory: null,
    contractAddress: null,
    lastYesPrice: null,
    lastNoPrice: null,
    createdAt: now,
    activatedAt: null,
  };
  
  await marketsCollection.insertOne(doc);
  console.log(`[DB] Created market: ${id}`);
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
  yesPrice: number,
  noPrice: number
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
  
  console.log(`[DB] Activated market: ${id} (YES: $${yesPrice.toFixed(2)}, NO: $${noPrice.toFixed(2)})`);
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

export async function recordTrade(
  marketId: string,
  side: 'yes' | 'no',
  price: number,
  amount: number,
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
    maker,
    taker: taker || null,
    txHash: txHash || null,
    createdAt: now,
  };
  
  const result = await tradesCollection.insertOne(doc);
  console.log(`[DB] Recorded trade: ${side.toUpperCase()} ${amount} @ $${price.toFixed(2)} for market ${marketId}`);
  
  return {
    id: result.insertedId.toString(),
    market_id: marketId,
    side,
    price,
    amount,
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
}): Promise<Order> {
  await ensureDb();
  
  const now = Date.now();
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
    status: 'open',
    filledAmount: '0',
    createdAt: now,
  };
  
  await ordersCollection.insertOne(doc);
  console.log(`[DB] Created order: ${order.id} (${order.tokenType.toUpperCase()} ${order.side.toUpperCase()})`);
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

export async function getOrdersByMaker(maker: string, status?: 'open' | 'filled' | 'partial' | 'cancelled'): Promise<Order[]> {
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
  status: 'open' | 'filled' | 'partial' | 'cancelled',
  filledAmount?: string
): Promise<Order | null> {
  await ensureDb();
  
  const updateFields: any = { status };
  if (filledAmount !== undefined) {
    updateFields.filledAmount = filledAmount;
  }
  
  await ordersCollection.updateOne(
    { _id: id },
    { $set: updateFields }
  );
  
  console.log(`[DB] Updated order ${id}: status=${status}${filledAmount ? `, filled=${filledAmount}` : ''}`);
  return getOrder(id);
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

// Initialize on module load
initDb().catch(console.error);

// Export for cleanup if needed
export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    console.log('[DB] MongoDB connection closed');
  }
}
