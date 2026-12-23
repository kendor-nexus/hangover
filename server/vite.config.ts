// Bundles the server into dist/main.js with all dependencies, so the image needs no node_modules.
import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const require = createRequire(import.meta.url);

export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node24',
  },
  ssr: { noExternal: true },
  resolve: {
    alias: [
      // The fonts of the PDF export (pdfkit, fontkit) read a data file next to unicode-properties
      // at start; its variant for browsers carries the data inline, so the bundle needs no file.
      {
        find: '#binary-trie',
        replacement: path.join(
          path.dirname(require.resolve('unicode-properties')),
          'binaryTrie.browser.js',
        ),
      },
    ],
  },
  plugins: [
    {
      name: 'copy-migrations',
      writeBundle() {
        cpSync(here('src/db/migrations'), here('dist/migrations'), { recursive: true });
      },
    },
  ],
});
