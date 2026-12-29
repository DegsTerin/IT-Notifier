/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/IT-Notifier/' : '/',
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
        start_url: '/IT-Notifier/',
        scope: '/IT-Notifier/',
        display: 'standalone',
        background_color: '#10283b',
        theme_color: '#10283b',
        icons: [
          {
            src: '/IT-Notifier/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/IT-Notifier/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/IT-Notifier/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/IT-Notifier/favicon.svg',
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
    include: ['src/__tests__/**/*.test.ts'],
  },
}));
