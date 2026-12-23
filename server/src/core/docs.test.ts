import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { signInAdmin, testApp } from '../test-app.ts';

const WEB = fileURLToPath(new URL('../../../web/src/', import.meta.url));
const METHOD = '(GET|POST|PUT|PATCH|DELETE)';

/** Path as compared: parameters as `{}`, without query and without a query appended by a variable. */
const normal = (raw: string) =>
  raw
    .replace(/\?.*$/, '')
    .replace(/\$\{[^}]*\}|\{\w+\}/g, '{}')
    .replace(/([^/.])\{\}$/, '$1');

type UiCall = { file: string; method: string | null; path: string };

/**
 * Every call of the API in the code of the UI, read from the source: `api()`, `fetch()`,
 * `XMLHttpRequest.open()`, helpers taking a path below a `base`, and addresses of pictures and
 * files (F11.1). The method is null where the UI only names the address, such as an image.
 */
function uiCalls(): UiCall[] {
  const calls: UiCall[] = [];
  const files = readdirSync(WEB, { recursive: true, encoding: 'utf8' }).filter((f) =>
    /\.tsx?$/.test(f),
  );
  for (const file of files) {
    const text = readFileSync(path.join(WEB, file), 'utf8');
    // A helper names paths below the nearest `base` defined before it.
    const bases = [...text.matchAll(/const base = `(\/api\/[^`]*)`/g)];
    const baseAt = (at: number) => bases.findLast((b) => b.index! < at)?.[1];
    const seen = new Set<string>();
    const add = (method: string | null, raw: string, at: number) => {
      seen.add(`${at}`);
      calls.push({ file: file.replaceAll('\\', '/'), method, path: normal(raw) });
    };
    // A path is a literal, `${base}` with more, or `base` itself.
    const target = "(?:[`']([^`']*)[`']|\\b(base)\\b)";
    const resolve = (raw: string | undefined, bare: string | undefined, at: number) => {
      const base = baseAt(at);
      if (bare) return base ?? null;
      const path = raw!.replace('${base}', base ?? '${base}');
      return path.startsWith('/api/') ? path : base && path.startsWith('/') ? base + path : null;
    };
    for (const m of text.matchAll(
      new RegExp(`(?:\\bapi(?:<[^()]*?>)?|\\bcall|\\.open)\\(\\s*'${METHOD}',\\s*${target}`, 'gs'),
    )) {
      const full = resolve(m[2], m[3], m.index!);
      if (full) add(m[1]!, full, m.index! + m[0].lastIndexOf((m[2] ?? m[3])!) - 1);
    }
    for (const m of text.matchAll(
      new RegExp(
        `(?:fetch|getJson(?:<[^()]*?>)?)\\(\\s*${target}(\\s*,\\s*\\{\\s*method:\\s*'${METHOD}')?`,
        'gs',
      ),
    )) {
      const full = resolve(m[1], m[2], m.index!);
      if (full) add(m[4] ?? 'GET', full, m.index! + m[0].indexOf((m[1] ?? m[2])!) - 1);
    }
    // Addresses below a `base` outside of calls, such as the links of the export.
    for (const m of text.matchAll(/`\$\{base\}([^`]*)`/g)) {
      const base = baseAt(m.index);
      // `${base}${path}` is a helper whose calls name the path; those count above.
      if (base && !seen.has(`${m.index}`) && !m[1]!.startsWith('${'))
        add(null, base + m[1]!, m.index);
    }
    for (const m of text.matchAll(/[`'](\/api\/[^`']*)[`']/g)) {
      const isBase = bases.some((b) => b[1] === m[1]);
      if (!seen.has(`${m.index}`) && !isBase) add(null, m[1]!, m.index!);
    }
  }
  return calls;
}

/** Methods of the described endpoints a path of the UI falls on; `{}` stands for any segment. */
function methodsOf(paths: Map<string, Set<string>>, uiPath: string): Set<string> | undefined {
  const parts = uiPath.split('/');
  const found = [...paths].filter(([described]) => {
    const pattern = described.split('/');
    return (
      pattern.length === parts.length &&
      pattern.every(
        (segment, i) =>
          segment === '{}' ||
          segment === parts[i] ||
          // A parameter within a segment, such as `export.{}` for PDF and Excel.
          (parts[i]!.includes('{}') &&
            new RegExp(`^${parts[i]!.replace(/[.]/g, '\\.').replace(/\{\}/g, '[^/]+')}$`).test(
              segment,
            )),
      )
    );
  });
  return found.length ? new Set(found.flatMap(([, methods]) => [...methods])) : undefined;
}

async function documented(t: TestContext): Promise<Map<string, Set<string>>> {
  const { app, db } = await testApp(t);
  const cookie = await signInAdmin(app, db);
  const docs = (await app.inject({ url: '/api/docs', headers: { cookie } })).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  return new Map(
    Object.entries(docs.paths).map(([url, methods]) => [
      normal(url),
      new Set(Object.keys(methods).map((m) => m.toUpperCase())),
    ]),
  );
}

test('F11.1: every call of the UI is an endpoint described in /api/docs', async (t) => {
  const paths = await documented(t);
  const calls = uiCalls();
  assert.ok(calls.length > 40, `found ${calls.length} calls, the reader misses some`);
  const missing = calls.filter((c) => {
    const methods = methodsOf(paths, c.path);
    return !methods || (c.method !== null && !methods.has(c.method));
  });
  assert.deepEqual(missing, [], 'calls of the UI without a described endpoint');
});
