import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import './globals.css'
import './chat-ui.css'

export const metadata: Metadata = {
  title: 'Hermione — AI agent',
  description: 'A calm, legible command center for a local AI agent.',
  generator: 'v0.app',
  // Hermione's own icon (scripts/make-icon.mjs from electron/icon-art.svg).
  icons: {
    icon: [{ url: '/hermione.ico', sizes: '16x16 32x32 48x48 256x256' }],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: 'white' },
    { media: '(prefers-color-scheme: dark)', color: 'black' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
