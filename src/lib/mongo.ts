import dns from "node:dns";
import { MongoClient, type Db } from "mongodb";

declare global {
  var __sitescopeMongoPromise: Promise<MongoClient> | undefined;
  var __sitescopeMongoIndexesReady: Promise<void> | undefined;
  var __sitescopeMongoCooldownUntil: number | undefined;
}

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

export async function getMongoDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return null;

  if (
    globalThis.__sitescopeMongoCooldownUntil &&
    Date.now() < globalThis.__sitescopeMongoCooldownUntil
  ) {
    return null;
  }

  try {
    if (!globalThis.__sitescopeMongoPromise) {
      const connectWithDnsFallback = async () => {
        const opts = {
          maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE || (process.env.VERCEL ? 12 : 10)),
          minPoolSize: 1,
          waitQueueTimeoutMS: 5000,
          maxIdleTimeMS: 30000,
          serverSelectionTimeoutMS: 4500,
        };
        try {
          return await new MongoClient(uri, opts).connect();
        } catch (err) {
          const msg = err instanceof Error ? err.message : "";
          if (!process.env.VERCEL && /querySrv\s+ECONNREFUSED/i.test(msg)) {
            dns.setServers(["8.8.8.8", "1.1.1.1"]);
            return await new MongoClient(uri, opts).connect();
          }
          throw err;
        }
      };
      globalThis.__sitescopeMongoPromise = connectWithDnsFallback().catch((err) => {
        globalThis.__sitescopeMongoPromise = undefined;
        globalThis.__sitescopeMongoCooldownUntil = Date.now() + 30_000;
        throw err;
      });
    }

    const client = await globalThis.__sitescopeMongoPromise;
    globalThis.__sitescopeMongoCooldownUntil = undefined;
    const dbName = process.env.MONGODB_DB?.trim() || "sitescope";
    const db = client.db(dbName);

    if (!globalThis.__sitescopeMongoIndexesReady) {
      globalThis.__sitescopeMongoIndexesReady = Promise.all([
        db.collection("sitescope_users").createIndex({ email: 1 }, { unique: true }),
        db.collection("sitescope_requests").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_requests").createIndex({ ownerEmail: 1, createdAt: -1 }),
        db.collection("sitescope_requests").createIndex({ status: 1, updatedAt: -1 }),
        db.collection("sitescope_requests").createIndex({ ownerEmail: 1, status: 1, createdAt: -1 }),
        db.collection("sitescope_requests").createIndex({ url: 1, status: 1 }),
        db.collection("sitescope_reports").createIndex({ slug: 1 }, { unique: true }),
        db.collection("sitescope_reports").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_reports").createIndex({ ownerEmail: 1, createdAt: -1 }),
        db.collection("sitescope_reports").createIndex({ visibility: 1, createdAt: -1 }),
        db.collection("sitescope_api_keys").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_api_keys").createIndex({ keyHash: 1 }, { unique: true }),
        db.collection("sitescope_comments").createIndex({ reportSlug: 1, createdAt: 1 }),
        db.collection("sitescope_monitors").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_magic_tokens").createIndex({ token: 1 }, { unique: true }),
        db.collection("sitescope_profiles").createIndex({ email: 1 }, { unique: true }),
        db.collection("sitescope_profiles").createIndex({ handle: 1 }, { unique: true }),
        db.collection("sitescope_leaderboard").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_leaderboard").createIndex({ reportSlug: 1 }, { unique: true }),
        db.collection("sitescope_leaderboard").createIndex({ domain: 1, points: -1 }),
        db.collection("sitescope_leaderboard").createIndex({ ownerEmail: 1, publishedAt: -1 }),
        db.collection("sitescope_follows").createIndex({ followerEmail: 1, targetEmail: 1 }, { unique: true }),
        db.collection("sitescope_follows").createIndex({ targetEmail: 1 }),
        db.collection("sitescope_bans").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_bans").createIndex({ active: 1, targetEmail: 1 }),
        db.collection("sitescope_telemetry").createIndex({ email: 1 }, { unique: true }),
        db.collection("sitescope_projects").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_projects").createIndex({ ownerEmail: 1, updatedAt: -1 }),
        db.collection("sitescope_batches").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_batches").createIndex({ ownerEmail: 1, createdAt: -1 }),
        db.collection("sitescope_user_webhooks").createIndex({ id: 1 }, { unique: true }),
        db.collection("sitescope_user_webhooks").createIndex({ ownerEmail: 1, createdAt: -1 }),
      ])
        .then(() => undefined)
        .catch(() => {
          globalThis.__sitescopeMongoIndexesReady = undefined;
        });
    }

    await globalThis.__sitescopeMongoIndexesReady;
    return db;
  } catch {
    globalThis.__sitescopeMongoCooldownUntil = Date.now() + 30_000;
    return null;
  }
}
