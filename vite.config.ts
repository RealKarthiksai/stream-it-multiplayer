import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'apps'),
  publicDir: path.resolve(__dirname, 'apps/controller/public'),
  plugins: [react()],
  optimizeDeps: {
    entries: [
      path.resolve(__dirname, 'apps/host/index.html'),
      path.resolve(__dirname, 'apps/controller/index.html'),
      path.resolve(__dirname, 'apps/display/index.html'),
    ],
    include: ['react', 'react-dom', 'react-dom/client', 'socket.io-client', 'phaser', 'zod'],
  },
  server: {
    host: '0.0.0.0',
    fs: {
      allow: [path.resolve(__dirname, 'apps'), path.resolve(__dirname, 'shared')],
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/client'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      input: {
        host: path.resolve(__dirname, 'apps/host/index.html'),
        controller: path.resolve(__dirname, 'apps/controller/index.html'),
        display: path.resolve(__dirname, 'apps/display/index.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/phaser')) return 'phaser-vendor';
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/socket.io-client') || id.includes('node_modules/engine.io-client')) {
            return 'socketio-vendor';
          }
        },
      },
    },
  },
});
