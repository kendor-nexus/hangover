// Lint rules for the whole repository (docs/04-impl.md, Code conventions).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const sqliteOnlyInDb = {
  name: 'node:sqlite',
  message: 'Only server/src/db/database.ts opens the database (docs/03-arch.md, R2).',
};

/**
 * Only the folder of the database prepares statements; the rest of the server writes its own SQL
 * and runs it through the functions of server/src/db/database.ts (docs/04-impl.md, Code
 * conventions). Regular expressions have an `exec` too, so `exec` counts only on a receiver named db or
 * with a string or template literal as first argument; regular expressions here match variables.
 * Computed access such as `db['prepare']` counts as well.
 */
const sqlMessage =
  'Run SQL through the functions of server/src/db/database.ts (docs/04-impl.md, Code conventions).';
const sqlOnlyInDb = [
  "CallExpression[callee.property.name='prepare']",
  "CallExpression[callee.property.name='iterate']",
  'CallExpression[callee.computed=true][callee.property.value=/^(prepare|iterate|exec)$/]',
  "CallExpression[callee.property.name='exec'][callee.object.name='db']",
  "CallExpression[callee.property.name='exec'][callee.object.property.name='db']",
  "CallExpression[callee.property.name='exec'][callee.object.expression.name='db']",
  "CallExpression[callee.property.name='exec'][arguments.0.type='Literal']",
  "CallExpression[callee.property.name='exec'][arguments.0.type='TemplateLiteral']",
].map((selector) => ({ selector, message: sqlMessage }));

const mcpRoot = path.join(import.meta.dirname, 'server', 'src', 'mcp');

/**
 * The MCP server calls the API and never imports API or storage code (F11.2). Every relative or
 * absolute path is resolved, so `../../src/app.ts` is caught as well as `../../app.ts`; outside
 * server/src/mcp only packages may be imported, and not the server package itself.
 */
const mcpBoundary = {
  meta: {
    type: 'problem',
    messages: {
      outside: 'The MCP server calls the API; it must not import API or storage code (F11.2).',
    },
  },
  create(context) {
    const check = (node) => {
      const source = node.source?.value;
      if (typeof source !== 'string') return;
      if (/^@hangover\/server(\/|$)/.test(source)) {
        context.report({ node: node.source, messageId: 'outside' });
        return;
      }
      const local = source.startsWith('.') || path.isAbsolute(source);
      if (!local && !source.startsWith('file:')) return;
      const target = local
        ? path.resolve(path.dirname(context.filename), source)
        : fileURLToPath(source);
      const relative = path.relative(mcpRoot, target);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        context.report({ node: node.source, messageId: 'outside' });
      }
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};

const moduleRoots = ['server', 'web'].map((pkg) =>
  path.join(import.meta.dirname, pkg, 'src', 'modules'),
);

/**
 * A module folder never imports from another module folder, so a further module can be added
 * without rebuilding the existing ones (N1). Relative and absolute paths are resolved; the shared
 * registries (modules/index.ts) lie outside the folders and may import every module.
 */
const moduleBoundary = {
  meta: {
    type: 'problem',
    messages: {
      other:
        'A module must not import from another module; share code through shared/ or core/ (N1).',
    },
  },
  create(context) {
    const folderOf = (file) => {
      for (const root of moduleRoots) {
        const relative = path.relative(root, file);
        if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
        const [folder, ...rest] = relative.split(path.sep);
        if (rest.length > 0) return `${root}${path.sep}${folder}`;
      }
      return null;
    };
    const own = folderOf(context.filename);
    const check = (node) => {
      const source = node.source?.value;
      if (own === null || typeof source !== 'string') return;
      const local = source.startsWith('.') || path.isAbsolute(source);
      if (!local && !source.startsWith('file:')) return;
      const target = local
        ? path.resolve(path.dirname(context.filename), source)
        : fileURLToPath(source);
      const other = folderOf(target);
      if (other !== null && other !== own)
        context.report({ node: node.source, messageId: 'other' });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};

export default defineConfig(
  {
    ignores: [
      '**/dist/',
      'data/',
      'tmp/',
      'docs/',
      '.claude/',
      '.claude-sessions/',
      'e2e/test-results/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly' } },
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['server/src/db/database.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: [sqliteOnlyInDb] }] },
  },
  {
    // Tests read and change the database directly to check what a store wrote.
    files: ['server/**/*.ts'],
    ignores: ['server/src/db/**', '**/*.test.ts'],
    rules: { 'no-restricted-syntax': ['error', ...sqlOnlyInDb] },
  },
  {
    // The MCP server calls the API and never imports API or storage code (F11.2); its tests may
    // build the app to call it.
    files: ['server/src/mcp/**/*.ts'],
    ignores: ['server/src/mcp/**/*.test.ts'],
    plugins: { hangover: { rules: { 'mcp-boundary': mcpBoundary } } },
    rules: { 'hangover/mcp-boundary': 'error' },
  },
  {
    // No imports between module folders (N1); the registries modules/index.ts may import all.
    files: ['server/src/modules/**/*.{ts,tsx}', 'web/src/modules/**/*.{ts,tsx}'],
    plugins: { hangover: { rules: { 'module-boundary': moduleBoundary } } },
    rules: { 'hangover/module-boundary': 'error' },
  },
);
