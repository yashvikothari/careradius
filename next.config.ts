import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/server/security-headers";

const nextConfig: NextConfig = {
  // Inline only the backend URL and the publishable key. Never add a secret key.
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL ?? "",
    AMPLIFY_BACKEND_PUBLISHABLE_KEY:
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "",
  },
  async headers() {
    return buildSecurityHeaders({
      // Non-sensitive, build-time value (inlined only through NEXT_PUBLIC_*).
      backendUrl:
        process.env.AMPLIFY_BACKEND_URL ?? process.env.NEXT_PUBLIC_BACKEND_URL,
      isDev: process.env.NODE_ENV !== "production",
    });
  },
};

export default nextConfig;
