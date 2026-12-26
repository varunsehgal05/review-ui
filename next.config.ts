import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "playwright",
    "playwright-core",
    "@sparticuz/chromium",
    "axe-core",
    "@axe-core/playwright",
  ],
  outputFileTracingIncludes: {
    "/api/reviews": [
      "./node_modules/playwright-core/**/*",
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/axe-core/**/*",
      "./node_modules/@axe-core/playwright/**/*",
    ],
    "/api/v1/audit": [
      "./node_modules/playwright-core/**/*",
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/axe-core/**/*",
      "./node_modules/@axe-core/playwright/**/*",
    ],
    "/api/monitors": [
      "./node_modules/playwright-core/**/*",
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/axe-core/**/*",
      "./node_modules/@axe-core/playwright/**/*",
    ],
    "/api/cron/monitors": [
      "./node_modules/playwright-core/**/*",
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/axe-core/**/*",
      "./node_modules/@axe-core/playwright/**/*",
    ],
    "/api/admin/**/*": [
      "./node_modules/playwright-core/**/*",
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/axe-core/**/*",
      "./node_modules/@axe-core/playwright/**/*",
    ],
  },
  outputFileTracingExcludes: {
    "/api/**/*": ["./node_modules/playwright/**/*"],
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
