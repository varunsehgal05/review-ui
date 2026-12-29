import type {
  AuditAuthConfig,
  AuditMode,
  AuditSimulationOptions,
  BullMqControlCenterSnapshot,
  BullMqJobItem,
  CustomTestScenarioInput,
  RedisMemoryMetrics,
  ReviewRequestRecord,
  SiteCategory,
} from "@/types/review";

export const QUICK_AUDIT_QUEUE_NAME = "sitescope-quick-audits";
export const FULL_AUDIT_QUEUE_NAME = "sitescope-full-audits";
export const MAX_CONCURRENT_AUDITS_PER_USER = 2;
export const MAX_CONCURRENT_AUDITS_PER_DOMAIN = 2;
export const DEFAULT_REDIS_FREE_MB = 30;

export interface AuditJobPayload {
  requestId: string;
  url: string;
  category: SiteCategory;
  focusQuestion: string;
  auditDepth: "standard" | "full";
  webhookUrl: string;
  callbackMeta?: {
    startedAt?: number;
    jobDescription?: string;
  };
  authConfig?: AuditAuthConfig;
  resumeInput?: {
    resumeUrl?: string;
    resumeText?: string;
  };
  customScenarios?: CustomTestScenarioInput[];
  auditMode?: AuditMode;
  simulationOptions?: AuditSimulationOptions;
}

export interface DistributedQueueStats {
  configured: boolean;
  connected: boolean;
  waitingQuick: number;
  waitingFull: number;
  activeQuick: number;
  activeFull: number;
  failedCount: number;
}

declare global {
  var __sitescopeBullRedis: unknown;
  var __sitescopeQuickQueue: unknown;
  var __sitescopeFullQueue: unknown;
}

export function getRedisQueueUrl(): string | null {
  const url =
    process.env.REDIS_URL?.trim() ||
    process.env.BULLMQ_REDIS_URL?.trim() ||
    "";
  return /^rediss?:\/\//i.test(url) ? url : null;
}

export function isDistributedQueueConfigured(): boolean {
  return Boolean(getRedisQueueUrl());
}

export function getAuditQueueLane(auditDepth?: "standard" | "full"): "quick" | "full" {
  return auditDepth === "standard" ? "quick" : "full";
}

export function isRetryableAuditError(errorMessage?: string | null): boolean {
  const msg = String(errorMessage || "").toLowerCase();
  if (!msg) return true;
  if (
    /invalid url|missing url|only http|private|loopback|metadata|cloudflare|captcha|bot protection|err_name_not_resolved|enotfound|not allowed|cancelled by user|http 400|http 401|http 403|http 404/.test(
      msg
    )
  ) {
    return false;
  }
  return true;
}

export function classifyRedisMemoryWarning(usedPct: number): RedisMemoryMetrics["warningLevel"] {
  if (usedPct >= 95) return "critical";
  if (usedPct >= 85) return "high";
  if (usedPct >= 70) return "elevated";
  return "ok";
}

export function computeDynamicAuditEtaSec(params: {
  auditDepth: "standard" | "full";
  queuePosition?: number;
  avgQuickSec?: number | null;
  avgFullSec?: number | null;
  workerCount?: number;
}): number {
  const baseRun =
    params.auditDepth === "standard"
      ? Math.max(20, Math.min(90, params.avgQuickSec ?? 34))
      : Math.max(45, Math.min(180, params.avgFullSec ?? 105));
  const waitingAhead = Math.max(0, (params.queuePosition ?? 1) - 1);
  const workers = Math.max(1, params.workerCount ?? 1);
  const avgWaitPerAhead = params.auditDepth === "standard" ? 28 : 70;
  return Math.round(baseRun + (waitingAhead * avgWaitPerAhead) / workers);
}

