import {fileURLToPath} from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite' // 引入插件(Tailwind CSS v4 中新增的官方 Vite 插件)

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(), // 激活插件
  ],
  server: {
    fs:{allow:[fileURLToPath(new URL('.',import.meta.url)),fileURLToPath(new URL('../server/src/modules/research/shared',import.meta.url))]},
    proxy: {
      '/api': {
        target: process.env.RESEARCH_API || 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
})
