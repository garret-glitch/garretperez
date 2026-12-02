/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
]

const nextConfig = {
  serverExternalPackages: ['@prisma/client', 'bcryptjs'],
  poweredByHeader: false,
  async headers() {
    const locked = [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Cache-Control', value: 'no-store' },
    ]
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/trash', headers: locked },
      { source: '/api/trash/:path*', headers: locked },
    ]
  },
}

export default nextConfig
