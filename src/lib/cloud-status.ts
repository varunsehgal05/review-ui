import { isMongoConfigured } from "@/lib/mongo";

export interface CloudStackStatus {
  vercel: { active: boolean; blob: boolean; region?: string };
  mongodb: { configured: boolean; dbName: string };
  postgres: { configured: boolean };
  render: { configured: boolean; workerUrl?: string; healthy?: boolean };
  firebase: { configured: boolean; projectId?: string };
  googleOAuth: { configured: boolean };
}

export async function getCloudStackStatus(
  pingRender = false
): Promise<CloudStackStatus> {
  const renderUrl = process.env.RENDER_WORKER_URL?.trim();
  let renderHealthy: boolean | undefined;

  if (pingRender && renderUrl) {
    try {
      const res = await fetch(`${renderUrl.replace(/\/$/, "")}/health`, {
        signal: AbortSignal.timeout(4000),
      });
      renderHealthy = res.ok;
    } catch {
      renderHealthy = false;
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
  };
}
