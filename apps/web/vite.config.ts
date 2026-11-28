import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-map': ['maplibre-gl'],
          'vendor-deck': ['@deck.gl/core', '@deck.gl/layers', '@deck.gl/mapbox', '@deck.gl/extensions', '@deck.gl/geo-layers', '@deck.gl/mesh-layers'],
          'vendor-motion': ['framer-motion'],
          'vendor-h3': ['h3-js'],
        },
      },
    },
  },
});
