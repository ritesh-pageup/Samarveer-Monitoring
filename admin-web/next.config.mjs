import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const prod = process.env.NODE_ENV === 'production';
// CSP_EXTRA_SOURCES (build time, space-separated): extra origins screenshots may load from, e.g. a self-hosted
// S3-compatible store (MinIO) of the dev stack. Production on AWS S3 doesn't need it.
const extra = (process.env.CSP_EXTRA_SOURCES || '').split(/\s+/).filter((s) => /^https:\/\/[^\s;'"]+$/.test(s)).join(' ');

// Content Security Policy. Next.js's hydration scripts are inline, hence 'unsafe-inline' for scripts (no
// nonces: pages are dynamic anyway). Screenshots load from presigned S3 URLs, live view signals over wss (KVS or self-hosted).
// Set only in production: next dev needs eval and its own websocket.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.amazonaws.com" + (extra ? ` ${extra}` : ''),
  // wss: any secure WebSocket: the live-view signaling server is either KVS or the self-hosted one
  // (LIVE_SIGNALING_URL, known only at run time, while these headers are fixed at build time).
  "connect-src 'self' https://*.amazonaws.com wss:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(prod ? [
    { key: 'Content-Security-Policy', value: csp },
    // Browsers ignore HSTS on plain http, so this is harmless until the panel is behind HTTPS.
    { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  ] : []),
];

/** @type {import('next').NextConfig} */
export default {
  // Self-contained server for containers / any Node host: .next/standalone/admin-web/server.js
  output: 'standalone',
  // NEXT_DIST_DIR: build somewhere else (e.g. a check build while `next dev` uses .next).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // @monitoring/core lives in ../server-core (file: dependency).
  transpilePackages: ['@monitoring/core'],
  serverExternalPackages: ['pg', '@aws-sdk/client-sqs', 'exceljs', 'pdfmake'],
  outputFileTracingRoot: path.join(here, '..'),
  // pdfmake is loaded with a webpackIgnore'd import (see server-core/src/export.js), so make sure the
  // standalone output carries it, and pdfkit's standard fonts, which it loads by computed path.
  outputFileTracingIncludes: { '/api/reports/export': ['./node_modules/pdfmake/**/*', './node_modules/pdfkit/**/*'] },
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Agent API and health check: never cached by proxies.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};
