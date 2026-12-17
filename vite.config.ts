import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
export default defineConfig(({ mode }) => ({
  base: './',
  esbuild: { jsx: 'automatic' },
  plugins: mode === 'anna' ? [] : [viteSingleFile()],
  build: {
    outDir: mode === 'anna' ? 'bundle' : 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 2200,
    assetsInlineLimit: mode === 'anna' ? 0 : 2000000,
  },
}))
