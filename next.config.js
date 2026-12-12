/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Next 16.5 runs page-data collection in child processes by default and
  // offers worker threads as a supported alternative (config-schema.js), which
  // Next documents as using less memory and CPU. It is also the only mode that
  // can build in environments where spawning processes is refused (spawn
  // EPERM). It changes build mechanics only, not runtime behaviour; remove it
  // if you prefer the default child-process build.
  experimental: { workerThreads: true },

  // Enhanced headers for WASM and Worker support
  headers: async () => {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; connect-src 'self' https://generativelanguage.googleapis.com https://fonts.gstatic.com https://fonts.googleapis.com https://cdn.jsdelivr.net; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none'; worker-src 'self' blob:; media-src 'self' blob:",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "microphone=(self), camera=()",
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

  // Turbopack config (Next.js 16 requires explicit config when webpack is present)
  turbopack: {},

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
    }

    return config;
  },
};

module.exports = nextConfig;
