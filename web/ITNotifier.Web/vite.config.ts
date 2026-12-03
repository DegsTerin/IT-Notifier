import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => ({
  base: mode === 'tauri' ? './' : mode === 'production' ? '/IT-Notifier/' : '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'IT-Notifier',
        short_name: 'IT-Notifier',
        description: 'Acompanhamento de alertas e fontes de monitoramento.',
        lang: 'pt-BR',
        start_url: mode === 'tauri' ? './' : '/IT-Notifier/',
        scope: mode === 'tauri' ? './' : '/IT-Notifier/',
        display: 'standalone',
        background_color: '#111827',
        theme_color: '#111827',
        icons: [{src:mode === 'tauri' ? './favicon.svg' : '/IT-Notifier/favicon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}]
      },
      workbox: {
        navigateFallback: 'index.html',
        globPatterns: ['**/*.{js,css,html,svg,ico,png,woff2}'],
        importScripts: ['push-handler.js'],
      }
    })
  ]
}));