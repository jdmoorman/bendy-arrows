import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The palette page, built from the app's own renderer and styles:
//   node research/palette-data.mjs && npx vite build --config research/palette-page/vite.config.ts
// Output: research/out/palette-page/ (index.html plus its assets).
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  build: { outDir: fileURLToPath(new URL('../out/palette-page/', import.meta.url)), emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { output: { entryFileNames: 'palette.js', assetFileNames: 'palette.[ext]' } } },
});
