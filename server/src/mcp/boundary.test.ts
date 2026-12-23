import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const RULES = new Set(['no-restricted-imports', 'hangover/mcp-boundary']);

/** Lint errors of the MCP boundary for code in a file directly in server/src/mcp or below it. */
async function refused(code: string, file = 'server/src/mcp/tools/probe.ts'): Promise<number> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(`${code}\n`, { filePath: path.join(root, file) });
  return result?.messages.filter((m) => RULES.has(m.ruleId ?? '')).length ?? 0;
}

test('F11.2: lint rejects API and storage code in server/src/mcp', async () => {
  for (const code of [
    "import '../../app.ts';",
    "import '../../core/health.ts';",
    "import '../../db/database.ts';",
    "import '../../modules/index.ts';",
    "import '../../jobs/backup.ts';",
    "import { DatabaseSync } from 'node:sqlite';",
    "export * from '../../core/auth.ts';",
    "export { buildApp } from '../../app.ts';",
    "await import('../../db/database.ts');",
    "import '../../external/index.ts';",
    "import '@hangover/server/src/app.ts';",
    `import '${pathToFileURL(path.join(root, 'server/src/app.ts')).href}';`,
    `import '${path.join(root, 'server/src/app.ts').replaceAll('\\', '/')}';`,
  ]) {
    assert.equal(await refused(code), 1, code);
  }
});

test('F11.2: lint resolves relative paths, so detours out of server/src/mcp are caught', async () => {
  const top = 'server/src/mcp/server.ts';
  for (const code of [
    "import '../../src/app.ts';",
    "import './../core/http.ts';",
    "import '../mcp/../db/database.ts';",
    "import '../../../server/src/modules/index.ts';",
  ]) {
    assert.equal(await refused(code, top), 1, code);
  }
  assert.equal(await refused("import '../../src/mcp/tools.ts';", top), 0, 'back into mcp');
});

test('F11.2: lint allows shared schemas, packages and code inside server/src/mcp', async () => {
  for (const code of [
    "import { healthSchema } from '@hangover/shared';",
    "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
    "import type { FastifyPluginAsync } from 'fastify';",
    "import '../server.ts';",
    "import './api.ts';",
  ]) {
    assert.equal(await refused(code), 0, code);
  }
});
