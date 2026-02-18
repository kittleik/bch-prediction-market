/**
 * One-off migration: rename subcategory "Soccer" → "Football" in all market documents.
 *
 * Usage:
 *   npx tsx scripts/migrate-soccer-to-football.ts
 *
 * Restart the coordinator after running so it reloads from DB.
 */

import { MongoClient } from 'mongodb';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/bchpredict';

async function main() {
  const client = new MongoClient(MONGO_URI);
  try {
    await client.connect();
    const db = client.db();
    const markets = db.collection('markets');

    const result = await markets.updateMany(
      { subcategory: 'Soccer' },
      { $set: { subcategory: 'Football' } },
    );

    console.log(`Migration complete: ${result.matchedCount} markets matched, ${result.modifiedCount} updated.`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
