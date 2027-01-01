import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { Redis } from "@upstash/redis";
import { del, list, put } from "@vercel/blob";
import { ADMIN_EMAIL, isAdminEmail, verifyAdminPassword } from "@/lib/admin";
import { getMongoDb } from "@/lib/mongo";
import type {
  ApiKeyRecord,
  AuditProjectRecord,
  AuditRecipeRecord,
  BatchAuditRecord,
  ChangeInboxItem,
  FeedbackStatus,
  FindingFeedbackRecord,
  FleetClientAssignment,
  GuestTrialRecord,
  JourneyMonitorRecord,
  LeaderboardDomain,
  LeaderboardEntry,
  NoteComment,
  PublicUserProfile,
  ReleaseGuardianRun,
  ReportData,
  ReportVisibility,
  ReviewRequestRecord,
  RumMetricSample,
  RumSummary,
  ScheduledMonitor,
  UserBanRecord,
  UserFeedbackRecord,
  UserSettings,
  UserTelemetryRecord,
  UserWebhookRecord,
  VerifiedDomainRecord,
} from "@/types/review";

const DATA_ROOT = process.env.VERCEL
  ? path.join("/tmp", "sitescope-data")
  : path.join(process.cwd(), "data");
const REQUESTS_DIR = path.join(DATA_ROOT, "requests");
const REPORTS_DIR = path.join(DATA_ROOT, "reports");
const IMAGES_DIR = path.join(DATA_ROOT, "images");
const MAGIC_TOKENS_DIR = path.join(DATA_ROOT, "magic-tokens");
const USERS_DIR = path.join(DATA_ROOT, "users");
const COMMENTS_DIR = path.join(DATA_ROOT, "comments");
const MONITORS_DIR = path.join(DATA_ROOT, "monitors");
const API_KEYS_DIR = path.join(DATA_ROOT, "api-keys");
const FEEDBACK_DIR = path.join(DATA_ROOT, "feedback");
const PROFILES_DIR = path.join(DATA_ROOT, "profiles");
const LEADERBOARD_DIR = path.join(DATA_ROOT, "leaderboard");
const FOLLOWS_FILE = path.join(DATA_ROOT, "follows.json");
const BANS_DIR = path.join(DATA_ROOT, "bans");
const TELEMETRY_DIR = path.join(DATA_ROOT, "telemetry");
const PROJECTS_DIR = path.join(DATA_ROOT, "projects");
const BATCHES_DIR = path.join(DATA_ROOT, "batches");
const USER_WEBHOOKS_DIR = path.join(DATA_ROOT, "user-webhooks");
const VERIFIED_DOMAINS_DIR = path.join(DATA_ROOT, "verified-domains");
const FINDING_FEEDBACK_DIR = path.join(DATA_ROOT, "finding-feedback");
const RUM_DIR = path.join(DATA_ROOT, "rum");
const RECIPES_DIR = path.join(DATA_ROOT, "recipes");
const JOURNEYS_DIR = path.join(DATA_ROOT, "journeys");
const CHANGE_INBOX_DIR = path.join(DATA_ROOT, "change-inbox");
const GUARDIAN_DIR = path.join(DATA_ROOT, "release-guardian");
const FLEET_CLIENTS_DIR = path.join(DATA_ROOT, "fleet-clients");
const GUEST_TRIALS_DIR = path.join(DATA_ROOT, "guest-trials");

let schemaReadyPromise: Promise<void> | null = null;

function getDbUrl(): string | null {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
}

function getSql() {
  const url = getDbUrl();
  if (!url) return null;
  return neon(url);
}

async function ensureSchema() {
  const sql = getSql();
  if (!sql) return null;

  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_users (
          email TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          password_hash TEXT,
          provider TEXT NOT NULL DEFAULT 'credentials',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_requests (
          id TEXT PRIMARY KEY,
          owner_email TEXT NOT NULL,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_requests_owner
        ON sitescope_requests (owner_email)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_reports (
          slug TEXT PRIMARY KEY,
          id TEXT NOT NULL,
          owner_email TEXT NOT NULL,
          visibility TEXT NOT NULL DEFAULT 'private',
          shared_with JSONB NOT NULL DEFAULT '[]'::jsonb,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_reports_owner
        ON sitescope_reports (owner_email)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_magic_tokens (
          token TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          expires_at BIGINT NOT NULL
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_comments (
          id TEXT PRIMARY KEY,
          report_slug TEXT NOT NULL,
          note_index TEXT NOT NULL,
          author_email TEXT NOT NULL,
          author_name TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_comments_slug
        ON sitescope_comments (report_slug)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_monitors (
          id TEXT PRIMARY KEY,
          owner_email TEXT NOT NULL,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_api_keys (
          id TEXT PRIMARY KEY,
          key_hash TEXT NOT NULL UNIQUE,
          prefix TEXT NOT NULL,
          owner_email TEXT NOT NULL,
          label TEXT NOT NULL,
          last_used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_feedback (
          id TEXT PRIMARY KEY,
          user_email TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_feedback_created
        ON sitescope_feedback (created_at DESC)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_profiles (
          email TEXT PRIMARY KEY,
          handle TEXT NOT NULL UNIQUE,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_leaderboard (
          id TEXT PRIMARY KEY,
          report_slug TEXT NOT NULL UNIQUE,
          owner_email TEXT NOT NULL,
          domain TEXT NOT NULL,
          points INTEGER NOT NULL DEFAULT 0,
          published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          data JSONB NOT NULL
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_leaderboard_domain_points
        ON sitescope_leaderboard (domain, points DESC)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_follows (
          follower_email TEXT NOT NULL,
          target_email TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (follower_email, target_email)
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_follows_target
        ON sitescope_follows (target_email)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_bans (
          id TEXT PRIMARY KEY,
          target_email TEXT,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_sitescope_bans_active
        ON sitescope_bans (active, target_email)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS sitescope_telemetry (
          email TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  await schemaReadyPromise;
  return sql;
}

export function getRedisClient(): Redis | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    return new Redis({ url, token });
  }
  return null;
}

const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN);

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function sanitizeEmailKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9@._-]/g, "_");
}

export function generateId(bytes = 4): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function slugifyReportName(targetUrl: string, version = 1): string {
  try {
    const parsed = new URL(targetUrl);
    const hostSlug = parsed.hostname
      .replace(/^www\./, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
    const pathPart = parsed.pathname
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase()
      .slice(0, 24);
    const suffix = generateId(2);
    const verSuffix = version > 1 ? `-v${version}` : "";
    return `review-${hostSlug}${pathPart ? `-${pathPart}` : ""}${verSuffix}-${suffix}`;
  } catch {
    return `review-${generateId(4)}`;
  }
}

/* ---------------- Users & Password Hashing ---------------- */

export interface StoredUser {
  email: string;
  name: string;
  passwordHash?: string;
  provider: string;
  createdAt: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export async function getUserByEmail(email: string): Promise<StoredUser | null> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<StoredUser>("sitescope_users")
      .findOne({ email: normalized });
    if (doc) {
      return {
        email: doc.email,
        name: doc.name,
        passwordHash: doc.passwordHash,
        provider: doc.provider,
        createdAt: doc.createdAt,
      };
    }
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT email, name, password_hash, provider, created_at
      FROM sitescope_users
      WHERE email = ${normalized}
      LIMIT 1
    `) as Array<{
      email: string;
      name: string;
      password_hash: string | null;
      provider: string;
      created_at: string;
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash ?? undefined,
      provider: row.provider,
      createdAt: String(row.created_at),
    };
  }

  try {
    const raw = await fs.readFile(
      path.join(USERS_DIR, `${sanitizeEmailKey(normalized)}.json`),
      "utf-8"
    );
    return JSON.parse(raw) as StoredUser;
  } catch {
    return null;
  }
}

export async function createUserAccount(params: {
  email: string;
  name: string;
  password: string;
}): Promise<StoredUser> {
  const normalized = params.email.trim().toLowerCase();
  const existing = await getUserByEmail(normalized);
  if (existing) {
    throw new Error("An account with this email already exists.");
  }

  const user: StoredUser = {
    email: normalized,
    name: params.name.trim() || normalized.split("@")[0],
    passwordHash: hashPassword(params.password),
    provider: "credentials",
    createdAt: new Date().toISOString(),
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_users").updateOne(
      { email: user.email },
      { $setOnInsert: user },
      { upsert: true }
    );
    return user;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_users (email, name, password_hash, provider)
      VALUES (${user.email}, ${user.name}, ${user.passwordHash}, ${user.provider})
    `;
    return user;
  }

  await ensureDir(USERS_DIR);
  await fs.writeFile(
    path.join(USERS_DIR, `${sanitizeEmailKey(normalized)}.json`),
    JSON.stringify(user, null, 2),
    "utf-8"
  );
  return user;
}

export async function verifyUserCredentials(
  email: string,
  password: string
): Promise<StoredUser | null> {
  const normalized = email.trim().toLowerCase();
  const user = await getUserByEmail(normalized);

  if (isAdminEmail(normalized)) {
    const matchesStored =
      Boolean(user?.passwordHash) &&
      verifyPasswordHash(password, user!.passwordHash!);
    const matchesAdminPolicy = verifyAdminPassword(password);
    if (!matchesStored && !matchesAdminPolicy) {
      return null;
    }

    if (!user || !user.passwordHash) {
      const adminUser: StoredUser = {
        email: normalized,
        name:
          user?.name ||
          (normalized === ADMIN_EMAIL ? "Varun Sehgal" : "SiteScope Admin"),
        passwordHash: hashPassword(password),
        provider: user?.provider || "credentials",
        createdAt: user?.createdAt || new Date().toISOString(),
      };
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo
          .collection("sitescope_users")
          .updateOne({ email: normalized }, { $set: adminUser }, { upsert: true });
      }
      const sql = await ensureSchema();
      if (sql) {
        await sql`
          INSERT INTO sitescope_users (email, name, password_hash, provider, created_at)
          VALUES (${adminUser.email}, ${adminUser.name}, ${adminUser.passwordHash}, ${adminUser.provider}, ${adminUser.createdAt}::timestamptz)
          ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        `;
      } else if (!mongo) {
        await ensureDir(USERS_DIR);
        await fs.writeFile(
          path.join(USERS_DIR, `${sanitizeEmailKey(normalized)}.json`),
          JSON.stringify(adminUser, null, 2),
          "utf-8"
        );
      }
      return adminUser;
    }
    return user;
  }

  if (!user || !user.passwordHash) return null;
  const ok = verifyPasswordHash(password, user.passwordHash);
  return ok ? user : null;
}

export async function upsertOAuthUser(
  email: string,
  name: string,
  provider: string
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_users").updateOne(
      { email: normalized },
      {
        $setOnInsert: {
          email: normalized,
          name: name || normalized.split("@")[0],
          provider,
          createdAt: new Date().toISOString(),
        },
      },
      { upsert: true }
    );
    return;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_users (email, name, provider)
      VALUES (${normalized}, ${name || normalized.split("@")[0]}, ${provider})
      ON CONFLICT (email) DO NOTHING
    `;
    return;
  }
  const existing = await getUserByEmail(normalized);
  if (!existing) {
    await ensureDir(USERS_DIR);
    await fs.writeFile(
      path.join(USERS_DIR, `${sanitizeEmailKey(normalized)}.json`),
      JSON.stringify(
        {
          email: normalized,
          name: name || normalized.split("@")[0],
          provider,
          createdAt: new Date().toISOString(),
        } satisfies StoredUser,
        null,
        2
      ),
      "utf-8"
    );
  }
}

/* ---------------- Requests ---------------- */

export async function saveRequest(req: ReviewRequestRecord): Promise<void> {
  const email = req.ownerEmail.trim().toLowerCase();
  const normalizedReq: ReviewRequestRecord = { ...req, ownerEmail: email };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_requests")
      .updateOne(
        { id: sanitizeId(normalizedReq.id) },
        { $set: normalizedReq },
        { upsert: true }
      );
    return;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_requests (id, owner_email, data)
      VALUES (${sanitizeId(req.id)}, ${email}, ${JSON.stringify(req)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        data = EXCLUDED.data
    `;
    return;
  }

  const redis = getRedisClient();
  if (redis) {
    await redis.set(`sitescope:req:${sanitizeId(req.id)}`, req);
    await redis.sadd(`sitescope:user:reqs:${email}`, req.id);
    return;
  }

  await ensureDir(REQUESTS_DIR);
  const filePath = path.join(REQUESTS_DIR, `${sanitizeId(req.id)}.json`);
  await fs.writeFile(filePath, JSON.stringify(req, null, 2), "utf-8");
}

const STALE_AUDIT_MS = 6 * 60 * 1000;

export async function reconcileStaleRequest(
  req: ReviewRequestRecord
): Promise<ReviewRequestRecord> {
  if (req.status !== "New" && req.status !== "Reviewing") {
    return req;
  }
  const refTime = new Date(req.updatedAt || req.createdAt).getTime();
  if (!Number.isFinite(refTime) || Date.now() - refTime < STALE_AUDIT_MS) {
    return req;
  }
  const timedOut: ReviewRequestRecord = {
    ...req,
    status: "Failed",
    progressStage: "Review timed out",
    errorMessage:
      "Browser audit stalled or worker restarted before reporting completion.",
    errorEasySummary:
      "The background browser took longer than 5 minutes or restarted on a heavy script. Click Retry ↻ to run the audit again cleanly.",
    updatedAt: new Date().toISOString(),
  };
  await saveRequest(timedOut).catch(() => {});
  return timedOut;
}

export async function getRequest(id: string): Promise<ReviewRequestRecord | null> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .findOne({ id: safeId }, { projection: { _id: 0 } });
    if (doc) return await reconcileStaleRequest(doc);
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_requests WHERE id = ${sanitizeId(id)} LIMIT 1
    `) as Array<{ data: ReviewRequestRecord }>;
    return rows[0]?.data ? await reconcileStaleRequest(rows[0].data) : null;
  }

  const redis = getRedisClient();
  if (redis) {
    const record = await redis.get<ReviewRequestRecord>(
      `sitescope:req:${sanitizeId(id)}`
    );
    return record ? await reconcileStaleRequest(record) : null;
  }

  try {
    const filePath = path.join(REQUESTS_DIR, `${sanitizeId(id)}.json`);
    const content = await fs.readFile(filePath, "utf-8");
    return await reconcileStaleRequest(JSON.parse(content) as ReviewRequestRecord);
  } catch {
    return null;
  }
}

export async function updateRequest(
  id: string,
  patch: Partial<ReviewRequestRecord>
): Promise<ReviewRequestRecord | null> {
  const existing = await getRequest(id);
  if (!existing) return null;
  const updated: ReviewRequestRecord = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await saveRequest(updated);
  return updated;
}

export async function listRequestsByEmail(email: string): Promise<ReviewRequestRecord[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(40)
      .toArray();
    if (docs.length > 0) return await Promise.all(docs.map(reconcileStaleRequest));
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_requests
      WHERE owner_email = ${normalized}
      ORDER BY created_at DESC
      LIMIT 40
    `) as Array<{ data: ReviewRequestRecord }>;
    return await Promise.all(rows.map((r) => reconcileStaleRequest(r.data)));
  }

  const redis = getRedisClient();
  if (redis) {
    const ids = await redis.smembers(`sitescope:user:reqs:${normalized}`);
    if (!ids.length) return [];
    const items = await Promise.all(ids.map((id) => getRequest(String(id))));
    return items
      .filter((item): item is ReviewRequestRecord => Boolean(item))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  await ensureDir(REQUESTS_DIR);
  const entries = await fs.readdir(REQUESTS_DIR);
  const results: ReviewRequestRecord[] = [];

  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(REQUESTS_DIR, entry), "utf-8");
      const parsed = JSON.parse(raw) as ReviewRequestRecord;
      if (parsed.ownerEmail.toLowerCase() === normalized) {
        results.push(await reconcileStaleRequest(parsed));
      }
    } catch {
      // ignore
    }
  }

  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

