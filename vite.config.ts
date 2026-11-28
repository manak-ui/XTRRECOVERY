import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command }) => {
  let outDir = 'dist';
  const base =
    process.env.VITE_BASE_PATH ||
    (command === 'build' ? '/XTRRECOVERY/' : '/');
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets, writes .nojekyll, and duplicates index.html to 404.html
      // so GitHub Pages resolves all assets and subpath refreshes under /XTRRECOVERY/.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        configResolved(config): void {
          outDir = config.build.outDir || 'dist';
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const buildDir = path.resolve(rootDir, outDir);
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const destAssets = path.resolve(buildDir, 'src/assets');
          if (fs.existsSync(buildDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, destAssets, {recursive: true, force: true});
          }
          const indexHtml = path.resolve(buildDir, 'index.html');
          const fallback404 = path.resolve(buildDir, '404.html');
          if (fs.existsSync(indexHtml)) {
            fs.copyFileSync(indexHtml, fallback404);
          }
          const nojekyll = path.resolve(buildDir, '.nojekyll');
          if (fs.existsSync(buildDir) && !fs.existsSync(nojekyll)) {
            fs.writeFileSync(nojekyll, '');
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
