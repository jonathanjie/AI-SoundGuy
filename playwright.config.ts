import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const executablePath =
  process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  workers: 1,
  timeout: 35000,
  expect: { timeout: 7000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4397',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node server/index.mjs',
    port: 4397,
    reuseExistingServer: false,
    env: {
      LOCAL_AUDIO_MODEL: '',
      WHISPER_URL: '',
      PORT: '4397',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: '',
      LOCAL_MODEL: '',
      SQ_SOCKET: '',
    },
  },
})