/* ---------------- Reports & Sharing ---------------- */

export async function saveReport(report: ReportData): Promise<void> {
  const email = report.ownerEmail.trim().toLowerCase();
  const visibility: ReportVisibility = report.visibility ?? "private";
  const sharedWith = (report.sharedWith ?? []).map((e) => e.trim().toLowerCase());
  const normalizedReport: ReportData = {
    ...report,
    ownerEmail: email,
    visibility,
    sharedWith,
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_reports")
      .updateOne(
        { slug: sanitizeId(normalizedReport.slug) },
        { $set: normalizedReport },
        { upsert: true }
      );
    return;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_reports (slug, id, owner_email, visibility, shared_with, data)
      VALUES (
        ${sanitizeId(normalizedReport.slug)},
        ${sanitizeId(normalizedReport.id)},
        ${email},
        ${visibility},
        ${JSON.stringify(sharedWith)}::jsonb,
        ${JSON.stringify(normalizedReport)}::jsonb
      )
      ON CONFLICT (slug) DO UPDATE SET
        visibility = EXCLUDED.visibility,
        shared_with = EXCLUDED.shared_with,
        data = EXCLUDED.data
    `;
    return;
  }

  const redis = getRedisClient();
  if (redis) {
    await redis.set(`sitescope:report:${sanitizeId(normalizedReport.slug)}`, normalizedReport);
    await redis.sadd(`sitescope:user:reports:${email}`, normalizedReport.slug);
    for (const target of sharedWith) {
      await redis.sadd(`sitescope:shared:${target}`, normalizedReport.slug);
    }
    return;
  }

  await ensureDir(REPORTS_DIR);
  const filePath = path.join(REPORTS_DIR, `${sanitizeId(normalizedReport.slug)}.json`);
  await fs.writeFile(filePath, JSON.stringify(normalizedReport, null, 2), "utf-8");
}

export async function getReportBySlug(slug: string): Promise<ReportData | null> {
  const safeSlug = sanitizeId(slug);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<ReportData>("sitescope_reports")
      .findOne({ slug: safeSlug }, { projection: { _id: 0 } });
    if (doc) return doc;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data, visibility, shared_with
      FROM sitescope_reports
      WHERE slug = ${sanitizeId(slug)}
      LIMIT 1
    `) as Array<{
      data: ReportData;
      visibility: ReportVisibility;
      shared_with: string[];
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      ...row.data,
      visibility: row.visibility ?? row.data.visibility ?? "private",
      sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
    };
  }

  const redis = getRedisClient();
  if (redis) {
    const report = await redis.get<ReportData>(
      `sitescope:report:${sanitizeId(slug)}`
    );
    return report ?? null;
  }

  try {
    const filePath = path.join(REPORTS_DIR, `${sanitizeId(slug)}.json`);
    const raw = await fs.readFile(filePath, "utf-8");
    return JSON.parse(raw) as ReportData;
  } catch {
    return null;
  }
}

export async function getReportById(id: string): Promise<ReportData | null> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<ReportData>("sitescope_reports")
      .findOne({ id: safeId }, { projection: { _id: 0 } });
    if (doc) return doc;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data, visibility, shared_with
      FROM sitescope_reports
      WHERE id = ${safeId}
      LIMIT 1
    `) as Array<{
      data: ReportData;
      visibility: ReportVisibility;
      shared_with: string[];
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      ...row.data,
      visibility: row.visibility ?? row.data.visibility ?? "private",
      sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
    };
  }

  try {
    await ensureDir(REPORTS_DIR);
    const entries = await fs.readdir(REPORTS_DIR);
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const raw = await fs.readFile(path.join(REPORTS_DIR, entry), "utf-8").catch(() => "");
      if (!raw) continue;
      const parsed = JSON.parse(raw) as ReportData;
      if (parsed.id === safeId) return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function listReportsByEmail(email: string): Promise<ReportData[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  const mongoReports = mongo
    ? await mongo
        .collection<ReportData>("sitescope_reports")
        .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(40)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgReports: ReportData[] = sql
    ? (
        (await sql`
          SELECT data, visibility, shared_with
          FROM sitescope_reports
          WHERE owner_email = ${normalized}
          ORDER BY created_at DESC
          LIMIT 40
        `) as Array<{
          data: ReportData;
          visibility: ReportVisibility;
          shared_with: string[];
        }>
      ).map((row) => ({
        ...row.data,
        visibility: row.visibility ?? row.data.visibility ?? "private",
        sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
      }))
    : [];

  if (mongoReports) {
    const map = new Map<string, ReportData>();
    for (const r of [...mongoReports, ...pgReports]) {
      if (!map.has(r.slug)) map.set(r.slug, r);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 40);
  }
  if (sql) {
    return pgReports;
  }

  const redis = getRedisClient();
  if (redis) {
    const slugs = await redis.smembers(`sitescope:user:reports:${normalized}`);
    if (!slugs.length) return [];
    const items = await Promise.all(
      slugs.map((slug) => getReportBySlug(String(slug)))
    );
    return items
      .filter((item): item is ReportData => Boolean(item))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  await ensureDir(REPORTS_DIR);
  const entries = await fs.readdir(REPORTS_DIR);
  const results: ReportData[] = [];

  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(REPORTS_DIR, entry), "utf-8");
      const parsed = JSON.parse(raw) as ReportData;
      if (parsed.ownerEmail.toLowerCase() === normalized) {
        results.push(parsed);
      }
    } catch {
      // ignore
    }
  }

  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function listSharedReportsForEmail(email: string): Promise<ReportData[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ReportData>("sitescope_reports")
      .find(
        { ownerEmail: { $ne: normalized }, sharedWith: normalized },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: -1 })
      .limit(40)
      .toArray();
    if (docs.length > 0) return docs;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data, visibility, shared_with
      FROM sitescope_reports
      WHERE owner_email <> ${normalized}
        AND shared_with @> ${JSON.stringify([normalized])}::jsonb
      ORDER BY created_at DESC
      LIMIT 40
    `) as Array<{
      data: ReportData;
      visibility: ReportVisibility;
      shared_with: string[];
    }>;
    return rows.map((row) => ({
      ...row.data,
      visibility: row.visibility ?? row.data.visibility ?? "private",
      sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
    }));
  }

  const redis = getRedisClient();
  if (redis) {
    const slugs = await redis.smembers(`sitescope:shared:${normalized}`);
    if (!slugs.length) return [];
    const items = await Promise.all(
      slugs.map((slug) => getReportBySlug(String(slug)))
    );
    return items
      .filter(
        (item): item is ReportData =>
          Boolean(item) &&
          Boolean(item?.sharedWith?.includes(normalized)) &&
          item?.ownerEmail.toLowerCase() !== normalized
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  await ensureDir(REPORTS_DIR);
  const entries = await fs.readdir(REPORTS_DIR);
  const results: ReportData[] = [];

  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(REPORTS_DIR, entry), "utf-8");
      const parsed = JSON.parse(raw) as ReportData;
      const shared = (parsed.sharedWith ?? []).map((s) => s.toLowerCase());
      if (
        parsed.ownerEmail.toLowerCase() !== normalized &&
        shared.includes(normalized)
      ) {
        results.push(parsed);
      }
    } catch {
      // ignore
    }
  }

  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function updateReportSharing(params: {
  slug: string;
  ownerEmail: string;
  visibility?: ReportVisibility;
  sharedWith?: string[];
}): Promise<ReportData | null> {
  const existing = await getReportBySlug(params.slug);
  if (!existing) return null;
  if (existing.ownerEmail.toLowerCase() !== params.ownerEmail.trim().toLowerCase()) {
    throw new Error("Forbidden");
  }

  const nextVisibility = params.visibility ?? existing.visibility ?? "private";
  const nextSharedWith = Array.from(
    new Set(
      (params.sharedWith ?? existing.sharedWith ?? [])
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e && e !== existing.ownerEmail.toLowerCase())
    )
  );

  const updated: ReportData = {
    ...existing,
    visibility: nextVisibility,
    sharedWith: nextSharedWith,
  };

  await saveReport(updated);
  return updated;
}

/* ---------------- Images ---------------- */

export async function saveReportImage(
  reportId: string,
  key: string,
  buffer: Buffer
): Promise<string> {
  const safeId = sanitizeId(reportId);
  const safeKey = sanitizeId(key);

  if (hasBlobToken) {
    const blob = await put(`sitescope/${safeId}/${safeKey}.jpg`, buffer, {
      access: "public",
      contentType: "image/jpeg",
      addRandomSuffix: false,
    });
    return blob.url;
  }

  if (process.env.VERCEL) {
    return `data:image/jpeg;base64,${buffer.toString("base64")}`;
  }

  const dir = path.join(IMAGES_DIR, safeId);
  await ensureDir(dir);
  const filePath = path.join(dir, `${safeKey}.jpg`);
  await fs.writeFile(filePath, buffer);
  return `/api/images/${safeId}/${safeKey}`;
}

