/** @type {import('next').NextConfig} */
const nextConfig = {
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
