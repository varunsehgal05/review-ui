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
  },
  outputFileTracingExcludes: {
    "/api/reviews": ["./node_modules/playwright/**/*"],
  },
  images: {
    unoptimized: true,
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
