import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'client'),
  plugins: [react(), {
    name: 'rairock-screen-shortcuts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '/').split('?')[0];
        if (!['/', '/pos', '/barista', '/kitchen', '/inventory', '/admin', '/login', '/login.html'].includes(pathname)) return next();
        res.writeHead(302, { Location: `/rairock${req.url || '/'}` });
        res.end();
      });
    },
  }],
  publicDir: path.resolve(import.meta.dirname, 'client/public'),
  server: {
    host: '0.0.0.0',
    port: 5174,
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
      '/rairock/api': { target: 'http://localhost:3001', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:3001', ws: true },
      '/brand': { target: 'http://localhost:3001', changeOrigin: true },
      '/rairock/brand': { target: 'http://localhost:3001', changeOrigin: true },
      '/rairock/sw.js': { target: 'http://localhost:3001', changeOrigin: true },
      '^/rairock/.*\\.webmanifest$': { target: 'http://localhost:3001', changeOrigin: true },
      '/fonts': { target: 'http://localhost:3001', changeOrigin: true },
      '/uploads': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true },
});
