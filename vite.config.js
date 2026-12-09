import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev proxy target — override with API_PROXY_TARGET when the local API can't
// run on 5000 (e.g. another dev project already owns the port).
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:5000'

// Static SEO files in public/ reference the site through a __SITE_URL__ token
// (src/config/site.ts is the runtime counterpart). Fill it from VITE_SITE_URL:
// in the built files, and in dev for the same files served from public/.
const SITE_URL_FILES = ['sitemap.xml', 'robots.txt', 'llms.txt', '.well-known/security.txt']
const siteUrlFiles = () => {
  let siteUrl = ''
  let outDir = 'dist'
  const fill = (text) => text.replaceAll('__SITE_URL__', siteUrl)
  return {
    name: 'site-url-files',
    configResolved(config) {
      const env = loadEnv(config.mode, config.root, 'VITE_')
      outDir = path.resolve(config.root, config.build.outDir)
      siteUrl = (env.VITE_SITE_URL || '').trim().replace(/\/+$/, '')
      if (!siteUrl) {
        siteUrl = 'http://localhost:5173'
        if (config.command === 'build') {
          config.logger.warn('\n⚠ VITE_SITE_URL is not set — sitemap.xml/robots.txt/llms.txt/security.txt will point at http://localhost:5173. Set it to the public site address for a real deploy.\n')
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rel = (req.url || '').split('?')[0].replace(/^\/+/, '')
        if (!SITE_URL_FILES.includes(rel)) return next()
        const file = path.join(server.config.publicDir, rel)
        if (!fs.existsSync(file)) return next()
        res.setHeader('Content-Type', rel.endsWith('.xml') ? 'application/xml' : 'text/plain; charset=utf-8')
        res.end(fill(fs.readFileSync(file, 'utf8')))
      })
    },
    closeBundle() {
      for (const rel of SITE_URL_FILES) {
        const file = path.join(outDir, rel)
        if (fs.existsSync(file)) fs.writeFileSync(file, fill(fs.readFileSync(file, 'utf8')))
      }
    },
  }
}

export default defineConfig({
  // Tailwind v4 runs as a Vite plugin, which is what replaces the old
  // postcss.config.js + tailwind.config.js pair (the theme now lives in
  // src/index.css as `@theme`, and content is auto-detected).
  plugins: [react(), tailwindcss(), siteUrlFiles()],
  build: {
    target: 'es2020',
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Split ONLY the React core into its own leaf chunk. Every package
          // here is a member of the react/react-redux/react-router closure whose
          // entire dependency graph is contained within this chunk, so it has no
          // imports back into the main bundle and CANNOT form the chunk cycle
          // that crashed React 19.2 previously ("can't access property
          // 'Activity'") when react/react-dom/redux were hand-split apart.
          // Everything else (recharts, slick, axios, ...) keeps the previous
          // proven automatic single-chunk layout — no behavior change, just the
          // ~500KB react core served as a cacheable static chunk.
          if (!id.includes('node_modules')) return;
          if (/node_modules\/(?:react|react-dom|react-redux|react-router|react-router-dom|react-is|redux|redux-thunk|immer|reselect|scheduler|use-sync-external-store|cookie|set-cookie-parser|@reduxjs\/[^/]+)\//.test(id)) {
            return 'react-core';
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/images': {
        target: apiTarget,
        changeOrigin: true,
      }
    },
  },
})
