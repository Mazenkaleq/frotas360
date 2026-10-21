import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/cloudflare-d1': {
        target: 'https://api.cloudflare.com/client/v4',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/cloudflare-d1/, '')
      }
    }
  }
})
