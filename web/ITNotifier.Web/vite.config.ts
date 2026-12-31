/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// One portable Pages artefact for both the project URL and the custom host.
// Keep the isolated preview on its established path and port.
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' ? './' : isPreview ? '/IT-Notifier/' : '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Workbox already collects all icon formats through globPatterns.
      includeManifestIcons: false,
      manifest: {
        name: 'IT-Notifier',
        short_name: 'IT-Notifier',
        description: 'Monitor service health and alerts.',
        lang: 'en-GB',
        start_url: './',
        scope: './',
        display: 'standalone',
        // Desktop detection uses the absolute, existing start URL as the app ID.
        related_applications: [
          { platform: 'webapp', url: './manifest.webmanifest', id: 'https://it-notifier.degsterin.com/' },
          { platform: 'webapp', url: './manifest.webmanifest', id: 'https://degsterin.github.io/IT-Notifier/' },
        ],
        background_color: '#10283b',
        theme_color: '#10283b',
        icons: [
          {
            src: './pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: './favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        importScripts: ['push-events.js'],
        navigateFallback: 'index.html',
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^icon-version$/],
        globIgnores: ['**/it-notifier-1024.png'],
        globPatterns: ['**/*.{js,css,html,svg,ico,png,woff2}'],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: './src/vitest.setup.ts',
    globals: true,
    include: ['src/__tests__/**/*.test.ts', 'scripts/**/*.test.mjs'],
  },
}));
