/** @type {import('next').NextConfig} */
const nextConfig = {
  // Enable standalone output for Railway and container deployments
  output: 'standalone',

  // Strict React mode
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },

  // Production source maps (useful for error monitoring in Phase 10)
  productionBrowserSourceMaps: false,

  // Environment variables exposed to the browser
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ?? '',
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '',
  },

  // Image optimisation – allow deployment domains used by the platform
  images: {
    domains: ['app.mti.co.ke', 'cdn.mti.co.ke', 'mti-frontend.up.railway.app', 'mti-backend.up.railway.app'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.up.railway.app',
      },
    ],
  },

  // Webpack – handle Leaflet (which accesses window/document)
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Leaflet and react-leaflet must not be bundled server-side
      config.externals = [
        ...((config.externals ?? [])),
        'leaflet',
        'react-leaflet',
      ];
    }
    return config;
  },

  // Headers – add security headers to all pages
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options',  value: 'nosniff' },
          { key: 'X-Frame-Options',          value: 'DENY' },
          { key: 'X-XSS-Protection',         value: '1; mode=block' },
          { key: 'Referrer-Policy',           value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'geolocation=(self), camera=(), microphone=()',
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
