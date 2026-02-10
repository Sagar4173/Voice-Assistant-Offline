/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Enhanced headers for WASM and Worker support
  headers: async () => {
    return [
      {
        source: "/workers/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/models/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "cross-origin",
          },
        ],
      },
    ];
  },

  // Turbopack config (Next.js 16+ default bundler)
  turbopack: {
    resolveAlias: {
      "@xenova/transformers": "@xenova/transformers/dist/transformers.min.js",
    },
  },

  // Legacy webpack config kept for fallback (use --webpack flag)
  webpack: (config, { isServer }) => {
    // Enhanced Web Workers and WASM support
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
      };

      // Enable WASM support
      config.experiments = {
        ...config.experiments,
        asyncWebAssembly: true,
        topLevelAwait: true,
      };

      // Add rule for .wasm files
      config.module.rules.push({
        test: /\.wasm$/,
        type: "webassembly/async",
      });

      // Ignore node-specific modules in client-side bundles
      config.resolve.alias = {
        ...config.resolve.alias,
        "@xenova/transformers": "@xenova/transformers/dist/transformers.min.js",
      };
    }

    return config;
  },
};

module.exports = nextConfig;
