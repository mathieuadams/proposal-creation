import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// WEB_BASE_PATH is "/" when the CloudFront distribution is dedicated to the app, "/proposals/" when shared.
const base = process.env.WEB_BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [react()],
  build: { sourcemap: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173 },
});
