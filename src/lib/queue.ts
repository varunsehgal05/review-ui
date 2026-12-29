import type { AuditAuthConfig, ReviewRequestRecord, SiteCategory } from "@/types/review";

export const QUICK_AUDIT_QUEUE_NAME = "sitescope-quick-audits";
export const FULL_AUDIT_QUEUE_NAME = "sitescope-full-audits";
export const MAX_CONCURRENT_AUDITS_PER_USER = 2;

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

async function getQueues() {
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

    const connection = globalThis.__sitescopeBullRedis as never;

    if (!globalThis.__sitescopeQuickQueue) {
      globalThis.__sitescopeQuickQueue = new Queue(QUICK_AUDIT_QUEUE_NAME, {
        connection,
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { age: 3600, count: 500 },
          removeOnFail: { age: 86400, count: 500 },
        },
      });
    }

    if (!globalThis.__sitescopeFullQueue) {
      globalThis.__sitescopeFullQueue = new Queue(FULL_AUDIT_QUEUE_NAME, {
        connection,
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { age: 3600, count: 500 },
          removeOnFail: { age: 86400, count: 500 },
        },
      });
    }

    return {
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
  const queues = await getQueues();
  if (!queues) {
    return { enqueued: false, lane };
  }

  const targetQueue = lane === "quick" ? queues.quickQueue : queues.fullQueue;
  const jobName = lane === "quick" ? "quick-audit" : "full-audit";

  await targetQueue.add(jobName, payload, {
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

  const queues = await getQueues();
  if (!queues) {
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
    queues.quickQueue.getWaitingCount().catch(() => 0),
    queues.fullQueue.getWaitingCount().catch(() => 0),
    queues.quickQueue.getActiveCount().catch(() => 0),
    queues.fullQueue.getActiveCount().catch(() => 0),
    queues.quickQueue.getFailedCount().catch(() => 0),
    queues.fullQueue.getFailedCount().catch(() => 0),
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

export function buildQueueProgressText(record: Pick<ReviewRequestRecord, "queuePosition" | "queueLane" | "status">): string {
  if (record.status === "Completed") return "Review complete";
  if (record.status === "Failed") return "Review failed";
  const laneTag = record.queueLane === "quick" ? "Quick lane" : "Full A–Z lane";
  if (record.queuePosition && record.queuePosition > 1) {
    return `Queued (#${record.queuePosition} in ${laneTag})`;
  }
  return `Queued (${laneTag})`;
}
