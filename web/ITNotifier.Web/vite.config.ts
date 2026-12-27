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
      includeAssets: [
        'favicon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
      ],
      manifest: {
        name: 'IT-Notifier',
        short_name: 'IT-Notifier',
        description: 'Acompanhamento de alertas e fontes de monitoramento.',
        lang: 'pt-BR',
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