export async function getReportImageBuffer(
  reportId: string,
  key: string
): Promise<Buffer | null> {
  try {
    const filePath = path.join(
      IMAGES_DIR,
      sanitizeId(reportId),
      `${sanitizeId(key)}.jpg`
    );
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

/* ---------------- Magic Link Tokens ---------------- */

export interface MagicTokenRecord {
  token: string;
  email: string;
  expiresAt: number;
}

export async function createMagicToken(email: string): Promise<MagicTokenRecord> {
  const token = crypto.randomBytes(24).toString("hex");
  const record: MagicTokenRecord = {
    token,
    email: email.trim().toLowerCase(),
    expiresAt: Date.now() + 1000 * 60 * 30,
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_magic_tokens").insertOne(record);
    return record;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_magic_tokens (token, email, expires_at)
      VALUES (${record.token}, ${record.email}, ${record.expiresAt})
    `;
    return record;
  }

  const redis = getRedisClient();
  if (redis) {
    await redis.set(`sitescope:magic:${token}`, record, { ex: 1800 });
    return record;
  }

  await ensureDir(MAGIC_TOKENS_DIR);
  await fs.writeFile(
    path.join(MAGIC_TOKENS_DIR, `${token}.json`),
    JSON.stringify(record),
    "utf-8"
  );
  return record;
}

export async function consumeMagicToken(token: string): Promise<string | null> {
  const safeToken = sanitizeId(token);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<MagicTokenRecord>("sitescope_magic_tokens")
      .findOneAndDelete({ token: safeToken });
    if (doc) {
      if (Date.now() > Number(doc.expiresAt)) return null;
      return doc.email;
    }
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      DELETE FROM sitescope_magic_tokens
      WHERE token = ${safeToken}
      RETURNING email, expires_at
    `) as Array<{ email: string; expires_at: number | string }>;
    const row = rows[0];
    if (!row) return null;
    if (Date.now() > Number(row.expires_at)) return null;
    return row.email;
  }

  const redis = getRedisClient();
  if (redis) {
    const record = await redis.get<MagicTokenRecord>(
      `sitescope:magic:${safeToken}`
    );
    if (!record) return null;
    await redis.del(`sitescope:magic:${safeToken}`);
    if (Date.now() > record.expiresAt) return null;
    return record.email;
  }

  try {
    const filePath = path.join(MAGIC_TOKENS_DIR, `${safeToken}.json`);
    const raw = await fs.readFile(filePath, "utf-8");
    const record = JSON.parse(raw) as MagicTokenRecord;
    await fs.unlink(filePath).catch(() => {});
    if (Date.now() > record.expiresAt) return null;
    return record.email;
  } catch {
    return null;
  }
}

/* ---------------- Admin Queries & Mutations ---------------- */

export async function listAllRequests(limit = 100): Promise<ReviewRequestRecord[]> {
  const mongo = await getMongoDb();
  const mongoReqs = mongo
    ? await mongo
        .collection<ReviewRequestRecord>("sitescope_requests")
        .find({}, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgReqs: ReviewRequestRecord[] = sql
    ? ((await sql`
        SELECT data FROM sitescope_requests
        ORDER BY created_at DESC
        LIMIT ${limit}
      `) as Array<{ data: ReviewRequestRecord }>).map((r) => r.data)
    : [];

  if (mongoReqs) {
    const map = new Map<string, ReviewRequestRecord>();
    for (const r of [...mongoReqs, ...pgReqs]) {
      if (!map.has(r.id)) map.set(r.id, r);
    }
    const merged = Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
    return await Promise.all(merged.map(reconcileStaleRequest));
  }
  if (sql) return await Promise.all(pgReqs.map(reconcileStaleRequest));

  await ensureDir(REQUESTS_DIR);
  const entries = await fs.readdir(REQUESTS_DIR);
  const results: ReviewRequestRecord[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(REQUESTS_DIR, entry), "utf-8");
      results.push(JSON.parse(raw) as ReviewRequestRecord);
    } catch {
      // ignore
    }
  }
  return results
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

export async function listAllReports(limit = 100): Promise<ReportData[]> {
  const mongo = await getMongoDb();
  const mongoReports = mongo
    ? await mongo
        .collection<ReportData>("sitescope_reports")
        .find({}, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgReports: ReportData[] = sql
    ? (
        (await sql`
          SELECT data, visibility, shared_with
          FROM sitescope_reports
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as Array<{
          data: ReportData;
          visibility: ReportVisibility;
          shared_with: string[];
        }>
      ).map((row) => ({
        ...row.data,
        visibility: row.visibility ?? row.data.visibility ?? "private",
        sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
      }))
    : [];

  if (mongoReports) {
    const map = new Map<string, ReportData>();
    for (const r of [...mongoReports, ...pgReports]) {
      if (!map.has(r.slug)) map.set(r.slug, r);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }
  if (sql) return pgReports;

  await ensureDir(REPORTS_DIR);
  const entries = await fs.readdir(REPORTS_DIR);
  const results: ReportData[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(REPORTS_DIR, entry), "utf-8");
      results.push(JSON.parse(raw) as ReportData);
    } catch {
      // ignore
    }
  }
  return results
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

export async function listAllUsers(limit = 100): Promise<StoredUser[]> {
  const mongo = await getMongoDb();
  const mongoUsers = mongo
    ? await mongo
        .collection<StoredUser>("sitescope_users")
        .find({}, { projection: { _id: 0, passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgUsers: StoredUser[] = sql
    ? (
        (await sql`
          SELECT email, name, provider, created_at
          FROM sitescope_users
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as Array<{
          email: string;
          name: string;
          provider: string;
          created_at: string;
        }>
      ).map((r) => ({
        email: r.email,
        name: r.name,
        provider: r.provider,
        createdAt: String(r.created_at),
      }))
    : [];

  if (mongoUsers) {
    const map = new Map<string, StoredUser>();
    for (const u of [...mongoUsers, ...pgUsers]) {
      if (!map.has(u.email)) map.set(u.email, u);
    }
    return Array.from(map.values()).slice(0, limit);
  }
  if (sql) return pgUsers;

  await ensureDir(USERS_DIR);
  const entries = await fs.readdir(USERS_DIR);
  const results: StoredUser[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(USERS_DIR, entry), "utf-8");
      const u = JSON.parse(raw) as StoredUser;
      results.push({
        email: u.email,
        name: u.name,
        provider: u.provider,
        createdAt: u.createdAt,
      });
    } catch {
      // ignore
    }
  }
  return results
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

export async function deleteRequestById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_requests").deleteOne({ id: safeId });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_requests WHERE id = ${safeId}`;
  }
  const redis = getRedisClient();
  if (redis) {
    await redis.del(`sitescope:req:${safeId}`).catch(() => {});
  }
  await fs.unlink(path.join(REQUESTS_DIR, `${safeId}.json`)).catch(() => {});
}

export async function deleteRequestByReportSlug(slug: string): Promise<void> {
  const safeSlug = sanitizeId(slug);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_requests")
      .deleteMany({ reportSlug: safeSlug });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_requests WHERE data->>'reportSlug' = ${safeSlug}`;
  }
  const redis = getRedisClient();
  if (redis) {
    // Best-effort cleanup handled by caller when id is known
    void redis;
  }
  try {
    await ensureDir(REQUESTS_DIR);
    const entries = await fs.readdir(REQUESTS_DIR);
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const p = path.join(REQUESTS_DIR, entry);
      const raw = await fs.readFile(p, "utf-8").catch(() => "");
      if (!raw) continue;
      const rec = JSON.parse(raw) as ReviewRequestRecord;
      if (rec.reportSlug === safeSlug) {
        await fs.unlink(p).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

export async function deleteReportBySlug(slug: string): Promise<void> {
  const safeSlug = sanitizeId(slug);
  const existing = await getReportBySlug(safeSlug);

  if (existing && hasBlobToken) {
    try {
      const { blobs } = await list({ prefix: `sitescope/${sanitizeId(existing.id)}/` });
      if (blobs.length > 0) {
        await del(blobs.map((b) => b.url));
      }
    } catch {
      // non-fatal cleanup failure
    }
  }

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_comments").deleteMany({ reportSlug: safeSlug });
    await mongo.collection("sitescope_leaderboard").deleteMany({ reportSlug: safeSlug });
    await mongo.collection("sitescope_reports").deleteOne({ slug: safeSlug });
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_comments WHERE report_slug = ${safeSlug}`;
    await sql`DELETE FROM sitescope_leaderboard WHERE report_slug = ${safeSlug}`;
    await sql`DELETE FROM sitescope_reports WHERE slug = ${safeSlug}`;
  }

  const redis = getRedisClient();
  if (redis) {
    await redis.del(`sitescope:report:${safeSlug}`).catch(() => {});
    if (existing?.ownerEmail) {
      await redis
        .srem(`sitescope:user:reports:${existing.ownerEmail.trim().toLowerCase()}`, safeSlug)
        .catch(() => {});
    }
    for (const target of existing?.sharedWith ?? []) {
      await redis
        .srem(`sitescope:shared:${target.trim().toLowerCase()}`, safeSlug)
        .catch(() => {});
    }
  }

  await fs.unlink(path.join(COMMENTS_DIR, `${safeSlug}.json`)).catch(() => {});
  await fs.unlink(path.join(REPORTS_DIR, `${safeSlug}.json`)).catch(() => {});
}

export async function deleteReportByIdOrSlug(
  id?: string,
  slug?: string
): Promise<void> {
  if (slug) {
    await deleteReportBySlug(slug);
  }
  if (!id) return;
  const safeId = sanitizeId(id);

  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ReportData>("sitescope_reports")
      .find({ id: safeId }, { projection: { _id: 0, slug: 1 } })
      .toArray();
    for (const d of docs) {
      if (d.slug) await deleteReportBySlug(d.slug);
    }
    await mongo.collection("sitescope_reports").deleteMany({ id: safeId });
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT slug FROM sitescope_reports WHERE id = ${safeId}
    `) as Array<{ slug: string }>;
    for (const row of rows) {
      if (row.slug) await deleteReportBySlug(row.slug);
    }
    await sql`DELETE FROM sitescope_reports WHERE id = ${safeId}`;
  }

  try {
    await ensureDir(REPORTS_DIR);
    const entries = await fs.readdir(REPORTS_DIR);
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const p = path.join(REPORTS_DIR, entry);
      const raw = await fs.readFile(p, "utf-8").catch(() => "");
      if (!raw) continue;
      const rep = JSON.parse(raw) as ReportData;
      if (rep.id === safeId) {
        await deleteReportBySlug(rep.slug);
      }
    }
  } catch {
    // ignore
  }
}

export async function countRecentRequestsByEmail(
  email: string,
  windowMinutes = 60
): Promise<number> {
  const normalized = email.trim().toLowerCase();
  const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection("sitescope_requests")
      .countDocuments({ ownerEmail: normalized, createdAt: { $gte: cutoff } });
  }

  const sql = await ensureSchema();
  if (sql) {
    const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
    const rows = (await sql`
      SELECT COUNT(*)::int AS cnt
      FROM sitescope_requests
      WHERE owner_email = ${normalized} AND created_at >= ${cutoff}::timestamptz
    `) as Array<{ cnt: number }>;
    return rows[0]?.cnt ?? 0;
  }
  const all = await listRequestsByEmail(normalized);
  const cutoffMs = Date.now() - windowMinutes * 60 * 1000;
  return all.filter((r) => new Date(r.createdAt).getTime() >= cutoffMs).length;
}

export async function countActiveRequestsByEmail(email: string): Promise<number> {
  const normalized = email.trim().toLowerCase();
  const staleCutoffIso = new Date(Date.now() - STALE_AUDIT_MS).toISOString();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo.collection("sitescope_requests").countDocuments({
      ownerEmail: normalized,
      status: { $in: ["New", "Reviewing"] },
      updatedAt: { $gte: staleCutoffIso },
    });
  }
  const all = await listRequestsByEmail(normalized);
  return all.filter((r) => r.status === "New" || r.status === "Reviewing").length;
}

export async function findActiveDuplicateRequest(
  email: string,
  normalizedUrl: string,
  auditDepth: "standard" | "full"
): Promise<ReviewRequestRecord | null> {
  const normalized = email.trim().toLowerCase();
  const cleanUrl = normalizedUrl.trim().replace(/\/$/, "");
  const staleCutoffIso = new Date(Date.now() - STALE_AUDIT_MS).toISOString();
  const mongo = await getMongoDb();
  if (mongo) {
    const candidates = await mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .find(
        {
          ownerEmail: normalized,
          status: { $in: ["New", "Reviewing"] },
          updatedAt: { $gte: staleCutoffIso },
        },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();
    const match = candidates.find(
      (r) =>
        r.url.trim().replace(/\/$/, "") === cleanUrl &&
        (r.auditDepth ?? "full") === auditDepth
    );
    return match ? await reconcileStaleRequest(match) : null;
  }

  const all = await listRequestsByEmail(normalized);
  const hit = all.find(
    (r) =>
      (r.status === "New" || r.status === "Reviewing") &&
      r.url.trim().replace(/\/$/, "") === cleanUrl &&
      (r.auditDepth ?? "full") === auditDepth
  );
  return hit ?? null;
}

export async function getQueueMetricsSummary(): Promise<{
  activeCount: number;
  queuedCount: number;
  quickWaitingCount: number;
  fullWaitingCount: number;
  avgDurationSec: number | null;
  p95DurationSec: number | null;
  recentFailedCount: number;
}> {
  const mongo = await getMongoDb();
  let recent: ReviewRequestRecord[] = [];
  if (mongo) {
    const staleCutoffIso = new Date(Date.now() - STALE_AUDIT_MS).toISOString();
    const [activeDocs, completedDocs] = await Promise.all([
      mongo
        .collection<ReviewRequestRecord>("sitescope_requests")
        .find(
          { status: { $in: ["New", "Reviewing"] }, updatedAt: { $gte: staleCutoffIso } },
          { projection: { _id: 0 } }
        )
        .limit(150)
        .toArray(),
      mongo
        .collection<ReviewRequestRecord>("sitescope_requests")
        .find(
          { status: { $in: ["Completed", "Failed"] } },
          { projection: { _id: 0 } }
        )
        .sort({ updatedAt: -1 })
        .limit(40)
        .toArray(),
    ]);
    recent = [...activeDocs, ...completedDocs];
  } else {
    recent = await listAllRequests(120);
  }

  const active = recent.filter((r) => r.status === "New" || r.status === "Reviewing");
  const queued = active.filter(
    (r) => r.status === "New" || /queued/i.test(r.progressStage || "")
  );
  const completedDurations = recent
    .filter((r) => r.status === "Completed")
    .map((r) => {
      const ms = new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime();
      return ms > 5000 && ms < 300000 ? Math.round(ms / 1000) : null;
    })
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

  const avgDurationSec =
    completedDurations.length > 0
      ? Math.round(
          completedDurations.reduce((sum, s) => sum + s, 0) / completedDurations.length
        )
      : null;
  const p95DurationSec =
    completedDurations.length > 0
      ? completedDurations[Math.min(completedDurations.length - 1, Math.floor(completedDurations.length * 0.95))]
      : null;

  return {
    activeCount: active.length,
    queuedCount: queued.length,
    quickWaitingCount: queued.filter((r) => (r.auditDepth ?? "full") === "standard").length,
    fullWaitingCount: queued.filter((r) => (r.auditDepth ?? "full") === "full").length,
    avgDurationSec,
    p95DurationSec,
    recentFailedCount: recent.filter((r) => r.status === "Failed").length,
  };
}

export async function countActiveRequestsByHost(normalizedUrl: string): Promise<number> {
  let host = "";
  try {
    host = new URL(normalizedUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return 0;
  }
  if (!host) return 0;
  const staleCutoffIso = new Date(Date.now() - STALE_AUDIT_MS).toISOString();
  const mongo = await getMongoDb();
  let activeDocs: ReviewRequestRecord[] = [];
  if (mongo) {
    activeDocs = await mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .find(
        { status: { $in: ["New", "Reviewing"] }, updatedAt: { $gte: staleCutoffIso } },
        { projection: { _id: 0, url: 1 } }
      )
      .limit(200)
      .toArray();
  } else {
    activeDocs = (await listAllRequests(150)).filter(
      (r) => r.status === "New" || r.status === "Reviewing"
    );
  }
  return activeDocs.filter((r) => {
    try {
      return new URL(r.url).hostname.replace(/^www\./, "").toLowerCase() === host;
    } catch {
      return false;
    }
  }).length;
}

export async function listPendingOutboxRequests(
  olderThanMs = 10_000
): Promise<ReviewRequestRecord[]> {
  const cutoffIso = new Date(Date.now() - olderThanMs).toISOString();
  const staleCutoffIso = new Date(Date.now() - STALE_AUDIT_MS).toISOString();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .find(
        {
          dispatchStatus: "pending",
          status: { $in: ["New", "Reviewing"] },
          createdAt: { $lte: cutoffIso, $gte: staleCutoffIso },
        },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: 1 })
      .limit(25)
      .toArray();
  }
  const all = await listAllRequests(100);
  const maxMs = Date.now() - olderThanMs;
  return all.filter(
    (r) =>
      r.dispatchStatus === "pending" &&
      (r.status === "New" || r.status === "Reviewing") &&
      new Date(r.createdAt).getTime() <= maxMs
  );
}

/* ---------------- Note Comments & Resolution ---------------- */

export async function listCommentsBySlug(slug: string): Promise<NoteComment[]> {
  const safeSlug = sanitizeId(slug);
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<NoteComment>("sitescope_comments")
      .find({ reportSlug: safeSlug }, { projection: { _id: 0 } })
      .sort({ createdAt: 1 })
      .limit(200)
      .toArray();
    if (docs.length > 0) return docs;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT id, report_slug, note_index, author_email, author_name, body, created_at
      FROM sitescope_comments
      WHERE report_slug = ${safeSlug}
      ORDER BY created_at ASC
      LIMIT 200
    `) as Array<{
      id: string;
      report_slug: string;
      note_index: string;
      author_email: string;
      author_name: string;
      body: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      reportSlug: r.report_slug,
      noteIndex: r.note_index,
      authorEmail: r.author_email,
      authorName: r.author_name,
      body: r.body,
      createdAt: String(r.created_at),
    }));
  }

  try {
    const raw = await fs.readFile(
      path.join(COMMENTS_DIR, `${safeSlug}.json`),
      "utf-8"
    );
    return JSON.parse(raw) as NoteComment[];
  } catch {
    return [];
  }
}

