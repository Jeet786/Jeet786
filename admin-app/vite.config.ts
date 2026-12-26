import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built into admin-app/dist and served at /admin/ behind Cloudflare Access.
export default defineConfig({
  root: __dirname,
  base: '/admin/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: { polyfill: false }, // keeps the page free of inline scripts (strict CSP)
  },
});
