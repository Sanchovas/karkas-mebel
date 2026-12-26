import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { defaultPort } from './server/config.js';

function absoluteOpenGraphImage(origin) {
  return {
    name: 'absolute-open-graph-image',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        if (page?.type !== 'asset') return;
        page.source = String(page.source).replace(
          /(<meta (?:property="og:image(?::url|:secure_url)?"|name="twitter:image") content=")(\/[^"]+)(")/g,
          (_, opening, path, closing) => opening + new URL(path, origin).href + closing,
        );
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    absoluteOpenGraphImage(mode === 'server'
      ? process.env.APP_ORIGIN || `http://127.0.0.1:${defaultPort}`
      : 'https://sanchovas.github.io'),
  ],
  resolve: {
    alias: {
      '#data-adapter': fileURLToPath(new URL(
        mode === 'server' ? './src/data/api.js' : './src/data/demo-catalog.js', import.meta.url,
      )),
      '#auth-adapter': fileURLToPath(new URL(
        mode === 'server' ? './src/data/auth-api.js' : './src/data/auth-demo.js', import.meta.url,
      )),
      '#admin-adapter': fileURLToPath(new URL(
        mode === 'server' ? './src/data/admin-api.js' : './src/data/admin-demo.js', import.meta.url,
      )),
    },
  },
  base: mode === 'server' ? '/' : '/karkas-mebel/',
  ...(mode === 'server' && {
    server: {
      proxy: Object.fromEntries(['/api', '/catalog-images'].map((path) => [
        path, process.env.API_PROXY_TARGET || `http://127.0.0.1:${defaultPort}`,
      ])),
    },
  }),
  build: {
    outDir: mode === 'server' ? 'dist-server' : 'dist',
  },
}));