async function getRedisAndQueues() {
  const redisUrl = getRedisQueueUrl();
  if (!redisUrl) return null;

  try {
    const [{ default: IORedis }, { Queue }] = await Promise.all([
      import("ioredis"),
      import("bullmq"),
    ]);

    if (!globalThis.__sitescopeBullRedis) {
      globalThis.__sitescopeBullRedis = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        lazyConnect: false,
        tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
      });
    }

    const connection = globalThis.__sitescopeBullRedis as InstanceType<typeof IORedis>;

    const boundedOpts = {
      attempts: 2,
      backoff: { type: "exponential" as const, delay: 5000 },
      removeOnComplete: { age: 3600, count: 100 },
      removeOnFail: { age: 86400, count: 100 },
    };

    if (!globalThis.__sitescopeQuickQueue) {
      globalThis.__sitescopeQuickQueue = new Queue(QUICK_AUDIT_QUEUE_NAME, {
        connection: connection as never,
        defaultJobOptions: boundedOpts,
      });
    }

    if (!globalThis.__sitescopeFullQueue) {
      globalThis.__sitescopeFullQueue = new Queue(FULL_AUDIT_QUEUE_NAME, {
        connection: connection as never,
        defaultJobOptions: boundedOpts,
      });
    }

    return {
      redis: connection,
      quickQueue: globalThis.__sitescopeQuickQueue as InstanceType<typeof Queue>,
      fullQueue: globalThis.__sitescopeFullQueue as InstanceType<typeof Queue>,
    };
  } catch {
    return null;
  }
}

export async function enqueueDistributedAuditJob(
  payload: AuditJobPayload
): Promise<{
  enqueued: boolean;
  lane: "quick" | "full";
  queueName?: string;
  queuePosition?: number;
}> {
  const lane = getAuditQueueLane(payload.auditDepth);
  const ctx = await getRedisAndQueues();
  if (!ctx) {
    return { enqueued: false, lane };
  }

  // Keep BullMQ payload lean for 30 MB Free Redis tier (avoid large dumps in Redis)
  const compactPayload: AuditJobPayload = {
    ...payload,
    focusQuestion: String(payload.focusQuestion || "").slice(0, 500),
    ...(payload.resumeInput
      ? {
          resumeInput: {
            ...(payload.resumeInput.resumeUrl ? { resumeUrl: payload.resumeInput.resumeUrl } : {}),
            ...(payload.resumeInput.resumeText
              ? { resumeText: payload.resumeInput.resumeText.slice(0, 4000) }
              : {}),
          },
        }
      : {}),
  };

  const targetQueue = lane === "quick" ? ctx.quickQueue : ctx.fullQueue;
  const jobName = lane === "quick" ? "quick-audit" : "full-audit";

  await targetQueue.add(jobName, compactPayload, {
    jobId: payload.requestId,
    priority: lane === "quick" ? 1 : 5,
  });

  const [waiting, active] = await Promise.all([
    targetQueue.getWaitingCount().catch(() => 0),
    targetQueue.getActiveCount().catch(() => 0),
  ]);

  return {
    enqueued: true,
    lane,
    queueName: targetQueue.name,
    queuePosition: Math.max(1, waiting + active),
  };
}

export async function getRedisMemoryInfo(): Promise<RedisMemoryMetrics> {
  const configured = isDistributedQueueConfigured();
  const limitMbDefault = Number(process.env.REDIS_MEMORY_LIMIT_MB || DEFAULT_REDIS_FREE_MB);
  if (!configured) {
    return {
      configured: false,
      connected: false,
      usedBytes: 0,
      usedMb: 0,
      limitMb: limitMbDefault,
      usedPct: 0,
      warningLevel: "ok",
    };
  }

  const ctx = await getRedisAndQueues();
  if (!ctx) {
    return {
      configured: true,
      connected: false,
      usedBytes: 0,
      usedMb: 0,
      limitMb: limitMbDefault,
      usedPct: 0,
      warningLevel: "ok",
    };
  }

  try {
    const info = await ctx.redis.info("memory");
    const usedMatch = info.match(/used_memory:(\d+)/);
    const maxMatch = info.match(/maxmemory:(\d+)/);
    const usedBytes = usedMatch ? Number(usedMatch[1]) : 0;
    const rawMaxBytes = maxMatch ? Number(maxMatch[1]) : 0;
    const limitMb =
      rawMaxBytes > 0
        ? Math.round((rawMaxBytes / (1024 * 1024)) * 10) / 10
        : limitMbDefault;
    const usedMb = Math.round((usedBytes / (1024 * 1024)) * 100) / 100;
    const usedPct = Math.min(100, Math.round((usedMb / Math.max(1, limitMb)) * 100));
    return {
      configured: true,
      connected: true,
      usedBytes,
      usedMb,
      limitMb,
      usedPct,
      warningLevel: classifyRedisMemoryWarning(usedPct),
    };
  } catch {
    return {
      configured: true,
      connected: false,
      usedBytes: 0,
      usedMb: 0,
      limitMb: limitMbDefault,
      usedPct: 0,
      warningLevel: "ok",
    };
  }
}

