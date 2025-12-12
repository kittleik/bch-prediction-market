import Database from 'better-sqlite3';
import path from 'path';

// Database file location
const DB_PATH = path.join(process.cwd(), 'data', 'prediction-market.db');

// Initialize database
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

// Create tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS markets (
    id TEXT PRIMARY KEY,
    question TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    yes_category TEXT,
    no_category TEXT,
    contract_address TEXT,
    last_yes_price REAL,
    last_no_price REAL,
    created_at INTEGER,
    activated_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id TEXT NOT NULL,
    side TEXT NOT NULL,
    price REAL NOT NULL,
    amount INTEGER NOT NULL,
    maker TEXT NOT NULL,
    taker TEXT,
    tx_hash TEXT,
    created_at INTEGER,
    FOREIGN KEY (market_id) REFERENCES markets(id)
  );

  CREATE INDEX IF NOT EXISTS idx_trades_market_id ON trades(market_id);
  CREATE INDEX IF NOT EXISTS idx_trades_created_at ON trades(created_at);
`);

console.log('[DB] SQLite database initialized at:', DB_PATH);

// Types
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
  id: number;
  market_id: string;
  side: 'yes' | 'no';
  price: number;
  amount: number;
  maker: string;
  taker: string | null;
  tx_hash: string | null;
  created_at: number;
}

// Prepared statements
const insertMarket = db.prepare(`
  INSERT INTO markets (id, question, status, created_at)
  VALUES (?, ?, 'pending', ?)
`);

const getMarketById = db.prepare(`
  SELECT * FROM markets WHERE id = ?
`);

const updateMarketActivation = db.prepare(`
  UPDATE markets 
  SET status = 'active',
      yes_category = ?,
      no_category = ?,
      contract_address = ?,
      last_yes_price = ?,
      last_no_price = ?,
      activated_at = ?
  WHERE id = ?
`);

const updateMarketPrices = db.prepare(`
  UPDATE markets 
  SET last_yes_price = ?,
      last_no_price = ?
  WHERE id = ?
`);

const insertTrade = db.prepare(`
  INSERT INTO trades (market_id, side, price, amount, maker, taker, tx_hash, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);

const getTradesByMarket = db.prepare(`
  SELECT * FROM trades WHERE market_id = ? ORDER BY created_at DESC LIMIT ?
`);

const getAllMarkets = db.prepare(`
  SELECT * FROM markets ORDER BY created_at DESC
`);

// CRUD Functions
export function createMarket(id: string, question: string): Market {
  const now = Date.now();
  insertMarket.run(id, question, now);
  console.log(`[DB] Created market: ${id}`);
  return getMarket(id)!;
}

export function getMarket(id: string): Market | null {
  return getMarketById.get(id) as Market | null;
}

export function getAllMarketsFromDb(): Market[] {
  return getAllMarkets.all() as Market[];
}

export function activateMarket(
  id: string,
  yesCategory: string,
  noCategory: string,
  contractAddress: string,
  yesPrice: number,
  noPrice: number
): Market | null {
  const now = Date.now();
  updateMarketActivation.run(
    yesCategory,
    noCategory,
    contractAddress,
    yesPrice,
    noPrice,
    now,
    id
  );
  console.log(`[DB] Activated market: ${id} (YES: $${yesPrice.toFixed(2)}, NO: $${noPrice.toFixed(2)})`);
  return getMarket(id);
}

export function updatePrices(id: string, yesPrice: number, noPrice: number): void {
  updateMarketPrices.run(yesPrice, noPrice, id);
  console.log(`[DB] Updated prices for ${id}: YES=$${yesPrice.toFixed(2)}, NO=$${noPrice.toFixed(2)}`);
}

export function recordTrade(
  marketId: string,
  side: 'yes' | 'no',
  price: number,
  amount: number,
  maker: string,
  taker?: string,
  txHash?: string
): Trade {
  const now = Date.now();
  const result = insertTrade.run(
    marketId,
    side,
    price,
    amount,
    maker,
    taker || null,
    txHash || null,
    now
  );
  console.log(`[DB] Recorded trade: ${side.toUpperCase()} ${amount} @ $${price.toFixed(2)} for market ${marketId}`);
  return {
    id: result.lastInsertRowid as number,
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

export function getRecentTrades(marketId: string, limit: number = 50): Trade[] {
  return getTradesByMarket.all(marketId, limit) as Trade[];
}

// Export the database instance for advanced queries if needed
export { db };
