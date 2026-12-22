import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'server' ? '/' : '/karkas-mebel/',
  build: {
    outDir: mode === 'server' ? 'dist-server' : 'dist',
  },
}));
