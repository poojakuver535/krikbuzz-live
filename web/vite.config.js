import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0 }, // no data: URLs, so the security policy can stay strict
  server: {
    fs: { allow: ['..'] }, // the browser shares ../shared/cricket.js with the server
    proxy: { '/api': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } },
  },
});
