import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async redirects() {
    return [
      { source: "/workspace", destination: "/map", permanent: false },
      { source: "/workspace/hotspots", destination: "/hotspots", permanent: false },
      { source: "/workspace/screener", destination: "/screener", permanent: false },
      { source: "/workspace/analytics", destination: "/impact", permanent: false },
      { source: "/methodology", destination: "/about", permanent: false },
    ];
  },
  reactStrictMode: true,
};

export default nextConfig;
