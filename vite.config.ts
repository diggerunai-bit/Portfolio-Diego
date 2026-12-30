import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Solo estos servidores pueden recibir datos de la app. Protege la clave de IA,
// que vive en el dispositivo: aunque se colara código ajeno, no podría enviarla a otro sitio.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' blob: data: https://tile.openstreetmap.org https://upload.wikimedia.org https://thumb.wikimedia.org https://imgcy.trivago.com https://hotels.staticroot.com https://media.guruwalk.com https://cdn.getyourguide.com https://i.ytimg.com",
  "media-src 'self' blob:",
  [
    "connect-src 'self' blob:",
    'https://api.anthropic.com',
    'https://geocoding-api.open-meteo.com',
    'https://api.open-meteo.com',
    'https://archive-api.open-meteo.com',
    'https://nominatim.openstreetmap.org',
    'https://es.wikipedia.org',
    'https://es.wikivoyage.org',
    'https://upload.wikimedia.org',
    'https://thumb.wikimedia.org',
    'https://tile.openstreetmap.org',
    'https://open.er-api.com',
    'https://api.frankfurter.dev',
    'https://mcp.kiwi.com',
    'https://mcp.lastminute.com',
    'https://mcp.trivago.com',
    'https://back.guruwalk.com',
    'https://www.googleapis.com',
    'https://api.transitous.org',
    'https://routing.openstreetmap.de',
    'https://overpass.private.coffee',
  ].join(' '),
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const csp = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
  ],
});

export default defineConfig({
  // Rutas relativas: funciona igual en la raíz de un dominio o en una subcarpeta.
  base: './',
  define: { __BUILT__: JSON.stringify(new Date().toISOString()) },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  plugins: [
    react(),
    csp(),
    VitePWA({
      // La versión nueva se activa al descargarse. Cuándo recargar lo decide src/ui/update.ts.
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['apple-touch-icon.png', 'favicon.svg'],
      manifest: {
        name: 'Bitácora de viajes',
        short_name: 'Bitácora',
        description: 'Planifica viajes, controla gastos y guarda fotos y vídeos.',
        lang: 'es',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#fcfbff',
        theme_color: '#fcfbff',
        categories: ['travel', 'productivity'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/tile\.openstreetmap\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mapa',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/(upload|thumb)\.wikimedia\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'imagenes',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern:
              /^https:\/\/(api|archive-api|geocoding-api)\.open-meteo\.com\/|^https:\/\/(es\.wikipedia|es\.wikivoyage)\.org\/|^https:\/\/open\.er-api\.com\/|^https:\/\/api\.frankfurter\.dev\//,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'datos',
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 14 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
});
