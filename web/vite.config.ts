import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { build, defineConfig, type Plugin } from 'vite';

/**
 * Service worker of the built app (docs/03-arch.md, Sync): after the build of the UI, bundles
 * src/sync/sw.ts with Workbox into one classic script /sw.js and hands it every file of the build
 * with the hash of its content, so a new version replaces exactly what changed.
 */
function serviceWorker(): Plugin {
  let root = '';
  let outDir = '';
  return {
    name: 'hangover-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(outDir, path.join(entry.parentPath, entry.name)))
        .map((file) => file.split(path.sep).join('/'))
        .filter((file) => file !== 'sw.js' && !file.endsWith('.map'))
        .sort();
      const entryOf = (file: string) => ({
        url: `/${file}`,
        revision: createHash('sha256')
          .update(readFileSync(path.join(outDir, file)))
          .digest('hex')
          .slice(0, 16),
      });
      // The PDF reader (chunk, worker, standard fonts) is 3 MB: it waits for the service worker to
      // run instead of delaying its start, and the worker fetches it in the background.
      const isReader = (file: string) => /^(assets\/pdf[.-]|pdfjs\/)/.test(file);
      // libheif (1.9 MB) reads HEIC photos while one is being uploaded, which needs the network
      // anyway: the browser loads it then, the service worker never holds it.
      const isHeicReader = (file: string) => /^assets\/libheif[.-]/.test(file);
      const precache = files.filter((file) => !isReader(file) && !isHeicReader(file)).map(entryOf);
      const reader = files.filter(isReader).map(entryOf);
      await build({
        configFile: false,
        root,
        logLevel: 'warn',
        define: {
          __PRECACHE__: JSON.stringify(precache),
          __READER__: JSON.stringify(reader),
          'process.env.NODE_ENV': JSON.stringify('production'),
        },
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          lib: {
            entry: path.join(root, 'src/sync/sw.ts'),
            formats: ['iife'],
            name: 'hangoverServiceWorker',
            fileName: () => 'sw.js',
          },
        },
      });
    },
  };
}

/**
 * Fonts that PDF readers use for the standard fonts a file does not embed (docs/03-arch.md, API):
 * the build ships them as files of the app under /pdfjs/standard_fonts, so the viewer finds them
 * from the same origin and the service worker holds them for use without connection.
 */
function pdfFonts(): Plugin {
  return {
    name: 'hangover-pdf-fonts',
    apply: 'build',
    generateBundle() {
      const entry = createRequire(import.meta.url).resolve('pdfjs-dist');
      const dir = path.resolve(path.dirname(entry), '../standard_fonts');
      for (const file of readdirSync(dir).filter((f) => /\.(ttf|pfb)$/.test(f))) {
        this.emitFile({
          type: 'asset',
          fileName: `pdfjs/standard_fonts/${file}`,
          source: readFileSync(path.join(dir, file)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfFonts(), serviceWorker()],
  server: {
    // API of `npm run dev`, on the default PORT of the server.
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
