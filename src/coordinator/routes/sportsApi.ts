/**
 * Sports API Routes
 *
 * Proxies data from the oracle_sports_db MongoDB to the frontend.
 * Uses a separate MongoDB connection from the main bchpredict DB.
 *
 * Routes:
 *   GET /matches - List upcoming matches (optionally filtered by sportKey)
 */

import { Hono } from 'hono';
import { MongoClient, type Db, type Collection } from 'mongodb';

const ORACLE_MONGO_URI = process.env.ORACLE_MONGO_URI || 'mongodb://10.0.0.114:27027/oracle_sports_db';
const ORACLE_DB_NAME = 'oracle_sports_db';

let oracleClient: MongoClient | null = null;
let oracleDb: Db | null = null;

async function getOracleDb(): Promise<Db> {
  if (oracleDb) return oracleDb;

  oracleClient = new MongoClient(ORACLE_MONGO_URI);
  await oracleClient.connect();
  oracleDb = oracleClient.db(ORACLE_DB_NAME);
  console.log('[SportsAPI] Connected to oracle_sports_db');
  return oracleDb;
}

interface MatchDoc {
  eventId: string;
  sportKey: string;
  sportTitle: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: Date;
  status: string;
  completed: boolean;
  homeScore: number | null;
  awayScore: number | null;
  result: string | null;
}

export const sportsApiRoutes = new Hono();

/**
 * GET /matches
 *
 * Returns upcoming matches from the oracle sports database.
 * Query params:
 *   - sportKey: filter by sport (e.g., "soccer_epl")
 *   - includeAll: if "true", include past/completed matches too
 */
sportsApiRoutes.get('/matches', async (c) => {
  try {
    const db = await getOracleDb();
    const matchesCollection: Collection<MatchDoc> = db.collection('matches');

    const sportKey = c.req.query('sportKey');
    const includeAll = c.req.query('includeAll') === 'true';

    const filter: Record<string, any> = {};

    if (sportKey) {
      filter.sportKey = sportKey;
    }

    if (!includeAll) {
      filter.status = 'scheduled';
      filter.commenceTime = { $gte: new Date() };
    }

    const matches = await matchesCollection
      .find(filter)
      .sort({ commenceTime: 1 })
      .limit(50)
      .toArray();

    const shaped = matches.map((m) => ({
      eventId: m.eventId,
      sportKey: m.sportKey,
      sportTitle: m.sportTitle,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      commenceTime: m.commenceTime instanceof Date
        ? m.commenceTime.toISOString()
        : String(m.commenceTime),
      status: m.status,
      completed: m.completed,
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      result: m.result,
    }));

    return c.json({ matches: shaped, count: shaped.length });
  } catch (err: any) {
    console.error('[SportsAPI] Failed to fetch matches:', err.message);
    return c.json({ error: 'Failed to fetch matches from oracle database', detail: err.message }, 500);
  }
});
