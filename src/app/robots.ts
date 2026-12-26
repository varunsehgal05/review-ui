import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl =
    process.env.AUTH_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "https://review-ui-tau.vercel.app");

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/explore", "/compare", "/submit", "/r/portfolio-review-varun-sehgal", "/llms.txt"],
        disallow: ["/admin", "/api/"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
