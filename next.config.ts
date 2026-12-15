import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pastikan database wilayah resmi Kepmendagri 2025 + kode pos ter-bundle ke serverless /api/shop/regions
  outputFileTracingIncludes: {
    "/api/shop/regions": ["./src/data/indonesia_regions_2025.json.gz"],
  },
  // Cegah browser (khususnya iOS Safari & PWA standalone) meng-cache HTML versi lama
  async headers() {
    return [
      {
        source: "/((?!_next/static|_next/image|favicon.ico|suko-logo.png|assets).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          },
          {
            key: "Pragma",
            value: "no-cache",
          },
          {
            key: "Expires",
            value: "0",
          },
          {
            key: "Permissions-Policy",
            value: "geolocation=(self), camera=(self)",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
