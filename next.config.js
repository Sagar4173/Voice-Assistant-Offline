/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Enhanced headers for better WASM and Worker support
  headers: async () => {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Cross-Origin-Embedder-Policy",
            value: "require-corp",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
        ],
      },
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

  // Enable service worker
  async rewrites() {
    return [
      {
        source: "/sw.js",
        destination: "/sw.js",
      },
    ];
  },
};

module.exports = nextConfig;
