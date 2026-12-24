import type { NextConfig } from 'next'
import path from 'node:path'

const config: NextConfig = {
  transpilePackages: ['@field/sync'],
  serverExternalPackages: ['pg'],
  turbopack: { root: path.join(import.meta.dirname, '../..') },
  poweredByHeader: false,
  headers: async () => [{ source: '/((?!api/|photos/).*)', headers: [
    // Next.js puts small scripts into the page, so 'unsafe-inline' stays; nothing from another site may load or frame it.
    { key: 'content-security-policy', value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" },
    { key: 'referrer-policy', value: 'same-origin' },
    { key: 'x-content-type-options', value: 'nosniff' },
  ] }],
}
export default config