export async function getDistributedQueueStats(): Promise<DistributedQueueStats> {
  const configured = isDistributedQueueConfigured();
  if (!configured) {
    return {
      configured: false,
      connected: false,
      waitingQuick: 0,
      waitingFull: 0,
      activeQuick: 0,
      activeFull: 0,
      failedCount: 0,
    };
  }

  const ctx = await getRedisAndQueues();
  if (!ctx) {
    return {
      configured: true,
      connected: false,
      waitingQuick: 0,
      waitingFull: 0,
      activeQuick: 0,
      activeFull: 0,
      failedCount: 0,
    };
  }

  const [wq, wf, aq, af, fq, ff] = await Promise.all([
    ctx.quickQueue.getWaitingCount().catch(() => 0),
    ctx.fullQueue.getWaitingCount().catch(() => 0),
    ctx.quickQueue.getActiveCount().catch(() => 0),
    ctx.fullQueue.getActiveCount().catch(() => 0),
    ctx.quickQueue.getFailedCount().catch(() => 0),
    ctx.fullQueue.getFailedCount().catch(() => 0),
  ]);

  return {
    configured: true,
    connected: true,
    waitingQuick: wq,
    waitingFull: wf,
    activeQuick: aq,
    activeFull: af,
    failedCount: fq + ff,
  };
}

export async function getBullMqControlCenterSnapshot(): Promise<BullMqControlCenterSnapshot> {
  const redisMemory = await getRedisMemoryInfo();
  const configured = isDistributedQueueConfigured();
  if (!configured) {
    return {
      configured: false,
      connected: false,
      counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 },
      oldestWaitingAgeSec: 0,
      redisMemory,
      jobs: [],
    };
  }

  const ctx = await getRedisAndQueues();
  if (!ctx) {
    return {
      configured: true,
      connected: false,
      counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 },
      oldestWaitingAgeSec: 0,
      redisMemory,
      jobs: [],
    };
  }

  const [qc, fc, qw, qa, qd, qf, fw, fa, fd, ff] = await Promise.all([
    ctx.quickQueue.getJobCounts("waiting", "active", "delayed", "completed", "failed"),
    ctx.fullQueue.getJobCounts("waiting", "active", "delayed", "completed", "failed"),
    ctx.quickQueue.getJobs(["waiting"], 0, 20, true).catch(() => []),
    ctx.quickQueue.getJobs(["active"], 0, 10, true).catch(() => []),
    ctx.quickQueue.getJobs(["delayed"], 0, 15, true).catch(() => []),
    ctx.quickQueue.getJobs(["failed"], 0, 25, false).catch(() => []),
    ctx.fullQueue.getJobs(["waiting"], 0, 20, true).catch(() => []),
    ctx.fullQueue.getJobs(["active"], 0, 10, true).catch(() => []),
    ctx.fullQueue.getJobs(["delayed"], 0, 15, true).catch(() => []),
    ctx.fullQueue.getJobs(["failed"], 0, 25, false).catch(() => []),
  ]);

  const now = Date.now();
  const mapJob = (
    j: {
      id?: string;
      data?: unknown;
      attemptsMade?: number;
      opts?: { attempts?: number };
      timestamp?: number;
      failedReason?: string;
    },
    queueName: string,
    lane: "quick" | "full",
    state: BullMqJobItem["state"]
  ): BullMqJobItem => {
    const payload = (j.data ?? {}) as Partial<AuditJobPayload>;
    const ts = Number(j.timestamp || now);
    return {
      id: String(j.id || payload.requestId || "unknown"),
      queueName,
      lane,
      state,
      url: String(payload.url || "—"),
      auditDepth: payload.auditDepth === "standard" ? "standard" : "full",
      attemptsMade: Number(j.attemptsMade || 0),
      maxAttempts: Number(j.opts?.attempts || 2),
      createdAt: new Date(ts).toISOString(),
      ageSec: Math.max(0, Math.round((now - ts) / 1000)),
      failedReason: j.failedReason ? String(j.failedReason).slice(0, 220) : undefined,
      retryable: state === "failed" ? isRetryableAuditError(j.failedReason) : undefined,
    };
  };

  const jobs: BullMqJobItem[] = [
    ...qa.map((j) => mapJob(j, QUICK_AUDIT_QUEUE_NAME, "quick", "active")),
    ...fa.map((j) => mapJob(j, FULL_AUDIT_QUEUE_NAME, "full", "active")),
    ...qw.map((j) => mapJob(j, QUICK_AUDIT_QUEUE_NAME, "quick", "waiting")),
    ...fw.map((j) => mapJob(j, FULL_AUDIT_QUEUE_NAME, "full", "waiting")),
    ...qd.map((j) => mapJob(j, QUICK_AUDIT_QUEUE_NAME, "quick", "delayed")),
    ...fd.map((j) => mapJob(j, FULL_AUDIT_QUEUE_NAME, "full", "delayed")),
    ...qf.map((j) => mapJob(j, QUICK_AUDIT_QUEUE_NAME, "quick", "failed")),
    ...ff.map((j) => mapJob(j, FULL_AUDIT_QUEUE_NAME, "full", "failed")),
  ];

  const waitingAges = jobs.filter((j) => j.state === "waiting").map((j) => j.ageSec);
  const oldestWaitingAgeSec = waitingAges.length > 0 ? Math.max(...waitingAges) : 0;

  return {
    configured: true,
    connected: true,
    counts: {
      waiting: (qc.waiting ?? 0) + (fc.waiting ?? 0),
      active: (qc.active ?? 0) + (fc.active ?? 0),
      delayed: (qc.delayed ?? 0) + (fc.delayed ?? 0),
      completed: (qc.completed ?? 0) + (fc.completed ?? 0),
      failed: (qc.failed ?? 0) + (fc.failed ?? 0),
    },
    oldestWaitingAgeSec,
    redisMemory,
    jobs: jobs.slice(0, 60),
  };
}

