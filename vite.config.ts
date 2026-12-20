import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', allowedHosts: ['terminal.local'] },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
  build: { assetsInlineLimit: 0, target: 'es2022' },
})
