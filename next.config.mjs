/** @type {import('next').NextConfig} */
const nextConfig = {
  // The self-contained desktop app ships a standalone server (scripts/desktop-pack.mjs
  // sets this); dev and `next start` keep the normal output.
  // WARNING: because her file tools open runtime paths, Next traces the WHOLE project
  // into .next/standalone — .env, .git and .hermione (API keys) included. Never ship
  // that folder as is: the packer copies only a whitelist (server.js, node_modules,
  // .next/server, .next/static, public).
  ...(process.env.HERMIONE_STANDALONE === '1' ? { output: 'standalone' } : {}),
  images: {
    unoptimized: true,
  },
  // Drives the operator's installed Chrome at runtime — never bundle it.
  serverExternalPackages: ['playwright-core'],
  // Runtime data and big local tools are never build inputs. Without this the
  // build's file tracing walks into them — and fails on files another process
  // holds open (the live browser profile in .hermione/), besides being slow.
  outputFileTracingExcludes: {
    '*': ['.hermione/**', 'tools/**', 'voice-samples/**', 'dist-desktop/**', 'bench/**', '.next/**'],
  },
}

export default nextConfig
