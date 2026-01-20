/**
 * MongoDB Test Database Setup
 *
 * Uses mongodb-memory-server for isolated, fast integration tests.
 * Sets MONGO_URI env var before the DB module is loaded.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, Db } from 'mongodb';

let mongoServer: MongoMemoryServer | null = null;
let client: MongoClient | null = null;
let db: Db | null = null;

export interface TestDbContext {
  uri: string;
  db: Db;
  client: MongoClient;
}

/**
 * Start an in-memory MongoDB instance
 *
 * IMPORTANT: Call this BEFORE importing any modules that use the database.
 * This sets the MONGO_URI environment variable.
 */
export async function setupTestDb(): Promise<TestDbContext> {
  if (mongoServer) {
    throw new Error('Test database already running. Call teardownTestDb() first.');
  }

  // Start in-memory MongoDB
  mongoServer = await MongoMemoryServer.create({
    instance: {
      dbName: 'bchpredict-test',
    },
  });

  const uri = mongoServer.getUri();

  // Set env var BEFORE any db module is loaded
  process.env.MONGO_URI = uri;

  // Connect our test client
  client = new MongoClient(uri);
  await client.connect();
  db = client.db('bchpredict-test');

  console.log(`[TestDB] Started in-memory MongoDB at ${uri}`);

  return { uri, db, client };
}

/**
 * Get the test database instance
 */
export function getTestDb(): Db {
  if (!db) {
    throw new Error('Test database not initialized. Call setupTestDb() first.');
  }
  return db;
}

/**
 * Get the MongoDB URI for the test database
 */
export function getTestDbUri(): string {
  if (!mongoServer) {
    throw new Error('Test database not initialized. Call setupTestDb() first.');
  }
  return mongoServer.getUri();
}

/**
 * Clear all collections in the test database
 * Call this between tests to ensure isolation
 */
export async function clearTestDb(): Promise<void> {
  if (!db) {
    throw new Error('Test database not initialized. Call setupTestDb() first.');
  }

  const collections = await db.listCollections().toArray();
  for (const collection of collections) {
    await db.collection(collection.name).deleteMany({});
  }

  console.log(`[TestDB] Cleared ${collections.length} collections`);
}

/**
 * Stop the in-memory MongoDB instance
 */
export async function teardownTestDb(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
  }

  if (mongoServer) {
    await mongoServer.stop();
    mongoServer = null;
  }

  db = null;

  // Clean up env var
  delete process.env.MONGO_URI;

  console.log('[TestDB] Stopped in-memory MongoDB');
}

/**
 * Get collection for direct test assertions
 */
export function getCollection<T extends object>(name: string) {
  if (!db) {
    throw new Error('Test database not initialized. Call setupTestDb() first.');
  }
  return db.collection<T>(name);
}