export async function cancelBullMqJob(requestId: string): Promise<{
  removedFromQueue: boolean;
  signaledActiveCancel: boolean;
}> {
  const ctx = await getRedisAndQueues();
  if (!ctx) {
    return { removedFromQueue: false, signaledActiveCancel: false };
  }

  let removedFromQueue = false;
  let signaledActiveCancel = false;

  // Always set short-lived cancellation flag so any active/retrying worker stops safely
  try {
    await ctx.redis.set(`sitescope:cancel:${requestId}`, "1", "EX", 600);
    signaledActiveCancel = true;
  } catch {}

  for (const queue of [ctx.quickQueue, ctx.fullQueue]) {
    try {
      const job = await queue.getJob(requestId);
      if (!job) continue;
      const state = await job.getState().catch(() => "unknown");
      if (state === "waiting" || state === "delayed" || state === "prioritized" || state === "paused") {
        await job.remove();
        removedFromQueue = true;
      }
    } catch {}
  }

  return { removedFromQueue, signaledActiveCancel };
}

export async function retryBullMqJob(requestId: string): Promise<{
  retried: boolean;
  reason?: string;
}> {
  const ctx = await getRedisAndQueues();
  if (!ctx) return { retried: false, reason: "Redis queue not configured." };

  for (const queue of [ctx.quickQueue, ctx.fullQueue]) {
    try {
      const job = await queue.getJob(requestId);
      if (!job) continue;
      const state = await job.getState().catch(() => "unknown");
      if (state !== "failed") {
        return { retried: false, reason: `Job is currently ${state}.` };
      }
      if (!isRetryableAuditError(job.failedReason)) {
        return {
          retried: false,
          reason: "Job failed due to a permanent URL/blocking error; fix target URL instead of retrying.",
        };
      }
      await job.retry();
      return { retried: true };
    } catch {}
  }

  return { retried: false, reason: "Job not found in BullMQ." };
}

export function buildQueueProgressText(
  record: Pick<ReviewRequestRecord, "queuePosition" | "queueLane" | "status">
): string {
  if (record.status === "Completed") return "Review complete";
  if (record.status === "Failed") return "Review failed";
  if (record.status === "Declined") return "Cancelled by user";
  const laneTag = record.queueLane === "quick" ? "Quick lane" : "Full A–Z lane";
  if (record.queuePosition && record.queuePosition > 1) {
    return `Queued (#${record.queuePosition} in ${laneTag})`;
  }
  return `Queued (${laneTag})`;
}
