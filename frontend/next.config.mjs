/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static HTML export — outputs to /out, compatible with Cloudflare Pages
  output: process.env.NODE_ENV === 'production' ? 'export' : undefined,
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Allowed development origins for LAN / mobile testing
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS
    ? process.env.ALLOWED_DEV_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
    : [
        'localhost:5173',
        '127.0.0.1:5173',
        '*.local:5173',
        '*.local',
        'localhost:3000',
        '127.0.0.1:3000',
        'localhost',
        '127.0.0.1',
      ],

  // API proxy — only active in local dev (never in static export)
  ...(process.env.NODE_ENV !== 'production' && {
    async rewrites() {
      if (process.env.NEXT_PUBLIC_API_URL) return [];
      return [
        {
          source: '/api/:path*',
          destination: 'http://localhost:5000/api/:path*',
        },
      ];
    },
  }),

  images: {
    unoptimized: true,
  },

  reactStrictMode: true,
};

let exportedConfig = nextConfig;
if (process.env.NODE_ENV === 'development') {
  try {
    const { withReticle } = await import('@reticlehq/next');
    exportedConfig = withReticle(nextConfig);
  } catch {}
}

export default exportedConfig;
