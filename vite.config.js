import { defineConfig } from 'vite';
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        configure(proxy) {
          proxy.on('proxyReq', (outgoing, request) => {
            if (request.headers.origin === 'http://localhost:5173') outgoing.setHeader('origin', 'http://localhost:4000');
          });
        }
      },
      '/media': 'http://localhost:4000'
    }
  }
});
