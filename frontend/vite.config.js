import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/fisto_drive_manager/',
  plugins: [react()],
  server: {
    port: 5005,
    strictPort: true,
  },
})
