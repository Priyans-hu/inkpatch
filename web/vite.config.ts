import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

const api = { target: 'http://127.0.0.1:8765', changeOrigin: true } // the server only accepts its own Host

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    proxy: Object.fromEntries(['/page', '/download', '/upload', '/action', '/save', '/tool'].map(p => [p, api])),
  },
})
