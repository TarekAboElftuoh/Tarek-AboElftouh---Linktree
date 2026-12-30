import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { prerenderSeo } from './scripts/seo-prerender';

export default defineConfig({
  plugins: [
    prerenderSeo(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      manifestFilename: 'manifest.json',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'icon-192.png',
        'icon-512.png',
        'icon-512-maskable.png',
        'og-card.png',
        '7e9f3b8c1a4d2e5f8a0b3c4d5e6f7a8b.txt',
        'robots.txt',
        'sitemap.xml',
        'feed.xml'
      ],
      manifest: {
        name: 'Tarek AboElftouh',
        short_name: 'ta13',
        description: 'Personal verified portal & social connectivity of Tarek AboElftouh (ta13).',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#030607',
        theme_color: '#030607',
        orientation: 'portrait-primary',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,txt,xml}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/Lintel(\/|$)/i],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/') || /^\/Lintel(\/|$)/i.test(url.pathname),
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ],
  build: {
    target: 'es2022',
    sourcemap: false
  }
});
