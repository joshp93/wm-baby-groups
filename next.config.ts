import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The site is a static snapshot: no server features, so it deploys to
  // Firebase Hosting as plain files. The KML is written to public/ at publish.
  // Static export is incompatible with cacheComponents, so both are disabled.
  output: "export",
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
