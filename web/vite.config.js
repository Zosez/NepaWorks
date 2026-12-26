import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// One self-contained index.html, so the demo opens offline with a double-click.
export default defineConfig({ base: './', plugins: [react(), viteSingleFile()] })
