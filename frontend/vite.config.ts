import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { randomUUID } from 'node:crypto'
import type { ViteDevServer } from 'vite'
import { offlineViewerPlugin } from './offlineViewerPlugin'
import { publicDocsPlugin } from './publicDocsPlugin'
import { gitPointsWorkflowPlugin } from './gitPointsWorkflow'
import { localeIds, locales, LOCALE_STORAGE_KEY } from './src/i18n/locales'

const buildId = randomUUID()

function addPublicTextEncoding(server: Pick<ViteDevServer, 'middlewares'>) {
  server.middlewares.use((req, res, next) => {
    if (req.url?.split('?')[0] === '/llms.txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
    }
    next()
  })
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        // Shared by the workbench, its lazy views and the reading controls.
        manualChunks(id) {
          const path = id.replaceAll('\\', '/');
          if (path.endsWith('/src/utils/modelBridge.ts')) return 'message-model';
          // Layout is shared by the workbench's reading order and deferred graph views.
          if (['frameLayoutCore', 'graphColumnRules', 'discussionLayout'].some(name => path.endsWith(`/src/utils/${name}.ts`))) return 'graph-layout';
          if (path.endsWith('/src/pages/workbench/model/readingProgress.ts')) return 'reading-progress';
          if (path.endsWith('/src/pages/workbench/useSendPreview.ts')) return 'send-preview';
          // Keep the draft submission handlers independent of workbench rendering.
          if (path.includes('/src/pages/workbench/actions/send')) return 'workbench-send';
          // Keep synchronization and scoped source loading independent of the route UI.
          if (path.endsWith('/src/pages/workbench/useWorkbenchData.ts')
            || ['zhihuStructuralViewer', 'onlineStructuralSource', 'scopedProjectionCache'].some(name => path.endsWith(`/src/utils/${name}.ts`))) return 'workbench-data';
        },
      },
    },
  },
  plugins: [react(), publicDocsPlugin(), gitPointsWorkflowPlugin(), offlineViewerPlugin(buildId), {
    name: 'startup-locales',
    transformIndexHtml(html) {
      // Only the splash screen is inline. Full language packs stay lazy.
      const startup = localeIds.map(id => {
        const { title, direction, loading, starting } = locales[id]
        return { id, title, direction, loading, starting }
      })
      return html
        .replace('/*startup-locales*/[]', () => JSON.stringify(startup).replaceAll('<', '\\u003c'))
        .replace('/*locale-key*/null', JSON.stringify(LOCALE_STORAGE_KEY))
        .replace('"inLanguage":["zh-CN","en"]', '"inLanguage":' + JSON.stringify(localeIds))
    },
  }, {
    name: 'public-text-encoding',
    configureServer: addPublicTextEncoding,
    configurePreviewServer: addPublicTextEncoding,
  }, {
    name: 'app-build-version',
    apply: 'build',
    // Keep the deployment nonce out of the JS module graph so an unchanged
    // release preserves the content-addressed lazy chunks and their imports.
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'gonglun-build', content: buildId }, injectTo: 'head' }]
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ id: buildId }) })
    },
  }],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/test/**', 'src/main.tsx', 'src/vite-env.d.ts'],
    },
  },
})
