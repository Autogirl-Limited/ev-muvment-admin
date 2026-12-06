import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // Bolt export uploads were removed: Bolt cash now comes from the Bolt API. Old links land on Bolt vs DVA.
      { source: "/bolt-reconciliations/:path*", destination: "/bolt-variance", permanent: false },
      { source: "/configurations/bolt-reconciliations/:path*", destination: "/bolt-variance", permanent: false },
    ];
  },
};

export default nextConfig;