export async function addNoteComment(params: {
  reportSlug: string;
  noteIndex: string;
  authorEmail: string;
  authorName: string;
  body: string;
}): Promise<NoteComment> {
  const comment: NoteComment = {
    id: generateId(6),
    reportSlug: sanitizeId(params.reportSlug),
    noteIndex: params.noteIndex,
    authorEmail: params.authorEmail.trim().toLowerCase(),
    authorName: params.authorName.trim() || params.authorEmail.split("@")[0],
    body: params.body.trim().slice(0, 1000),
    createdAt: new Date().toISOString(),
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_comments").insertOne(comment);
    return comment;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_comments (id, report_slug, note_index, author_email, author_name, body)
      VALUES (${comment.id}, ${comment.reportSlug}, ${comment.noteIndex}, ${comment.authorEmail}, ${comment.authorName}, ${comment.body})
    `;
    return comment;
  }

  await ensureDir(COMMENTS_DIR);
  const existing = await listCommentsBySlug(comment.reportSlug);
  existing.push(comment);
  await fs.writeFile(
    path.join(COMMENTS_DIR, `${comment.reportSlug}.json`),
    JSON.stringify(existing, null, 2),
    "utf-8"
  );
  return comment;
}

export async function toggleNoteResolved(params: {
  slug: string;
  noteIndex: string;
  resolved: boolean;
}): Promise<ReportData | null> {
  const report = await getReportBySlug(params.slug);
  if (!report) return null;
  const updated: ReportData = {
    ...report,
    review: {
      ...report.review,
      notes: report.review.notes.map((n) =>
        n.index === params.noteIndex ? { ...n, resolved: params.resolved } : n
      ),
    },
  };
  await saveReport(updated);
  return updated;
}

/* ---------------- Scheduled Monitors ---------------- */

export async function saveMonitor(monitor: ScheduledMonitor): Promise<void> {
  const email = monitor.ownerEmail.trim().toLowerCase();
  const normalized: ScheduledMonitor = { ...monitor, ownerEmail: email };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_monitors")
      .updateOne(
        { id: sanitizeId(normalized.id) },
        { $set: normalized },
        { upsert: true }
      );
    return;
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_monitors (id, owner_email, data)
      VALUES (${sanitizeId(normalized.id)}, ${email}, ${JSON.stringify(normalized)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data
    `;
    return;
  }

  await ensureDir(MONITORS_DIR);
  await fs.writeFile(
    path.join(MONITORS_DIR, `${sanitizeId(normalized.id)}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function listMonitorsByEmail(email: string): Promise<ScheduledMonitor[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ScheduledMonitor>("sitescope_monitors")
      .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    if (docs.length > 0) return docs;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_monitors
      WHERE owner_email = ${normalized}
      ORDER BY created_at DESC
      LIMIT 50
    `) as Array<{ data: ScheduledMonitor }>;
    return rows.map((r) => r.data);
  }

  await ensureDir(MONITORS_DIR);
  const entries = await fs.readdir(MONITORS_DIR);
  const items: ScheduledMonitor[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(MONITORS_DIR, entry), "utf-8");
      const m = JSON.parse(raw) as ScheduledMonitor;
      if (m.ownerEmail.toLowerCase() === normalized) items.push(m);
    } catch {
      // ignore
    }
  }
  return items.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function listAllMonitors(): Promise<ScheduledMonitor[]> {
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ScheduledMonitor>("sitescope_monitors")
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    if (docs.length > 0) return docs;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_monitors
      ORDER BY created_at DESC
      LIMIT 100
    `) as Array<{ data: ScheduledMonitor }>;
    return rows.map((r) => r.data);
  }

  await ensureDir(MONITORS_DIR);
  const entries = await fs.readdir(MONITORS_DIR);
  const items: ScheduledMonitor[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(MONITORS_DIR, entry), "utf-8");
      items.push(JSON.parse(raw) as ScheduledMonitor);
    } catch {
      // ignore
    }
  }
  return items;
}

export async function deleteMonitorById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_monitors").deleteOne({ id: safeId });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_monitors WHERE id = ${safeId}`;
    return;
  }
  await fs.unlink(path.join(MONITORS_DIR, `${safeId}.json`)).catch(() => {});
}

/* ---------------- Public Gallery & API Keys ---------------- */

