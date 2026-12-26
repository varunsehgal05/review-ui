import { MongoClient, type Db } from "mongodb";

declare global {
  var __sitescopeMongoPromise: Promise<MongoClient> | undefined;
  var __sitescopeMongoIndexesReady: Promise<void> | undefined;
}

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

export async function getMongoDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return null;

  if (!globalThis.__sitescopeMongoPromise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 6000,
    });
    globalThis.__sitescopeMongoPromise = client.connect().catch((err) => {
      globalThis.__sitescopeMongoPromise = undefined;
      throw err;
    });
  }

  const client = await globalThis.__sitescopeMongoPromise;
  const dbName = process.env.MONGODB_DB?.trim() || "sitescope";
  const db = client.db(dbName);

  if (!globalThis.__sitescopeMongoIndexesReady) {
    globalThis.__sitescopeMongoIndexesReady = Promise.all([
      db.collection("sitescope_users").createIndex({ email: 1 }, { unique: true }),
      db.collection("sitescope_requests").createIndex({ id: 1 }, { unique: true }),
      db.collection("sitescope_requests").createIndex({ ownerEmail: 1, createdAt: -1 }),
      db.collection("sitescope_reports").createIndex({ slug: 1 }, { unique: true }),
      db.collection("sitescope_reports").createIndex({ ownerEmail: 1, createdAt: -1 }),
      db.collection("sitescope_reports").createIndex({ visibility: 1, createdAt: -1 }),
      db.collection("sitescope_api_keys").createIndex({ id: 1 }, { unique: true }),
      db.collection("sitescope_api_keys").createIndex({ keyHash: 1 }, { unique: true }),
      db.collection("sitescope_comments").createIndex({ reportSlug: 1, createdAt: 1 }),
      db.collection("sitescope_monitors").createIndex({ id: 1 }, { unique: true }),
      db.collection("sitescope_magic_tokens").createIndex({ token: 1 }, { unique: true }),
    ])
      .then(() => undefined)
      .catch(() => {
        globalThis.__sitescopeMongoIndexesReady = undefined;
      });
  }

  await globalThis.__sitescopeMongoIndexesReady;
  return db;
}
