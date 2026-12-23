import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Lint errors of the module boundary for code in a file of a module folder. */
async function refused(code: string, file: string): Promise<number> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(`${code}\n`, { filePath: path.join(root, file) });
  return result?.messages.filter((m) => m.ruleId === 'hangover/module-boundary').length ?? 0;
}

test('N1: lint rejects imports between module folders on the server and in the web app', async () => {
  for (const [file, codes] of [
    [
      'server/src/modules/dates/probe.ts',
      [
        "import '../responses/responses.ts';",
        "import { x } from '../../modules/program/program.ts';",
        "export * from '../photos/photos.ts';",
        "export { y } from '../expenses/expenses.ts';",
        "await import('../destination/destination.ts');",
        "import '../responses/../program/routes.ts';",
      ],
    ],
    [
      'web/src/modules/program/Probe.tsx',
      ["import '../expenses/Expenses.tsx';", "import { z } from '../photos/format.ts';"],
    ],
  ] as const) {
    for (const code of codes) assert.equal(await refused(code, file), 1, `${file}: ${code}`);
  }
});

test('N1: lint allows code of the own module, shared code, packages and the registries', async () => {
  const own = 'server/src/modules/dates/probe.ts';
  for (const code of [
    "import './dates.ts';",
    "import '../../core/context.ts';",
    "import '../index.ts';",
    "import { z } from '@hangover/shared';",
    "import { test } from 'node:test';",
  ]) {
    assert.equal(await refused(code, own), 0, code);
  }
  assert.equal(await refused("import './Documents.tsx';", 'web/src/modules/program/Probe.tsx'), 0);
  assert.equal(
    await refused("import '../../frame/shell.ts';", 'web/src/modules/program/Probe.tsx'),
    0,
  );
  for (const file of ['server/src/modules/index.ts', 'web/src/modules/index.ts']) {
    assert.equal(
      await refused("import './dates/dates.ts';\nimport './program/program.ts';", file),
      0,
      file,
    );
  }
  // Tests of two modules together lie beside the folders, not in one of them.
  assert.equal(
    await refused("import './dates/dates.ts';", 'server/src/modules/dates-responses.test.ts'),
    0,
  );
});
