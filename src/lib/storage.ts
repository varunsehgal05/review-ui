import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Redis } from "@upstash/redis";
import { put } from "@vercel/blob";
import type { ReportData, ReviewRequestRecord } from "@/types/review";

const DATA_ROOT = process.env.VERCEL
  ? path.join("/tmp", "sitescope-data")
  : path.join(process.cwd(), "data");
const REQUESTS_DIR = path.join(DATA_ROOT, "requests");
const REPORTS_DIR = path.join(DATA_ROOT, "reports");
const IMAGES_DIR = path.join(DATA_ROOT, "images");
const MAGIC_TOKENS_DIR = path.join(DATA_ROOT, "magic-tokens");

function getRedisClient(): Redis | null {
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

export async function saveRequest(req: ReviewRequestRecord): Promise<void> {
  const redis = getRedisClient();
  if (redis) {
    const email = req.ownerEmail.trim().toLowerCase();
    await redis.set(`sitescope:req:${sanitizeId(req.id)}`, req);
    await redis.sadd(`sitescope:user:reqs:${email}`, req.id);
    return;
  }

  await ensureDir(REQUESTS_DIR);
  const filePath = path.join(REQUESTS_DIR, `${sanitizeId(req.id)}.json`);
  await fs.writeFile(filePath, JSON.stringify(req, null, 2), "utf-8");
}

export async function getRequest(id: string): Promise<ReviewRequestRecord | null> {
  const redis = getRedisClient();
  if (redis) {
    const record = await redis.get<ReviewRequestRecord>(
      `sitescope:req:${sanitizeId(id)}`
    );
    return record ?? null;
  }

  try {
    const filePath = path.join(REQUESTS_DIR, `${sanitizeId(id)}.json`);
    const content = await fs.readFile(filePath, "utf-8");
    return JSON.parse(content) as ReviewRequestRecord;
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
        results.push(parsed);
      }
    } catch {
      // ignore malformed entry
    }
  }

  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function saveReport(report: ReportData): Promise<void> {
  const redis = getRedisClient();
  if (redis) {
    const email = report.ownerEmail.trim().toLowerCase();
    await redis.set(`sitescope:report:${sanitizeId(report.slug)}`, report);
    await redis.sadd(`sitescope:user:reports:${email}`, report.slug);
    return;
  }

  await ensureDir(REPORTS_DIR);
  const filePath = path.join(REPORTS_DIR, `${sanitizeId(report.slug)}.json`);
  await fs.writeFile(filePath, JSON.stringify(report, null, 2), "utf-8");
}

export async function getReportBySlug(slug: string): Promise<ReportData | null> {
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

export async function listReportsByEmail(email: string): Promise<ReportData[]> {
  const normalized = email.trim().toLowerCase();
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

  // On Vercel without Vercel Blob, embed compact JPEG data URI directly so images survive across lambdas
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
