import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Two builds. The default is the offline demo, one file that contains the lead data.
// "--mode portal" is the login version. It contains no lead data; the server decides who sees what.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), viteSingleFile()],
  build: mode === 'portal' ? { outDir: 'dist-portal', rollupOptions: { input: 'portal.html' } } : {},
  server: { proxy: { '/api': 'http://127.0.0.1:3000', '/planner': 'http://127.0.0.1:3000' } },
}))
