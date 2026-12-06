import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // Bolt reconciliation moved under Configurations; keep old links and bookmarks working.
      { source: "/bolt-reconciliations", destination: "/configurations/bolt-reconciliations", permanent: true },
      { source: "/bolt-reconciliations/:id", destination: "/configurations/bolt-reconciliations/:id", permanent: true },
    ];
  },
};

export default nextConfig;
