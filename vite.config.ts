import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { alphaTab } from '@coderline/alphatab-vite'
import { library } from './src/library'
export default defineConfig({
  plugins: [
    react(),
    alphaTab(),
    {
      name: 'local-scores',
      configureServer: (s) => {
        s.middlewares.use('/api', library)
      },
      configurePreviewServer: (s) => {
        s.middlewares.use('/api', library)
      },
    },
  ],
  server: {
    watch: { ignored: ['**/.library/**', '**/.local/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.library/**', '**/.local/**'] },
  },
  build: { chunkSizeWarningLimit: 2200 },
})
