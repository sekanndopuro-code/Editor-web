import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Stamps dist/sw.js with a content-hashed cache version and precache manifest covering
 * the app shell, workers, WASM, hitsound WAVs, and core lazy chunks (excluding the 3MB
 * on-demand HEIC converter so PWA install stays fast).
 */
function serviceWorkerManifestPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'service-worker-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const precache: string[] = ['./', './index.html'];
      const walk = (dir: string, relPrefix: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, rel);
            continue;
          }
          if (rel === 'sw.js' || rel === 'index.html') continue;
          if (rel.startsWith('assets/heic-to-')) continue; // large optional HEIC decoder: runtime-cached on use
          if (rel.startsWith('skins/')) continue; // TestPlay skin atlas: lazy-loaded & runtime-cached on use
          precache.push(`./${rel}`);
        }
      };
      walk(outDir, '');
      precache.sort();

      const hash = crypto.createHash('sha256');
      hash.update(precache.join('\n'));
      const indexHtmlPath = path.join(outDir, 'index.html');
      if (fs.existsSync(indexHtmlPath)) {
        hash.update(fs.readFileSync(indexHtmlPath));
      }
      const cacheName = `slide-editor-${hash.digest('hex').slice(0, 10)}`;

      const template = fs.readFileSync(swPath, 'utf8');
      const rendered = template
        .replace("'__SW_CACHE_NAME__'", JSON.stringify(cacheName))
        .replace('__SW_PRECACHE_URLS__', JSON.stringify(precache, null, 2));
      fs.writeFileSync(swPath, rendered, 'utf8');
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), serviceWorkerManifestPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
