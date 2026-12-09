import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/server/security-headers";

const nextConfig: NextConfig = {
  async headers() {
    return buildSecurityHeaders({
      // Non-sensitive, build-time value (inlined only through NEXT_PUBLIC_*).
      backendUrl: process.env.NEXT_PUBLIC_BACKEND_URL,
      isDev: process.env.NODE_ENV !== "production",
    });
  },
};

export default nextConfig;
