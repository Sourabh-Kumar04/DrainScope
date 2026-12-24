import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async redirects() {
    return [
      { source: "/workspace", destination: "/map?from=legacy", permanent: false },
      { source: "/workspace/hotspots", destination: "/hotspots?from=legacy", permanent: false },
      { source: "/workspace/screener", destination: "/screener?from=legacy", permanent: false },
      { source: "/workspace/analytics", destination: "/impact?from=legacy", permanent: false },
      { source: "/methodology", destination: "/about?from=legacy", permanent: false },
      { source: "/barapullah", destination: "/map?from=barapullah", permanent: false },
      { source: "/barapullah/:path*", destination: "/map?from=barapullah", permanent: false },
    ];
  },
  reactStrictMode: true,
};

export default nextConfig;
