import { isMongoConfigured } from "@/lib/mongo";
import { getDistributedQueueStats, type DistributedQueueStats } from "@/lib/queue";
import type { WorkerMetricsSnapshot } from "@/types/review";

export interface CloudStackStatus {
  vercel: { active: boolean; blob: boolean; region?: string };
  mongodb: { configured: boolean; dbName: string };
  postgres: { configured: boolean };
  render: { configured: boolean; workerUrl?: string; healthy?: boolean };
  firebase: { configured: boolean; projectId?: string };
  googleOAuth: { configured: boolean };
  redisQueue?: DistributedQueueStats;
  workerMetrics?: WorkerMetricsSnapshot;
}

export async function getCloudStackStatus(
  pingRender = false
): Promise<CloudStackStatus> {
  const renderUrl = process.env.RENDER_WORKER_URL?.trim();
  const workerSecret = process.env.RENDER_WORKER_SECRET?.trim() || "";
  let renderHealthy: boolean | undefined;
  let workerMetrics: WorkerMetricsSnapshot = { reachable: false };

  const redisQueue = await getDistributedQueueStats().catch(() => ({
    configured: false,
    connected: false,
    waitingQuick: 0,
    waitingFull: 0,
    activeQuick: 0,
    activeFull: 0,
    failedCount: 0,
  }));

  if (pingRender && renderUrl) {
    const cleanWorkerUrl = renderUrl.replace(/\/$/, "");
    try {
      const [healthRes, metricsRes] = await Promise.all([
        fetch(`${cleanWorkerUrl}/health`, {
          signal: AbortSignal.timeout(4000),
        }),
        fetch(`${cleanWorkerUrl}/metrics`, {
          headers: workerSecret ? { "x-worker-secret": workerSecret } : {},
          signal: AbortSignal.timeout(4000),
        }).catch(() => null),
      ]);
      renderHealthy = healthRes.ok;
      if (metricsRes && metricsRes.ok) {
        const m = (await metricsRes.json().catch(() => ({}))) as Omit<
          WorkerMetricsSnapshot,
          "reachable"
        >;
        workerMetrics = { reachable: true, ...m };
      } else {
        workerMetrics = { reachable: Boolean(healthRes.ok) };
      }
    } catch {
      renderHealthy = false;
      workerMetrics = { reachable: false };
    }
  }

  return {
    vercel: {
      active: Boolean(process.env.VERCEL),
      blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      region: process.env.VERCEL_REGION,
    },
    mongodb: {
      configured: isMongoConfigured(),
      dbName: process.env.MONGODB_DB?.trim() || "sitescope",
    },
    postgres: {
      configured: Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL),
    },
    render: {
      configured: Boolean(renderUrl),
      workerUrl: renderUrl ? renderUrl.replace(/\/$/, "") : undefined,
      healthy: renderHealthy,
    },
    firebase: {
      configured: Boolean(
        process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
          process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
      ),
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim(),
    },
    googleOAuth: {
      configured: Boolean(
        process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
      ),
    },
    redisQueue,
    workerMetrics,
  };
}
