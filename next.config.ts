import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Explicit value so the build no longer warns. "false" keeps the current prefetch behaviour.
  partialPrefetching: false,
};

export default nextConfig;
