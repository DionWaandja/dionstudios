import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const APP_VERSION = '2.0.0';
const PUBLIC_FILES = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/version.json',
];

/** Writes /precache.json so the service worker caches every built file of the editor for offline use. */
function precachePlugin(): Plugin {
  return {
    name: 'dion-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => !/^download\//.test(f))
        .map((f) => `/${f}`);
      this.emitFile({
        type: 'asset',
        fileName: 'precache.json',
        source: JSON.stringify({ version: APP_VERSION, files: Array.from(new Set([...PUBLIC_FILES, ...files])) }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), precachePlugin()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