export async function listPublicReports(limit = 48): Promise<ReportData[]> {
  const mongo = await getMongoDb();
  const mongoPub = mongo
    ? await mongo
        .collection<ReportData>("sitescope_reports")
        .find({ visibility: "public" }, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgPub: ReportData[] = sql
    ? (
        (await sql`
          SELECT data, visibility, shared_with
          FROM sitescope_reports
          WHERE visibility = 'public'
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as Array<{
          data: ReportData;
          visibility: ReportVisibility;
          shared_with: string[];
        }>
      ).map((row) => ({
        ...row.data,
        visibility: row.visibility ?? "public",
        sharedWith: row.shared_with ?? row.data.sharedWith ?? [],
      }))
    : [];

  if (mongoPub) {
    const map = new Map<string, ReportData>();
    for (const r of [...mongoPub, ...pgPub]) {
      if (!map.has(r.slug)) map.set(r.slug, r);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }
  if (sql) return pgPub;

  const all = await listAllReports(limit * 2);
  return all.filter((r) => r.visibility === "public").slice(0, limit);
}

interface StoredApiKey extends ApiKeyRecord {
  keyHash: string;
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export async function createApiKey(params: {
  ownerEmail: string;
  label: string;
}): Promise<{ record: ApiKeyRecord; rawKey: string }> {
  const rawKey = `ss_live_${crypto.randomBytes(20).toString("hex")}`;
  const keyHash = hashApiKey(rawKey);
  const record: ApiKeyRecord = {
    id: generateId(4),
    prefix: rawKey.slice(0, 14) + "…",
    ownerEmail: params.ownerEmail.trim().toLowerCase(),
    label: params.label.trim().slice(0, 60) || "CI / PR Bot",
    createdAt: new Date().toISOString(),
  };

  const mongo = await getMongoDb();
  if (mongo) {
    const stored: StoredApiKey = { ...record, keyHash };
    await mongo.collection("sitescope_api_keys").insertOne(stored);
    return { record, rawKey };
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_api_keys (id, key_hash, prefix, owner_email, label)
      VALUES (${record.id}, ${keyHash}, ${record.prefix}, ${record.ownerEmail}, ${record.label})
    `;
    return { record, rawKey };
  }

  await ensureDir(API_KEYS_DIR);
  const stored: StoredApiKey = { ...record, keyHash };
  await fs.writeFile(
    path.join(API_KEYS_DIR, `${record.id}.json`),
    JSON.stringify(stored, null, 2),
    "utf-8"
  );
  return { record, rawKey };
}

export async function listApiKeysByEmail(email: string): Promise<ApiKeyRecord[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<StoredApiKey>("sitescope_api_keys")
      .find({ ownerEmail: normalized }, { projection: { _id: 0, keyHash: 0 } })
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();
    if (docs.length > 0) return docs;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT id, prefix, owner_email, label, last_used_at, created_at
      FROM sitescope_api_keys
      WHERE owner_email = ${normalized}
      ORDER BY created_at DESC
      LIMIT 30
    `) as Array<{
      id: string;
      prefix: string;
      owner_email: string;
      label: string;
      last_used_at: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      prefix: r.prefix,
      ownerEmail: r.owner_email,
      label: r.label,
      lastUsedAt: r.last_used_at ? String(r.last_used_at) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  await ensureDir(API_KEYS_DIR);
  const entries = await fs.readdir(API_KEYS_DIR);
  const results: ApiKeyRecord[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(API_KEYS_DIR, entry), "utf-8");
      const k = JSON.parse(raw) as StoredApiKey;
      if (k.ownerEmail.toLowerCase() === normalized) {
        results.push({
          id: k.id,
          prefix: k.prefix,
          ownerEmail: k.ownerEmail,
          label: k.label,
          lastUsedAt: k.lastUsedAt,
          createdAt: k.createdAt,
        });
      }
    } catch {
      // ignore
    }
  }
  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function verifyApiKey(rawKey: string): Promise<ApiKeyRecord | null> {
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith("ss_live_")) return null;
  const keyHash = hashApiKey(trimmed);

  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<StoredApiKey>("sitescope_api_keys")
      .findOneAndUpdate(
        { keyHash },
        { $set: { lastUsedAt: new Date().toISOString() } },
        { returnDocument: "after", projection: { _id: 0, keyHash: 0 } }
      );
    if (doc) return doc;
  }

  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      UPDATE sitescope_api_keys
      SET last_used_at = NOW()
      WHERE key_hash = ${keyHash}
      RETURNING id, prefix, owner_email, label, last_used_at, created_at
    `) as Array<{
      id: string;
      prefix: string;
      owner_email: string;
      label: string;
      last_used_at: string | null;
      created_at: string;
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      prefix: row.prefix,
      ownerEmail: row.owner_email,
      label: row.label,
      lastUsedAt: row.last_used_at ? String(row.last_used_at) : undefined,
      createdAt: String(row.created_at),
    };
  }

  await ensureDir(API_KEYS_DIR);
  const entries = await fs.readdir(API_KEYS_DIR);
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const filePath = path.join(API_KEYS_DIR, entry);
      const raw = await fs.readFile(filePath, "utf-8");
      const k = JSON.parse(raw) as StoredApiKey;
      if (k.keyHash === keyHash) {
        k.lastUsedAt = new Date().toISOString();
        await fs.writeFile(filePath, JSON.stringify(k, null, 2), "utf-8");
        return {
          id: k.id,
          prefix: k.prefix,
          ownerEmail: k.ownerEmail,
          label: k.label,
          lastUsedAt: k.lastUsedAt,
          createdAt: k.createdAt,
        };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function deleteApiKeyById(id: string, ownerEmail: string): Promise<void> {
  const safeId = sanitizeId(id);
  const norm = ownerEmail.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_api_keys")
      .deleteOne({ id: safeId, ownerEmail: norm });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`
      DELETE FROM sitescope_api_keys
      WHERE id = ${safeId} AND owner_email = ${norm}
    `;
    return;
  }
  try {
    const filePath = path.join(API_KEYS_DIR, `${safeId}.json`);
    const raw = await fs.readFile(filePath, "utf-8");
    const k = JSON.parse(raw) as StoredApiKey;
    if (k.ownerEmail.toLowerCase() === norm) {
      await fs.unlink(filePath);
    }
  } catch {
    // ignore
  }
}

/* ---------------- User Feedback & Admin Comment Listing ---------------- */

export async function listAllComments(limit = 200): Promise<NoteComment[]> {
  const mongo = await getMongoDb();
  const mongoComments = mongo
    ? await mongo
        .collection<NoteComment>("sitescope_comments")
        .find({}, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgComments: NoteComment[] = sql
    ? (
        (await sql`
          SELECT id, report_slug, note_index, author_email, author_name, body, created_at
          FROM sitescope_comments
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as Array<{
          id: string;
          report_slug: string;
          note_index: string;
          author_email: string;
          author_name: string;
          body: string;
          created_at: string;
        }>
      ).map((r) => ({
        id: r.id,
        reportSlug: r.report_slug,
        noteIndex: r.note_index,
        authorEmail: r.author_email,
        authorName: r.author_name,
        body: r.body,
        createdAt: String(r.created_at),
      }))
    : [];

  if (mongoComments) {
    const map = new Map<string, NoteComment>();
    for (const c of [...mongoComments, ...pgComments]) {
      if (!map.has(c.id)) map.set(c.id, c);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }
  if (sql) return pgComments;

  try {
    await ensureDir(COMMENTS_DIR);
    const entries = await fs.readdir(COMMENTS_DIR);
    const results: NoteComment[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(COMMENTS_DIR, entry), "utf-8");
        const arr = JSON.parse(raw) as NoteComment[];
        results.push(...arr);
      } catch {
        // ignore
      }
    }
    return results
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function saveFeedback(feedback: UserFeedbackRecord): Promise<void> {
  const safeId = sanitizeId(feedback.id);
  const normalized: UserFeedbackRecord = {
    ...feedback,
    id: safeId,
    userEmail: feedback.userEmail ? feedback.userEmail.trim().toLowerCase() : null,
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_feedback")
      .updateOne({ id: safeId }, { $set: normalized }, { upsert: true });
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_feedback (id, user_email, status, data)
      VALUES (${safeId}, ${normalized.userEmail}, ${normalized.status}, ${JSON.stringify(normalized)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        data = EXCLUDED.data
    `;
    return;
  }

  if (mongo) return;

  await ensureDir(FEEDBACK_DIR);
  await fs.writeFile(
    path.join(FEEDBACK_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function listAllFeedback(limit = 200): Promise<UserFeedbackRecord[]> {
  const mongo = await getMongoDb();
  const mongoItems = mongo
    ? await mongo
        .collection<UserFeedbackRecord>("sitescope_feedback")
        .find({}, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgItems: UserFeedbackRecord[] = sql
    ? (
        (await sql`
          SELECT data
          FROM sitescope_feedback
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as Array<{ data: UserFeedbackRecord }>
      ).map((r) => r.data)
    : [];

  if (mongoItems) {
    const map = new Map<string, UserFeedbackRecord>();
    for (const item of [...mongoItems, ...pgItems]) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }
  if (sql) return pgItems;

  try {
    await ensureDir(FEEDBACK_DIR);
    const entries = await fs.readdir(FEEDBACK_DIR);
    const results: UserFeedbackRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(FEEDBACK_DIR, entry), "utf-8");
        results.push(JSON.parse(raw) as UserFeedbackRecord);
      } catch {
        // ignore
      }
    }
    return results
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function updateFeedbackById(
  id: string,
  patch: { status?: FeedbackStatus; adminNote?: string }
): Promise<UserFeedbackRecord | null> {
  const safeId = sanitizeId(id);
  const all = await listAllFeedback(300);
  const existing = all.find((item) => item.id === safeId);
  if (!existing) return null;

  const updated: UserFeedbackRecord = {
    ...existing,
    status: patch.status ?? existing.status,
    adminNote:
      patch.adminNote !== undefined
        ? patch.adminNote.trim().slice(0, 1000) || undefined
        : existing.adminNote,
    updatedAt: new Date().toISOString(),
  };

  await saveFeedback(updated);
  return updated;
}

export async function saveFeedbackImage(
  feedbackId: string,
  buffer: Buffer,
  contentType = "image/png"
): Promise<string> {
  const safeId = sanitizeId(feedbackId);
  const ext = contentType.includes("png")
    ? "png"
    : contentType.includes("webp")
      ? "webp"
      : contentType.includes("gif")
        ? "gif"
        : "jpg";

  if (hasBlobToken) {
    const blob = await put(`sitescope/feedback/${safeId}.${ext}`, buffer, {
      access: "public",
      contentType,
      addRandomSuffix: false,
    });
    return blob.url;
  }

  if (process.env.VERCEL) {
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  }

  const dir = path.join(IMAGES_DIR, "feedback");
  await ensureDir(dir);
  const filePath = path.join(dir, `${safeId}.jpg`);
  await fs.writeFile(filePath, buffer);
  return `/api/images/feedback/${safeId}`;
}

export async function deleteFeedbackById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  if (hasBlobToken) {
    try {
      const { blobs } = await list({ prefix: `sitescope/feedback/${safeId}` });
      if (blobs.length > 0) {
        await del(blobs.map((b) => b.url));
      }
    } catch {
      // non-fatal cleanup failure
    }
  }
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_feedback").deleteOne({ id: safeId });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_feedback WHERE id = ${safeId}`;
    return;
  }
  await fs.unlink(path.join(FEEDBACK_DIR, `${safeId}.json`)).catch(() => {});
  await fs.unlink(path.join(IMAGES_DIR, "feedback", `${safeId}.jpg`)).catch(() => {});
}

/* ---------------- Public User Profiles ---------------- */

export function sanitizeHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function buildDefaultHandle(name: string, email: string): string {
  const base = sanitizeHandle(name || email.split("@")[0] || "creator");
  const emailHash = crypto
    .createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex")
    .slice(0, 4);
  return base ? `${base}-${emailHash}` : `user-${emailHash}`;
}

async function listAllStoredProfiles(limit = 500): Promise<PublicUserProfile[]> {
  const mongo = await getMongoDb();
  const mongoItems = mongo
    ? await mongo
        .collection<PublicUserProfile>("sitescope_profiles")
        .find({}, { projection: { _id: 0 } })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgItems: PublicUserProfile[] = sql
    ? (
        (await sql`
          SELECT data FROM sitescope_profiles
          ORDER BY updated_at DESC
          LIMIT ${limit}
        `) as Array<{ data: PublicUserProfile }>
      ).map((r) => r.data)
    : [];

  if (mongoItems) {
    const map = new Map<string, PublicUserProfile>();
    for (const p of [...mongoItems, ...pgItems]) {
      if (p?.email && !map.has(p.email.toLowerCase())) {
        map.set(p.email.toLowerCase(), p);
      }
    }
    return Array.from(map.values());
  }
  if (sql) return pgItems;

  try {
    await ensureDir(PROFILES_DIR);
    const entries = await fs.readdir(PROFILES_DIR);
    const out: PublicUserProfile[] = [];
    for (const entry of entries.slice(0, limit)) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(PROFILES_DIR, entry), "utf-8");
        out.push(JSON.parse(raw) as PublicUserProfile);
      } catch {
        // ignore
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function getRawProfileByEmail(
  email: string
): Promise<PublicUserProfile | null> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<PublicUserProfile>("sitescope_profiles")
      .findOne({ email: norm }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_profiles WHERE email = ${norm} LIMIT 1
    `) as Array<{ data: PublicUserProfile }>;
    if (rows[0]?.data) return rows[0].data;
  }
  try {
    const raw = await fs.readFile(
      path.join(PROFILES_DIR, `${sanitizeEmailKey(norm)}.json`),
      "utf-8"
    );
    return JSON.parse(raw) as PublicUserProfile;
  } catch {
    return null;
  }
}

async function findStoredProfileByHandleOnly(
  normHandle: string
): Promise<PublicUserProfile | null> {
  if (!normHandle) return null;

  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<PublicUserProfile>("sitescope_profiles")
      .findOne({ handle: normHandle }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_profiles WHERE handle = ${normHandle} LIMIT 1
    `) as Array<{ data: PublicUserProfile }>;
    if (rows[0]?.data) return rows[0].data;
  }
  if (!mongo && !sql) {
    const localProfiles = await listAllStoredProfiles(500);
    const matched = localProfiles.find((p) => p.handle === normHandle);
    if (matched) return matched;
  }
  return null;
}

export async function getRawProfileByHandle(
  handle: string
): Promise<PublicUserProfile | null> {
  const normHandle = sanitizeHandle(handle);
  if (!normHandle) return null;

  const stored = await findStoredProfileByHandleOnly(normHandle);
  if (stored) return stored;

  // Resolve legacy user accounts cleanly when profile wasn't explicitly saved yet
  const users = await listAllUsers(300);
  for (const u of users) {
    const fallback = buildDefaultHandle(u.name, u.email);
    const shortSlug = sanitizeHandle(u.name);
    if (fallback === normHandle || (shortSlug && shortSlug === normHandle)) {
      return ensureUserProfile(u.email, u.name);
    }
  }
  return null;
}

export async function saveRawProfile(profile: PublicUserProfile): Promise<void> {
  const normEmail = profile.email.trim().toLowerCase();
  const normHandle = sanitizeHandle(profile.handle) || buildDefaultHandle(profile.name, normEmail);
  const clean: PublicUserProfile = {
    ...profile,
    email: normEmail,
    handle: normHandle,
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_profiles")
      .updateOne({ email: normEmail }, { $set: clean }, { upsert: true });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_profiles (email, handle, data, updated_at)
      VALUES (${normEmail}, ${normHandle}, ${JSON.stringify(clean)}::jsonb, NOW())
      ON CONFLICT (email) DO UPDATE SET
        handle = EXCLUDED.handle,
        data = EXCLUDED.data,
        updated_at = NOW()
    `;
    return;
  }
  if (mongo) return;
  await ensureDir(PROFILES_DIR);
  await fs.writeFile(
    path.join(PROFILES_DIR, `${sanitizeEmailKey(normEmail)}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function ensureUserProfile(
  email: string,
  fallbackName?: string
): Promise<PublicUserProfile> {
  const norm = email.trim().toLowerCase();
  const existing = await getRawProfileByEmail(norm);
  if (existing) return existing;

  const userRecord = await getUserByEmail(norm);
  const displayName =
    userRecord?.name || fallbackName?.trim() || norm.split("@")[0] || "Creator";
  const baseSlug = sanitizeHandle(displayName) || "creator";
  let candidateHandle = baseSlug;
  const taken = await findStoredProfileByHandleOnly(candidateHandle);
  if (taken && taken.email !== norm) {
    candidateHandle = buildDefaultHandle(displayName, norm);
  }

  const profile: PublicUserProfile = {
    email: norm,
    handle: candidateHandle,
    name: displayName,
    domain: "ui-ux",
    headline: "",
    bio: "",
    skills: [],
    followersCount: 0,
    followingCount: 0,
    totalPoints: 0,
    bestPoints: 0,
    leaderboardEntriesCount: 0,
    reviewsCount: 0,
    joinedAt: userRecord?.createdAt || new Date().toISOString(),
  };
  await saveRawProfile(profile);
  return profile;
}

export async function updateUserProfile(
  email: string,
  patch: {
    name?: string;
    handle?: string;
    avatarUrl?: string;
    domain?: LeaderboardDomain;
    headline?: string;
    bio?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    websiteUrl?: string;
    skills?: string[];
    lastLeaderboardPostAt?: string;
    settings?: UserSettings;
  }
): Promise<PublicUserProfile> {
  const current = await ensureUserProfile(email, patch.name);
  let nextHandle = current.handle;
  if (patch.handle !== undefined) {
    const candidate = sanitizeHandle(patch.handle);
    if (candidate.length < 3) {
      throw new Error("Profile handle must be at least 3 characters (letters, numbers, hyphens).");
    }
    const taken = await findStoredProfileByHandleOnly(candidate);
    if (taken && taken.email.toLowerCase() !== current.email.toLowerCase()) {
      throw new Error(`The handle "@${candidate}" is already claimed by another user.`);
    }
    nextHandle = candidate;
  }

  const updated: PublicUserProfile = {
    ...current,
    name: typeof patch.name === "string" ? patch.name.trim().slice(0, 80) || current.name : current.name,
    handle: nextHandle,
    avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : current.avatarUrl,
    domain: patch.domain ?? current.domain,
    headline: typeof patch.headline === "string" ? patch.headline.trim().slice(0, 140) : current.headline,
    bio: typeof patch.bio === "string" ? patch.bio.trim().slice(0, 600) : current.bio,
    linkedinUrl: typeof patch.linkedinUrl === "string" ? patch.linkedinUrl.trim() || undefined : patch.linkedinUrl === null ? undefined : current.linkedinUrl,
    githubUrl: typeof patch.githubUrl === "string" ? patch.githubUrl.trim() || undefined : patch.githubUrl === null ? undefined : current.githubUrl,
    websiteUrl: typeof patch.websiteUrl === "string" ? patch.websiteUrl.trim() || undefined : patch.websiteUrl === null ? undefined : current.websiteUrl,
    skills: Array.isArray(patch.skills) ? patch.skills.slice(0, 16) : current.skills,
    lastLeaderboardPostAt: patch.lastLeaderboardPostAt ?? current.lastLeaderboardPostAt,
    settings: patch.settings !== undefined ? patch.settings : current.settings,
  };

  await saveRawProfile(updated);

  // Sync display info across user's published leaderboard cards
  const entries = await listLeaderboardEntries(200);
  const owned = entries.filter((e) => e.ownerEmail.toLowerCase() === updated.email.toLowerCase());
  for (const e of owned) {
    await saveLeaderboardEntry({
      ...e,
      ownerHandle: updated.handle,
      ownerName: updated.name,
      ownerAvatarUrl: updated.avatarUrl,
      updatedAt: new Date().toISOString(),
    });
  }

  return enrichUserProfileStats(updated);
}

export async function saveAvatarImage(
  handleOrId: string,
  buffer: Buffer,
  contentType = "image/jpeg"
): Promise<string> {
  const safeId = sanitizeId(handleOrId) || generateId(4);
  const ext = contentType.includes("png")
    ? "png"
    : contentType.includes("webp")
      ? "webp"
      : contentType.includes("gif")
        ? "gif"
        : "jpg";

  if (hasBlobToken) {
    const blob = await put(`sitescope/avatars/${safeId}-${Date.now()}.${ext}`, buffer, {
      access: "public",
      contentType,
      addRandomSuffix: false,
    });
    return blob.url;
  }

  if (process.env.VERCEL) {
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  }

  const dir = path.join(IMAGES_DIR, "avatars");
  await ensureDir(dir);
  const key = `${safeId}_${Date.now()}`;
  await fs.writeFile(path.join(dir, `${key}.jpg`), buffer);
  return `/api/images/avatars/${key}`;
}

/* ---------------- Follow / Following Graph ---------------- */

interface FollowEdge {
  followerEmail: string;
  targetEmail: string;
  createdAt: string;
}

async function readLocalFollows(): Promise<FollowEdge[]> {
  try {
    const raw = await fs.readFile(FOLLOWS_FILE, "utf-8");
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as FollowEdge[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalFollows(edges: FollowEdge[]): Promise<void> {
  await ensureDir(DATA_ROOT);
  await fs.writeFile(FOLLOWS_FILE, JSON.stringify(edges, null, 2), "utf-8");
}

export async function listFollowEdges(): Promise<FollowEdge[]> {
  const mongo = await getMongoDb();
  const mongoEdges = mongo
    ? await mongo
        .collection<FollowEdge>("sitescope_follows")
        .find({}, { projection: { _id: 0 } })
        .limit(2000)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgEdges: FollowEdge[] = sql
    ? (
        (await sql`
          SELECT follower_email, target_email, created_at
          FROM sitescope_follows
          ORDER BY created_at DESC
          LIMIT 2000
        `) as Array<{ follower_email: string; target_email: string; created_at: string }>
      ).map((r) => ({
        followerEmail: r.follower_email,
        targetEmail: r.target_email,
        createdAt: String(r.created_at),
      }))
    : [];

  if (mongoEdges) {
    const map = new Map<string, FollowEdge>();
    for (const e of [...mongoEdges, ...pgEdges]) {
      const k = `${e.followerEmail.toLowerCase()}->${e.targetEmail.toLowerCase()}`;
      if (!map.has(k)) map.set(k, e);
    }
    return Array.from(map.values());
  }
  if (sql) return pgEdges;
  return readLocalFollows();
}

export async function getFollowState(
  viewerEmail: string | null,
  targetEmail: string
): Promise<{
  followersCount: number;
  followingCount: number;
  isFollowing: boolean;
}> {
  const target = targetEmail.trim().toLowerCase();
  const viewer = viewerEmail ? viewerEmail.trim().toLowerCase() : null;
  const edges = await listFollowEdges();
  const followersCount = edges.filter((e) => e.targetEmail.toLowerCase() === target).length;
  const followingCount = edges.filter((e) => e.followerEmail.toLowerCase() === target).length;
  const isFollowing = Boolean(
    viewer &&
      edges.some(
        (e) =>
          e.followerEmail.toLowerCase() === viewer &&
          e.targetEmail.toLowerCase() === target
      )
  );
  return { followersCount, followingCount, isFollowing };
}

export async function toggleFollowUser(
  followerEmail: string,
  targetEmail: string
): Promise<{ following: boolean; followersCount: number }> {
  const follower = followerEmail.trim().toLowerCase();
  const target = targetEmail.trim().toLowerCase();
  if (follower === target) {
    throw new Error("You cannot follow your own account.");
  }

  const state = await getFollowState(follower, target);
  const mongo = await getMongoDb();
  const sql = await ensureSchema();

  if (state.isFollowing) {
    if (mongo) {
      await mongo
        .collection("sitescope_follows")
        .deleteOne({ followerEmail: follower, targetEmail: target });
    }
    if (sql) {
      await sql`
        DELETE FROM sitescope_follows
        WHERE follower_email = ${follower} AND target_email = ${target}
      `;
    } else if (!mongo) {
      const edges = await readLocalFollows();
      await writeLocalFollows(
        edges.filter(
          (e) =>
            !(
              e.followerEmail.toLowerCase() === follower &&
              e.targetEmail.toLowerCase() === target
            )
        )
      );
    }
    const next = await getFollowState(follower, target);
    return { following: false, followersCount: next.followersCount };
  }

  const now = new Date().toISOString();
  if (mongo) {
    await mongo.collection("sitescope_follows").updateOne(
      { followerEmail: follower, targetEmail: target },
      { $setOnInsert: { followerEmail: follower, targetEmail: target, createdAt: now } },
      { upsert: true }
    );
  }
  if (sql) {
    await sql`
      INSERT INTO sitescope_follows (follower_email, target_email, created_at)
      VALUES (${follower}, ${target}, ${now}::timestamptz)
      ON CONFLICT (follower_email, target_email) DO NOTHING
    `;
  } else if (!mongo) {
    const edges = await readLocalFollows();
    edges.push({ followerEmail: follower, targetEmail: target, createdAt: now });
    await writeLocalFollows(edges);
  }

  const next = await getFollowState(follower, target);
  return { following: true, followersCount: next.followersCount };
}

export async function listFollowersAndFollowingProfiles(targetEmail: string): Promise<{
  followers: PublicUserProfile[];
  following: PublicUserProfile[];
}> {
  const target = targetEmail.trim().toLowerCase();
  const edges = await listFollowEdges();
  const followerEmails = edges
    .filter((e) => e.targetEmail.toLowerCase() === target)
    .map((e) => e.followerEmail.toLowerCase());
  const followingEmails = edges
    .filter((e) => e.followerEmail.toLowerCase() === target)
    .map((e) => e.targetEmail.toLowerCase());

  const [followers, following] = await Promise.all([
    Promise.all(followerEmails.map((em) => ensureUserProfile(em))),
    Promise.all(followingEmails.map((em) => ensureUserProfile(em))),
  ]);
  return { followers, following };
}

export async function enrichUserProfileStats(
  base: PublicUserProfile
): Promise<PublicUserProfile> {
  const email = base.email.toLowerCase();
  const [followState, entries, userReports] = await Promise.all([
    getFollowState(null, email),
    listLeaderboardEntries(200),
    listReportsByEmail(email),
  ]);
  const ownedEntries = entries.filter((e) => e.ownerEmail.toLowerCase() === email);
  const totalPoints = ownedEntries.reduce((s, e) => s + e.points, 0);
  const bestPoints = ownedEntries.reduce((m, e) => Math.max(m, e.points), 0);

  return {
    ...base,
    followersCount: followState.followersCount,
    followingCount: followState.followingCount,
    totalPoints,
    bestPoints,
    leaderboardEntriesCount: ownedEntries.length,
    reviewsCount: userReports.filter((r) => !r.isPublicSample).length,
  };
}

/* ---------------- Domain Leaderboard & Weekly Quota ---------------- */

export async function saveLeaderboardEntry(entry: LeaderboardEntry): Promise<void> {
  const safeId = sanitizeId(entry.id);
  const safeSlug = sanitizeId(entry.reportSlug);
  const normalized: LeaderboardEntry = {
    ...entry,
    id: safeId,
    reportSlug: safeSlug,
    ownerEmail: entry.ownerEmail.trim().toLowerCase(),
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_leaderboard")
      .updateOne(
        { reportSlug: safeSlug },
        { $set: normalized },
        { upsert: true }
      );
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_leaderboard (id, report_slug, owner_email, domain, points, published_at, data)
      VALUES (${safeId}, ${safeSlug}, ${normalized.ownerEmail}, ${normalized.domain}, ${normalized.points}, ${normalized.publishedAt}::timestamptz, ${JSON.stringify(normalized)}::jsonb)
      ON CONFLICT (report_slug) DO UPDATE SET
        domain = EXCLUDED.domain,
        points = EXCLUDED.points,
        data = EXCLUDED.data
    `;
    return;
  }

  if (mongo) return;

  await ensureDir(LEADERBOARD_DIR);
  await fs.writeFile(
    path.join(LEADERBOARD_DIR, `${safeSlug}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function getLeaderboardEntryBySlug(
  reportSlug: string
): Promise<LeaderboardEntry | null> {
  const safeSlug = sanitizeId(reportSlug);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<LeaderboardEntry>("sitescope_leaderboard")
      .findOne({ reportSlug: safeSlug }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_leaderboard WHERE report_slug = ${safeSlug} LIMIT 1
    `) as Array<{ data: LeaderboardEntry }>;
    if (rows[0]?.data) return rows[0].data;
  }
  try {
    const raw = await fs.readFile(
      path.join(LEADERBOARD_DIR, `${safeSlug}.json`),
      "utf-8"
    );
    return JSON.parse(raw) as LeaderboardEntry;
  } catch {
    return null;
  }
}

export async function listLeaderboardEntries(limit = 200): Promise<LeaderboardEntry[]> {
  const mongo = await getMongoDb();
  const mongoItems = mongo
    ? await mongo
        .collection<LeaderboardEntry>("sitescope_leaderboard")
        .find({}, { projection: { _id: 0 } })
        .sort({ points: -1, publishedAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgItems: LeaderboardEntry[] = sql
    ? (
        (await sql`
          SELECT data FROM sitescope_leaderboard
          ORDER BY points DESC, published_at DESC
          LIMIT ${limit}
        `) as Array<{ data: LeaderboardEntry }>
      ).map((r) => r.data)
    : [];

  let combined: LeaderboardEntry[];
  if (mongoItems) {
    const map = new Map<string, LeaderboardEntry>();
    for (const item of [...mongoItems, ...pgItems]) {
      if (item?.reportSlug && !map.has(item.reportSlug)) {
        map.set(item.reportSlug, item);
      }
    }
    combined = Array.from(map.values());
  } else if (sql) {
    combined = pgItems;
  } else {
    try {
      await ensureDir(LEADERBOARD_DIR);
      const files = await fs.readdir(LEADERBOARD_DIR);
      const localItems: LeaderboardEntry[] = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try {
          const raw = await fs.readFile(path.join(LEADERBOARD_DIR, f), "utf-8");
          localItems.push(JSON.parse(raw) as LeaderboardEntry);
        } catch {
          // ignore
        }
      }
      combined = localItems;
    } catch {
      combined = [];
    }
  }

  return combined
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
    })
    .slice(0, limit);
}

export async function getLastLeaderboardPostAtForUser(
  email: string
): Promise<string | null> {
  const norm = email.trim().toLowerCase();
  const [profile, entries] = await Promise.all([
    getRawProfileByEmail(norm),
    listLeaderboardEntries(200),
  ]);
  const entryDates = entries
    .filter((e) => e.ownerEmail.toLowerCase() === norm)
    .map((e) => new Date(e.publishedAt).getTime())
    .filter((ms) => Number.isFinite(ms));

  const profileMs = profile?.lastLeaderboardPostAt
    ? new Date(profile.lastLeaderboardPostAt).getTime()
    : 0;
  const maxMs = Math.max(profileMs || 0, ...(entryDates.length ? entryDates : [0]));
  return maxMs > 0 ? new Date(maxMs).toISOString() : null;
}

export async function deleteLeaderboardEntryBySlug(reportSlug: string): Promise<void> {
  const safeSlug = sanitizeId(reportSlug);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_leaderboard").deleteMany({ reportSlug: safeSlug });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_leaderboard WHERE report_slug = ${safeSlug}`;
  }
  await fs.unlink(path.join(LEADERBOARD_DIR, `${safeSlug}.json`)).catch(() => {});
}

export async function deleteLeaderboardEntriesByOwnerEmail(ownerEmail: string): Promise<void> {
  const norm = ownerEmail.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_leaderboard").deleteMany({ ownerEmail: norm });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_leaderboard WHERE owner_email = ${norm}`;
  }
  try {
    await ensureDir(LEADERBOARD_DIR);
    const files = await fs.readdir(LEADERBOARD_DIR);
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      const p = path.join(LEADERBOARD_DIR, f);
      const raw = await fs.readFile(p, "utf-8").catch(() => "");
      if (!raw) continue;
      const item = JSON.parse(raw) as LeaderboardEntry;
      if (item.ownerEmail?.toLowerCase() === norm) {
        await fs.unlink(p).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

/* ---------------- Banning & Multi-Layer Telemetry ---------------- */

export async function saveBanRecord(ban: UserBanRecord): Promise<void> {
  const safeId = sanitizeId(ban.id);
  const clean: UserBanRecord = {
    ...ban,
    id: safeId,
    targetEmail: ban.targetEmail ? ban.targetEmail.trim().toLowerCase() : undefined,
  };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_bans")
      .updateOne({ id: safeId }, { $set: clean }, { upsert: true });
  }

  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_bans (id, target_email, active, data, updated_at)
      VALUES (${safeId}, ${clean.targetEmail ?? null}, ${clean.active}, ${JSON.stringify(clean)}::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET
        target_email = EXCLUDED.target_email,
        active = EXCLUDED.active,
        data = EXCLUDED.data,
        updated_at = NOW()
    `;
    return;
  }

  if (mongo) return;
  await ensureDir(BANS_DIR);
  await fs.writeFile(
    path.join(BANS_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function listAllBans(limit = 300): Promise<UserBanRecord[]> {
  const mongo = await getMongoDb();
  const mongoItems = mongo
    ? await mongo
        .collection<UserBanRecord>("sitescope_bans")
        .find({}, { projection: { _id: 0 } })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgItems: UserBanRecord[] = sql
    ? (
        (await sql`
          SELECT data FROM sitescope_bans
          ORDER BY updated_at DESC
          LIMIT ${limit}
        `) as Array<{ data: UserBanRecord }>
      ).map((r) => r.data)
    : [];

  let combined: UserBanRecord[];
  if (mongoItems) {
    const map = new Map<string, UserBanRecord>();
    for (const item of [...mongoItems, ...pgItems]) {
      if (item?.id && !map.has(item.id)) map.set(item.id, item);
    }
    combined = Array.from(map.values());
  } else if (sql) {
    combined = pgItems;
  } else {
    try {
      await ensureDir(BANS_DIR);
      const files = await fs.readdir(BANS_DIR);
      const arr: UserBanRecord[] = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try {
          const raw = await fs.readFile(path.join(BANS_DIR, f), "utf-8");
          arr.push(JSON.parse(raw) as UserBanRecord);
        } catch {
          // ignore
        }
      }
      combined = arr;
    } catch {
      combined = [];
    }
  }

  return combined
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, limit);
}

export async function deactivateBanById(id: string): Promise<UserBanRecord | null> {
  const safeId = sanitizeId(id);
  const all = await listAllBans(300);
  const existing = all.find((b) => b.id === safeId);
  if (!existing) return null;
  const updated: UserBanRecord = {
    ...existing,
    active: false,
    updatedAt: new Date().toISOString(),
  };
  await saveBanRecord(updated);
  return updated;
}

export async function deleteBanById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_bans").deleteOne({ id: safeId });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`DELETE FROM sitescope_bans WHERE id = ${safeId}`;
  }
  await fs.unlink(path.join(BANS_DIR, `${safeId}.json`)).catch(() => {});
}

export async function saveTelemetryRecord(
  record: UserTelemetryRecord
): Promise<void> {
  const norm = record.email.trim().toLowerCase();
  const clean: UserTelemetryRecord = { ...record, email: norm };

  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_telemetry")
      .updateOne({ email: norm }, { $set: clean }, { upsert: true });
  }
  const sql = await ensureSchema();
  if (sql) {
    await sql`
      INSERT INTO sitescope_telemetry (email, data, last_seen_at)
      VALUES (${norm}, ${JSON.stringify(clean)}::jsonb, NOW())
      ON CONFLICT (email) DO UPDATE SET
        data = EXCLUDED.data,
        last_seen_at = NOW()
    `;
    return;
  }
  if (mongo) return;
  await ensureDir(TELEMETRY_DIR);
  await fs.writeFile(
    path.join(TELEMETRY_DIR, `${sanitizeEmailKey(norm)}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function getTelemetryByEmail(
  email: string
): Promise<UserTelemetryRecord | null> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<UserTelemetryRecord>("sitescope_telemetry")
      .findOne({ email: norm }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  const sql = await ensureSchema();
  if (sql) {
    const rows = (await sql`
      SELECT data FROM sitescope_telemetry WHERE email = ${norm} LIMIT 1
    `) as Array<{ data: UserTelemetryRecord }>;
    if (rows[0]?.data) return rows[0].data;
  }
  try {
    const raw = await fs.readFile(
      path.join(TELEMETRY_DIR, `${sanitizeEmailKey(norm)}.json`),
      "utf-8"
    );
    return JSON.parse(raw) as UserTelemetryRecord;
  } catch {
    return null;
  }
}

export async function listAllTelemetry(
  limit = 400
): Promise<UserTelemetryRecord[]> {
  const mongo = await getMongoDb();
  const mongoItems = mongo
    ? await mongo
        .collection<UserTelemetryRecord>("sitescope_telemetry")
        .find({}, { projection: { _id: 0 } })
        .sort({ lastSeenAt: -1 })
        .limit(limit)
        .toArray()
    : null;

  const sql = await ensureSchema();
  const pgItems: UserTelemetryRecord[] = sql
    ? (
        (await sql`
          SELECT data FROM sitescope_telemetry
          ORDER BY last_seen_at DESC
          LIMIT ${limit}
        `) as Array<{ data: UserTelemetryRecord }>
      ).map((r) => r.data)
    : [];

  if (mongoItems) {
    const map = new Map<string, UserTelemetryRecord>();
    for (const item of [...mongoItems, ...pgItems]) {
      if (item?.email && !map.has(item.email.toLowerCase())) {
        map.set(item.email.toLowerCase(), item);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime())
      .slice(0, limit);
  }
  if (sql) return pgItems;

  try {
    await ensureDir(TELEMETRY_DIR);
    const files = await fs.readdir(TELEMETRY_DIR);
    const arr: UserTelemetryRecord[] = [];
    for (const f of files.slice(0, limit)) {
      if (!f.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(TELEMETRY_DIR, f), "utf-8");
        arr.push(JSON.parse(raw) as UserTelemetryRecord);
      } catch {
        // ignore
      }
    }
    return arr.sort(
      (a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime()
    );
  } catch {
    return [];
  }
}

/* ---------------- Audit Projects & Collections ---------------- */

export async function saveProject(project: AuditProjectRecord): Promise<void> {
  const safeId = sanitizeId(project.id);
  const normalized: AuditProjectRecord = {
    ...project,
    id: safeId,
    ownerEmail: project.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_projects")
      .updateOne({ id: safeId }, { $set: normalized }, { upsert: true });
    return;
  }
  await ensureDir(PROJECTS_DIR);
  await fs.writeFile(
    path.join(PROJECTS_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function getProjectById(id: string): Promise<AuditProjectRecord | null> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<AuditProjectRecord>("sitescope_projects")
      .findOne({ id: safeId }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  try {
    const raw = await fs.readFile(path.join(PROJECTS_DIR, `${safeId}.json`), "utf-8");
    return JSON.parse(raw) as AuditProjectRecord;
  } catch {
    return null;
  }
}

export async function listProjectsByEmail(email: string): Promise<AuditProjectRecord[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<AuditProjectRecord>("sitescope_projects")
      .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
      .sort({ updatedAt: -1 })
      .limit(60)
      .toArray();
  }
  try {
    await ensureDir(PROJECTS_DIR);
    const files = await fs.readdir(PROJECTS_DIR);
    const out: AuditProjectRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const item = JSON.parse(
          await fs.readFile(path.join(PROJECTS_DIR, f), "utf-8")
        ) as AuditProjectRecord;
        if (item.ownerEmail.toLowerCase() === normalized) out.push(item);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteProjectById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_projects").deleteOne({ id: safeId });
    await mongo
      .collection("sitescope_reports")
      .updateMany({ projectId: safeId }, { $unset: { projectId: "" } });
    return;
  }
  await fs.unlink(path.join(PROJECTS_DIR, `${safeId}.json`)).catch(() => {});
}

export async function assignReportToProject(
  reportSlug: string,
  projectId?: string
): Promise<ReportData | null> {
  const report = await getReportBySlug(reportSlug);
  if (!report) return null;
  const updated: ReportData = {
    ...report,
    projectId: projectId ? sanitizeId(projectId) : undefined,
  };
  await saveReport(updated);
  return updated;
}

/* ---------------- Batch Website Audits ---------------- */

export async function saveBatchAudit(batch: BatchAuditRecord): Promise<void> {
  const safeId = sanitizeId(batch.id);
  const normalized: BatchAuditRecord = {
    ...batch,
    id: safeId,
    ownerEmail: batch.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_batches")
      .updateOne({ id: safeId }, { $set: normalized }, { upsert: true });
    return;
  }
  await ensureDir(BATCHES_DIR);
  await fs.writeFile(
    path.join(BATCHES_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function getBatchAudit(id: string): Promise<BatchAuditRecord | null> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    const doc = await mongo
      .collection<BatchAuditRecord>("sitescope_batches")
      .findOne({ id: safeId }, { projection: { _id: 0 } });
    if (doc) return doc;
  }
  try {
    const raw = await fs.readFile(path.join(BATCHES_DIR, `${safeId}.json`), "utf-8");
    return JSON.parse(raw) as BatchAuditRecord;
  } catch {
    return null;
  }
}

export async function listBatchesByEmail(email: string): Promise<BatchAuditRecord[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<BatchAuditRecord>("sitescope_batches")
      .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(40)
      .toArray();
  }
  try {
    await ensureDir(BATCHES_DIR);
    const files = await fs.readdir(BATCHES_DIR);
    const out: BatchAuditRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const item = JSON.parse(
          await fs.readFile(path.join(BATCHES_DIR, f), "utf-8")
        ) as BatchAuditRecord;
        if (item.ownerEmail.toLowerCase() === normalized) out.push(item);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function getRequestsByIds(ids: string[]): Promise<ReviewRequestRecord[]> {
  const cleanIds = Array.from(new Set(ids.map((id) => sanitizeId(id)).filter(Boolean)));
  if (cleanIds.length === 0) return [];
  const mongo = await getMongoDb();
  if (mongo) {
    const docs = await mongo
      .collection<ReviewRequestRecord>("sitescope_requests")
      .find({ id: { $in: cleanIds } }, { projection: { _id: 0 } })
      .toArray();
    const checked = await Promise.all(docs.map(reconcileStaleRequest));
    const byId = new Map(checked.map((d) => [d.id, d]));
    return cleanIds.map((id) => byId.get(id)).filter((d): d is ReviewRequestRecord => Boolean(d));
  }
  const resolved = await Promise.all(cleanIds.map((id) => getRequest(id)));
  return resolved.filter((d): d is ReviewRequestRecord => Boolean(d));
}

/* ---------------- Custom User Webhooks ---------------- */

export async function saveUserWebhook(webhook: UserWebhookRecord): Promise<void> {
  const safeId = sanitizeId(webhook.id);
  const normalized: UserWebhookRecord = {
    ...webhook,
    id: safeId,
    ownerEmail: webhook.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_user_webhooks")
      .updateOne({ id: safeId }, { $set: normalized }, { upsert: true });
    return;
  }
  await ensureDir(USER_WEBHOOKS_DIR);
  await fs.writeFile(
    path.join(USER_WEBHOOKS_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function listUserWebhooksByEmail(email: string): Promise<UserWebhookRecord[]> {
  const normalized = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<UserWebhookRecord>("sitescope_user_webhooks")
      .find({ ownerEmail: normalized }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();
  }
  try {
    await ensureDir(USER_WEBHOOKS_DIR);
    const files = await fs.readdir(USER_WEBHOOKS_DIR);
    const out: UserWebhookRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const w = JSON.parse(
          await fs.readFile(path.join(USER_WEBHOOKS_DIR, f), "utf-8")
        ) as UserWebhookRecord;
        if (w.ownerEmail.toLowerCase() === normalized) out.push(w);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteUserWebhookById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_user_webhooks").deleteOne({ id: safeId });
    return;
  }
  await fs.unlink(path.join(USER_WEBHOOKS_DIR, `${safeId}.json`)).catch(() => {});
}

// =========================================================================
// VERIFIED DOMAINS (OWNERSHIP VERIFICATION FOR SAFE AUDIT MODES)
// =========================================================================

export async function saveVerifiedDomain(record: VerifiedDomainRecord): Promise<void> {
  const safeId = sanitizeId(record.id);
  const normalized: VerifiedDomainRecord = {
    ...record,
    id: safeId,
    ownerEmail: record.ownerEmail.trim().toLowerCase(),
    host: record.host.trim().toLowerCase().replace(/^www\./, ""),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_verified_domains")
      .updateOne(
        { ownerEmail: normalized.ownerEmail, host: normalized.host },
        { $set: normalized },
        { upsert: true }
      );
    return;
  }
  await ensureDir(VERIFIED_DOMAINS_DIR);
  await fs.writeFile(
    path.join(VERIFIED_DOMAINS_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function listVerifiedDomainsByEmail(
  email: string
): Promise<VerifiedDomainRecord[]> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<VerifiedDomainRecord>("sitescope_verified_domains")
      .find({ ownerEmail: norm }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
  }
  try {
    await ensureDir(VERIFIED_DOMAINS_DIR);
    const files = await fs.readdir(VERIFIED_DOMAINS_DIR);
    const out: VerifiedDomainRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(VERIFIED_DOMAINS_DIR, f), "utf-8")
        ) as VerifiedDomainRecord;
        if (rec.ownerEmail.toLowerCase() === norm) out.push(rec);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function isDomainVerifiedForUser(
  email: string,
  hostOrUrl: string
): Promise<boolean> {
  if (isAdminEmail(email)) return true;
  let host = hostOrUrl.trim().toLowerCase();
  try {
    host = new URL(/^https?:\/\//i.test(host) ? host : `https://${host}`).hostname.replace(
      /^www\./,
      ""
    );
  } catch {
    host = host.replace(/^www\./, "");
  }
  const list = await listVerifiedDomainsByEmail(email);
  return list.some((d) => d.verified && d.host === host);
}

export async function deleteVerifiedDomainById(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_verified_domains").deleteOne({ id: safeId });
    return;
  }
  await fs.unlink(path.join(VERIFIED_DOMAINS_DIR, `${safeId}.json`)).catch(() => {});
}

// =========================================================================
// FINDING ACCURACY & FALSE-POSITIVE LEARNING FEEDBACK
// =========================================================================

export async function saveFindingFeedback(record: FindingFeedbackRecord): Promise<void> {
  const safeId = sanitizeId(record.id);
  const normalized: FindingFeedbackRecord = {
    ...record,
    id: safeId,
    userEmail: record.userEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_finding_feedback")
      .updateOne({ id: safeId }, { $set: normalized }, { upsert: true });
    return;
  }
  await ensureDir(FINDING_FEEDBACK_DIR);
  await fs.writeFile(
    path.join(FINDING_FEEDBACK_DIR, `${safeId}.json`),
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );
}

export async function listAllFindingFeedback(
  limitCount = 250
): Promise<FindingFeedbackRecord[]> {
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<FindingFeedbackRecord>("sitescope_finding_feedback")
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limitCount)
      .toArray();
  }
  try {
    await ensureDir(FINDING_FEEDBACK_DIR);
    const files = await fs.readdir(FINDING_FEEDBACK_DIR);
    const out: FindingFeedbackRecord[] = [];
    for (const f of files.slice(0, limitCount)) {
      if (!f.endsWith(".json")) continue;
      try {
        out.push(
          JSON.parse(
            await fs.readFile(path.join(FINDING_FEEDBACK_DIR, f), "utf-8")
          ) as FindingFeedbackRecord
        );
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

// =========================================================================
// REAL USER PERFORMANCE MONITORING (RUM)
// =========================================================================

export async function saveRumMetricSample(sample: RumMetricSample): Promise<void> {
  const safeId = sanitizeId(sample.id);
  const host = sample.host.trim().toLowerCase().replace(/^www\./, "");
  const clean: RumMetricSample = { ...sample, id: safeId, host };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo.collection("sitescope_rum_samples").insertOne(clean);
    return;
  }
  await ensureDir(RUM_DIR);
  await fs.writeFile(
    path.join(RUM_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

function percentile75(nums: number[]): number | undefined {
  if (nums.length === 0) return undefined;
  const sorted = [...nums].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.75));
  return sorted[idx];
}

export async function getRumSummaryByHost(rawHost: string): Promise<RumSummary> {
  const host = rawHost.trim().toLowerCase().replace(/^www\./, "");
  let samples: RumMetricSample[] = [];
  const mongo = await getMongoDb();
  if (mongo) {
    samples = await mongo
      .collection<RumMetricSample>("sitescope_rum_samples")
      .find({ host }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
  } else {
    try {
      await ensureDir(RUM_DIR);
      const files = await fs.readdir(RUM_DIR);
      for (const f of files.slice(0, 300)) {
        if (!f.endsWith(".json")) continue;
        try {
          const item = JSON.parse(
            await fs.readFile(path.join(RUM_DIR, f), "utf-8")
          ) as RumMetricSample;
          if (item.host === host) samples.push(item);
        } catch {}
      }
      samples.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    } catch {
      samples = [];
    }
  }

  const lcps = samples
    .map((s) => s.lcpMs)
    .filter((v): v is number => typeof v === "number" && v > 0 && v < 60000);
  const clss = samples
    .map((s) => s.cls)
    .filter((v): v is number => typeof v === "number" && v >= 0 && v < 5);
  const inps = samples
    .map((s) => s.inpMs)
    .filter((v): v is number => typeof v === "number" && v > 0 && v < 15000);

  return {
    host,
    sampleCount: samples.length,
    p75LcpMs: percentile75(lcps),
    p75Cls: percentile75(clss),
    p75InpMs: percentile75(inps),
    lastSampleAt: samples[0]?.createdAt,
  };
}

// =========================================================================
// AUDIT RECIPES LIBRARY
// =========================================================================

export async function saveAuditRecipe(recipe: AuditRecipeRecord): Promise<void> {
  const safeId = sanitizeId(recipe.id);
  const clean: AuditRecipeRecord = {
    ...recipe,
    id: safeId,
    ownerEmail: recipe.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_recipes")
      .updateOne({ id: safeId }, { $set: clean }, { upsert: true });
    return;
  }
  await ensureDir(RECIPES_DIR);
  await fs.writeFile(
    path.join(RECIPES_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function listAuditRecipesForUser(
  email?: string | null
): Promise<AuditRecipeRecord[]> {
  const norm = email?.trim().toLowerCase() ?? null;
  const mongo = await getMongoDb();
  if (mongo) {
    const query = norm
      ? { $or: [{ isPublic: true }, { ownerEmail: norm }] }
      : { isPublic: true };
    return mongo
      .collection<AuditRecipeRecord>("sitescope_recipes")
      .find(query, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(80)
      .toArray();
  }
  try {
    await ensureDir(RECIPES_DIR);
    const files = await fs.readdir(RECIPES_DIR);
    const out: AuditRecipeRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(RECIPES_DIR, f), "utf-8")
        ) as AuditRecipeRecord;
        if (rec.isPublic || (norm && rec.ownerEmail.toLowerCase() === norm)) {
          out.push(rec);
        }
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteAuditRecipeById(
  id: string,
  ownerEmail: string
): Promise<boolean> {
  const safeId = sanitizeId(id);
  const norm = ownerEmail.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const res = await mongo
      .collection("sitescope_recipes")
      .deleteOne({ id: safeId, ownerEmail: norm });
    return res.deletedCount > 0;
  }
  try {
    const fp = path.join(RECIPES_DIR, `${safeId}.json`);
    const rec = JSON.parse(await fs.readFile(fp, "utf-8")) as AuditRecipeRecord;
    if (rec.ownerEmail.toLowerCase() !== norm) return false;
    await fs.unlink(fp);
    return true;
  } catch {
    return false;
  }
}

// =========================================================================
// JOURNEY MONITORS
// =========================================================================

export async function saveJourneyMonitor(j: JourneyMonitorRecord): Promise<void> {
  const safeId = sanitizeId(j.id);
  const clean: JourneyMonitorRecord = {
    ...j,
    id: safeId,
    ownerEmail: j.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_journeys")
      .updateOne({ id: safeId }, { $set: clean }, { upsert: true });
    return;
  }
  await ensureDir(JOURNEYS_DIR);
  await fs.writeFile(
    path.join(JOURNEYS_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function getJourneyMonitorById(
  id: string
): Promise<JourneyMonitorRecord | null> {
  const safeId = sanitizeId(id);
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<JourneyMonitorRecord>("sitescope_journeys")
      .findOne({ id: safeId }, { projection: { _id: 0 } });
  }
  try {
    return JSON.parse(
      await fs.readFile(path.join(JOURNEYS_DIR, `${safeId}.json`), "utf-8")
    ) as JourneyMonitorRecord;
  } catch {
    return null;
  }
}

export async function listJourneyMonitorsByEmail(
  email: string
): Promise<JourneyMonitorRecord[]> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<JourneyMonitorRecord>("sitescope_journeys")
      .find({ ownerEmail: norm }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(60)
      .toArray();
  }
  try {
    await ensureDir(JOURNEYS_DIR);
    const files = await fs.readdir(JOURNEYS_DIR);
    const out: JourneyMonitorRecord[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(JOURNEYS_DIR, f), "utf-8")
        ) as JourneyMonitorRecord;
        if (rec.ownerEmail.toLowerCase() === norm) out.push(rec);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function listAllJourneyMonitors(): Promise<JourneyMonitorRecord[]> {
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<JourneyMonitorRecord>("sitescope_journeys")
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
  }
  try {
    await ensureDir(JOURNEYS_DIR);
    const files = await fs.readdir(JOURNEYS_DIR);
    const out: JourneyMonitorRecord[] = [];
    for (const f of files.slice(0, 200)) {
      if (!f.endsWith(".json")) continue;
      try {
        out.push(
          JSON.parse(
            await fs.readFile(path.join(JOURNEYS_DIR, f), "utf-8")
          ) as JourneyMonitorRecord
        );
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteJourneyMonitorById(
  id: string,
  ownerEmail: string
): Promise<boolean> {
  const safeId = sanitizeId(id);
  const norm = ownerEmail.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    const res = await mongo
      .collection("sitescope_journeys")
      .deleteOne({ id: safeId, ownerEmail: norm });
    return res.deletedCount > 0;
  }
  try {
    const fp = path.join(JOURNEYS_DIR, `${safeId}.json`);
    const rec = JSON.parse(await fs.readFile(fp, "utf-8")) as JourneyMonitorRecord;
    if (rec.ownerEmail.toLowerCase() !== norm) return false;
    await fs.unlink(fp);
    return true;
  } catch {
    return false;
  }
}

// =========================================================================
// WEBSITE CHANGE INBOX
// =========================================================================

export async function saveChangeInboxItem(item: ChangeInboxItem): Promise<void> {
  const safeId = sanitizeId(item.id);
  const clean: ChangeInboxItem = {
    ...item,
    id: safeId,
    ownerEmail: item.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_change_inbox")
      .updateOne({ id: safeId }, { $set: clean }, { upsert: true });
    return;
  }
  await ensureDir(CHANGE_INBOX_DIR);
  await fs.writeFile(
    path.join(CHANGE_INBOX_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function listChangeInboxByEmail(
  email: string,
  limitCount = 80
): Promise<ChangeInboxItem[]> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<ChangeInboxItem>("sitescope_change_inbox")
      .find({ ownerEmail: norm }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limitCount)
      .toArray();
  }
  try {
    await ensureDir(CHANGE_INBOX_DIR);
    const files = await fs.readdir(CHANGE_INBOX_DIR);
    const out: ChangeInboxItem[] = [];
    for (const f of files.slice(0, 250)) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(CHANGE_INBOX_DIR, f), "utf-8")
        ) as ChangeInboxItem;
        if (rec.ownerEmail.toLowerCase() === norm) out.push(rec);
      } catch {}
    }
    return out
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, limitCount);
  } catch {
    return [];
  }
}

export async function acknowledgeChangeInboxItem(
  id: string,
  ownerEmail: string,
  acknowledged = true
): Promise<ChangeInboxItem | null> {
  const safeId = sanitizeId(id);
  const norm = ownerEmail.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_change_inbox")
      .updateOne({ id: safeId, ownerEmail: norm }, { $set: { acknowledged } });
    return mongo
      .collection<ChangeInboxItem>("sitescope_change_inbox")
      .findOne({ id: safeId, ownerEmail: norm }, { projection: { _id: 0 } });
  }
  try {
    const fp = path.join(CHANGE_INBOX_DIR, `${safeId}.json`);
    const rec = JSON.parse(await fs.readFile(fp, "utf-8")) as ChangeInboxItem;
    if (rec.ownerEmail.toLowerCase() !== norm) return null;
    const updated: ChangeInboxItem = { ...rec, acknowledged };
    await fs.writeFile(fp, JSON.stringify(updated, null, 2), "utf-8");
    return updated;
  } catch {
    return null;
  }
}

// =========================================================================
// RELEASE GUARDIAN RUNS
// =========================================================================

export async function saveReleaseGuardianRun(run: ReleaseGuardianRun): Promise<void> {
  const safeId = sanitizeId(run.id);
  const clean: ReleaseGuardianRun = {
    ...run,
    id: safeId,
    ownerEmail: run.ownerEmail.trim().toLowerCase(),
  };
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_release_guardian")
      .updateOne({ id: safeId }, { $set: clean }, { upsert: true });
    return;
  }
  await ensureDir(GUARDIAN_DIR);
  await fs.writeFile(
    path.join(GUARDIAN_DIR, `${safeId}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function getReleaseGuardianRunByRequestId(
  requestId: string
): Promise<ReleaseGuardianRun | null> {
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<ReleaseGuardianRun>("sitescope_release_guardian")
      .findOne({ requestId }, { projection: { _id: 0 } });
  }
  try {
    await ensureDir(GUARDIAN_DIR);
    const files = await fs.readdir(GUARDIAN_DIR);
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(GUARDIAN_DIR, f), "utf-8")
        ) as ReleaseGuardianRun;
        if (rec.requestId === requestId) return rec;
      } catch {}
    }
    return null;
  } catch {
    return null;
  }
}

export async function listReleaseGuardianRunsByEmail(
  email: string
): Promise<ReleaseGuardianRun[]> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<ReleaseGuardianRun>("sitescope_release_guardian")
      .find({ ownerEmail: norm }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
  }
  try {
    await ensureDir(GUARDIAN_DIR);
    const files = await fs.readdir(GUARDIAN_DIR);
    const out: ReleaseGuardianRun[] = [];
    for (const f of files.slice(0, 150)) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(GUARDIAN_DIR, f), "utf-8")
        ) as ReleaseGuardianRun;
        if (rec.ownerEmail.toLowerCase() === norm) out.push(rec);
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function listAllReleaseGuardianRuns(): Promise<ReleaseGuardianRun[]> {
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<ReleaseGuardianRun>("sitescope_release_guardian")
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
  }
  try {
    await ensureDir(GUARDIAN_DIR);
    const files = await fs.readdir(GUARDIAN_DIR);
    const out: ReleaseGuardianRun[] = [];
    for (const f of files.slice(0, 200)) {
      if (!f.endsWith(".json")) continue;
      try {
        out.push(
          JSON.parse(
            await fs.readFile(path.join(GUARDIAN_DIR, f), "utf-8")
          ) as ReleaseGuardianRun
        );
      } catch {}
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

// =========================================================================
// AGENCY FLEET CLIENT ASSIGNMENTS & GUEST TRIALS
// =========================================================================

export async function saveFleetClientAssignment(
  entry: FleetClientAssignment
): Promise<void> {
  const norm = entry.ownerEmail.trim().toLowerCase();
  const host = entry.host.trim().toLowerCase().replace(/^www\./, "");
  const clean: FleetClientAssignment = { ...entry, ownerEmail: norm, host };
  const key = `${sanitizeId(norm.replace(/[^a-z0-9]/g, "_"))}__${sanitizeId(host.replace(/[^a-z0-9.-]/g, "_"))}`;
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_fleet_clients")
      .updateOne({ ownerEmail: norm, host }, { $set: clean }, { upsert: true });
    return;
  }
  await ensureDir(FLEET_CLIENTS_DIR);
  await fs.writeFile(
    path.join(FLEET_CLIENTS_DIR, `${key}.json`),
    JSON.stringify(clean, null, 2),
    "utf-8"
  );
}

export async function listFleetClientAssignmentsByEmail(
  email: string
): Promise<FleetClientAssignment[]> {
  const norm = email.trim().toLowerCase();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection<FleetClientAssignment>("sitescope_fleet_clients")
      .find({ ownerEmail: norm }, { projection: { _id: 0 } })
      .limit(150)
      .toArray();
  }
  try {
    await ensureDir(FLEET_CLIENTS_DIR);
    const files = await fs.readdir(FLEET_CLIENTS_DIR);
    const out: FleetClientAssignment[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(FLEET_CLIENTS_DIR, f), "utf-8")
        ) as FleetClientAssignment;
        if (rec.ownerEmail.toLowerCase() === norm) out.push(rec);
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

export async function saveGuestTrial(trial: GuestTrialRecord): Promise<void> {
  const safeId = sanitizeId(trial.id);
  const mongo = await getMongoDb();
  if (mongo) {
    await mongo
      .collection("sitescope_guest_trials")
      .updateOne({ id: safeId }, { $set: trial }, { upsert: true });
    return;
  }
  await ensureDir(GUEST_TRIALS_DIR);
  await fs.writeFile(
    path.join(GUEST_TRIALS_DIR, `${safeId}.json`),
    JSON.stringify(trial, null, 2),
    "utf-8"
  );
}

export async function countRecentGuestTrialsByIpHash(
  ipHash: string,
  windowHours = 24
): Promise<number> {
  const cutoffIso = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
  const mongo = await getMongoDb();
  if (mongo) {
    return mongo
      .collection("sitescope_guest_trials")
      .countDocuments({ ipHash, createdAt: { $gte: cutoffIso } });
  }
  try {
    await ensureDir(GUEST_TRIALS_DIR);
    const files = await fs.readdir(GUEST_TRIALS_DIR);
    let count = 0;
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          await fs.readFile(path.join(GUEST_TRIALS_DIR, f), "utf-8")
        ) as GuestTrialRecord;
        if (rec.ipHash === ipHash && rec.createdAt >= cutoffIso) count += 1;
      } catch {}
    }
    return count;
  } catch {
    return 0;
  }
}

export async function claimGuestTrialByRequestId(params: {
  requestId: string;
  userEmail: string;
}): Promise<{ claimed: boolean; reportSlug?: string }> {
  const norm = params.userEmail.trim().toLowerCase();
  const req = await getRequest(params.requestId);
  if (!req || !req.guestTrialId || req.ownerEmail !== "guest@sitescope.local") {
    return { claimed: false };
  }
  await updateRequest(req.id, { ownerEmail: norm });
  if (req.reportSlug) {
    const rep = await getReportBySlug(req.reportSlug);
    if (rep) {
      await saveReport({ ...rep, ownerEmail: norm });
    }
  }
  return { claimed: true, reportSlug: req.reportSlug };
}
