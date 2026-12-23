// Checks the documentation under docs/: requirement IDs, a test for each of them,
// links with their anchors, references to chapters, sentences per paragraph and words per file,
// and that no published document links to an unpublished one.
// Usage: node scripts/check-docs.mjs [--base <git ref>]
// With --base, every requirement ID and link target of that revision must still exist, and the
// documents together must not have more words than there.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The numbered documents docs/NN-*.md. */
const SCOPE = readdirSync(join(root, 'docs'))
  .filter((name) => /^\d\d-.+\.md$/.test(name))
  .sort()
  .map((name) => `docs/${name}`);
const SPEC = 'docs/02-spec.md';
const TESTS = 'docs/05-test.md';
const TEST_ROOTS = ['shared', 'server', 'web', 'e2e'];
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude-sessions', 'dist', 'data', 'tmp']);
const MAX_SENTENCES = 5;
/** Paths that are not published, if the repository lists them in .unpublished; one per line. */
const INTERNAL = existsSync(join(root, '.unpublished'))
  ? readFileSync(join(root, '.unpublished'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  : [];
const isInternal = (path) =>
  INTERNAL.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};
const base = option('--base');

const read = (path) => readFileSync(join(root, path), 'utf8');
const readAt = (ref, path) => {
  try {
    return execFileSync('git', ['show', `${ref}:${path}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
};

/** Markdown files of the repository, as paths relative to the root with forward slashes. */
const markdownFiles = (dir = root) =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return name.endsWith('.md') ? [relative(root, path).replaceAll('\\', '/')] : [];
  });

/** Lines outside fenced code blocks, with their line numbers. */
const proseLines = (text) => {
  let fenced = false;
  return text.split('\n').flatMap((line, index) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      return [];
    }
    return fenced ? [] : [{ line, number: index + 1 }];
  });
};

// --- Requirement IDs and test rows

const ID = String.raw`[ABDFNR]\d+(?:\.\d+)?[a-z]?`;
const definedIds = (text) =>
  new Set([...text.matchAll(new RegExp(String.raw`^\s*- \*\*(${ID})\b`, 'gm'))].map((m) => m[1]));
const featureGroups = (text) => new Set([...text.matchAll(/^#{2,4} (F\d+)\b/gm)].map((m) => m[1]));

// --- Tests per requirement

/** Files of the repository below `dir` whose name ends with one of the suffixes. */
const filesBelow = (dir, suffixes) =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesBelow(path, suffixes);
    return suffixes.some((suffix) => name.endsWith(suffix)) ? [path] : [];
  });

/** IDs named in a test title, with ranges such as «F6.6 to F6.11» or «F4.9 bis F4.13» expanded. */
const idsInTitle = (title) => {
  const ids = [...title.matchAll(new RegExp(String.raw`(?<![\w.])(${ID})(?![\w]|\.\d)`, 'g'))].map(
    (m) => m[1],
  );
  for (const m of title.matchAll(/\b([A-Z]\d+)\.(\d+) (?:to|bis|–) \1\.(\d+)\b/g))
    for (let n = Number(m[2]); n <= Number(m[3]); n++) ids.push(`${m[1]}.${n}`);
  return ids;
};

/** IDs named in the titles of all tests (node --test and Playwright). */
const testedIds = () =>
  new Set(
    TEST_ROOTS.flatMap((dir) => filesBelow(join(root, dir), ['.test.ts', '.spec.ts'])).flatMap(
      (file) =>
        [
          ...readFileSync(file, 'utf8').matchAll(
            /\b(?:test|it|describe)(?:\.\w+)?\(\s*(['"`])((?:(?!\1)[\s\S])*)\1/g,
          ),
        ].flatMap((m) => idsInTitle(m[2])),
    ),
  );

/** IDs that docs/05-test.md lists as exceptions: proven by hand, only on a device, or open. */
const exceptions = (text) => {
  const section = /^## Evidence per requirement\n([\s\S]*?)(?=^## )/m.exec(text)?.[1] ?? '';
  return new Set(
    [...section.matchAll(new RegExp(String.raw`^- \*\*(${ID})\b`, 'gm'))].map((m) => m[1]),
  );
};

// --- Headings, anchors and links

const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
const headings = (text) =>
  proseLines(text)
    .map(({ line }) => /^#{1,6}\s+(.*?)\s*$/.exec(line)?.[1])
    .filter(Boolean)
    .map((heading) => heading.replace(/`/g, ''));

/** Links of a markdown file: target file, anchor and the chapter named after the link. */
const links = (path, text) =>
  proseLines(text).flatMap(({ line, number }) =>
    [...line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)(?:, ([^),;[\]()]+)\))?/g)].flatMap((m) => {
      const [href, anchor] = m[1].split('#');
      if (/^[a-z]+:/i.test(href)) return [];
      const file = href ? normalize(join(dirname(path), href)).replaceAll('\\', '/') : path;
      return [{ from: path, number, file, anchor, chapter: m[2]?.trim(), raw: m[1] }];
    }),
  );

// --- Sentences per paragraph

const ABBREVIATIONS = /\b(?:e\.g|i\.e|etc|vs|approx|cf|incl|No|resp)\.$/;
const sentences = (text) => {
  const plain = text
    .replace(/`[^`]*`/g, 'x')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\d\.\d/g, '0');
  let count = 0;
  for (const m of plain.matchAll(/[.!?](?=\s|$)/g)) {
    if (!ABBREVIATIONS.test(plain.slice(0, m.index + 1))) count += 1;
  }
  return count;
};

/** Paragraphs, list items and table cells with more sentences than allowed. */
const longParagraphs = (path, text) => {
  const found = [];
  let block = [];
  const flush = () => {
    if (block.length && sentences(block.map((b) => b.line).join(' ')) > MAX_SENTENCES)
      found.push({
        path,
        number: block[0].number,
        count: sentences(block.map((b) => b.line).join(' ')),
      });
    block = [];
  };
  for (const entry of proseLines(text)) {
    const { line, number } = entry;
    if (!line.trim() || /^#/.test(line)) flush();
    else if (/^\s*\|/.test(line)) {
      flush();
      for (const cell of line.split('|')) {
        const count = sentences(cell);
        if (count > MAX_SENTENCES) found.push({ path, number, count, cell: true });
      }
    } else if (/^\s*(?:[-*]|\d+\.)\s/.test(line)) {
      flush();
      block = [entry];
    } else block.push(entry);
  }
  flush();
  return found;
};

const words = (text) => text.split(/\s+/).filter(Boolean).length;

// --- Checks

const errors = [];
const warnings = [];
const files = markdownFiles();
const texts = new Map(files.map((path) => [path, read(path)]));

const spec = texts.get(SPEC) ?? '';
const known = new Set([
  ...definedIds(spec),
  ...featureGroups(spec),
  ...SCOPE.filter((path) => path !== SPEC).flatMap((path) => [
    ...definedIds(texts.get(path) ?? ''),
  ]),
]);

for (const link of files.flatMap((path) => links(path, texts.get(path)))) {
  const where = `${link.from}:${link.number}`;
  if (!isInternal(link.from) && isInternal(link.file))
    errors.push(`${where} public document links to an internal file: ${link.raw}`);
  if (!existsSync(join(root, link.file))) {
    errors.push(`${where} link to a missing file: ${link.raw}`);
    continue;
  }
  if (!link.file.endsWith('.md')) continue;
  const targetHeadings = headings(texts.get(link.file) ?? read(link.file));
  if (link.anchor && !targetHeadings.some((heading) => slug(heading) === link.anchor))
    errors.push(`${where} anchor not found: ${link.raw}`);
  // Reports stay as written and may name chapters that were renamed since.
  if (
    link.chapter &&
    !link.from.startsWith('docs/reports/') &&
    !targetHeadings.includes(link.chapter)
  )
    warnings.push(`${where} chapter «${link.chapter}» not found in ${link.file}`);
}

const tested = testedIds();
const allowed = exceptions(texts.get(TESTS) ?? '');
const untested = [...definedIds(spec)].filter(
  (id) => !id.startsWith('A') && !tested.has(id) && !allowed.has(id),
);
if (untested.length)
  errors.push(`requirements without a test named after them: ${untested.join(', ')}`);
for (const id of allowed)
  if (tested.has(id)) warnings.push(`${TESTS} lists ${id} as an exception, but a test names it`);

for (const path of SCOPE) {
  const text = texts.get(path) ?? '';
  for (const long of longParagraphs(path, text))
    errors.push(
      `${long.path}:${long.number} ${long.cell ? 'table cell' : 'paragraph'} with ${long.count} sentences`,
    );
  const refs = new Set(
    proseLines(text).flatMap(({ line }) =>
      [...line.replace(/`[^`]*`/g, '').matchAll(new RegExp(String.raw`\b(${ID})\b`, 'g'))].map(
        (m) => m[1],
      ),
    ),
  );
  for (const ref of refs)
    if (!known.has(ref)) warnings.push(`${path} names ${ref}, which no document defines`);
}

if (base) {
  const lost = (label, before, after) => {
    const missing = [...before].filter((id) => !after.has(id));
    if (missing.length) errors.push(`${label} missing since ${base}: ${missing.join(', ')}`);
  };
  lost('requirement IDs', definedIds(readAt(base, SPEC)), definedIds(spec));
  lost('feature groups', featureGroups(readAt(base, SPEC)), featureGroups(spec));
  const targetsNow = new Set(
    SCOPE.flatMap((path) => links(path, texts.get(path) ?? '')).map((l) => l.file),
  );
  const targetsBefore = new Set(
    SCOPE.flatMap((path) => links(path, readAt(base, path))).map((l) => l.file),
  );
  const gone = [...targetsBefore].filter((file) => !targetsNow.has(file));
  if (gone.length) warnings.push(`link targets no longer named in docs/00–10: ${gone.join(', ')}`);
}

// --- Report

const table = SCOPE.map((path) => {
  const now = words(texts.get(path) ?? '');
  const before = base ? words(readAt(base, path)) : undefined;
  return { path, before, now };
});
const total = (key) => table.reduce((sum, row) => sum + (row[key] ?? 0), 0);
const fmt = (n) => (n === undefined ? '' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "'"));
console.log(`Words${base ? ` (before: ${base})` : ''}`);
for (const row of [...table, { path: 'total', before: base && total('before'), now: total('now') }])
  console.log(
    `  ${row.path.padEnd(18)} ${fmt(row.before).padStart(7)} ${fmt(row.now).padStart(7)}`,
  );
if (base && total('now') > total('before'))
  errors.push(`documents grew by ${fmt(total('now') - total('before'))} words since ${base}`);

for (const warning of warnings) console.log(`warning: ${warning}`);
for (const error of errors) console.log(`error: ${error}`);
console.log(`${errors.length} errors, ${warnings.length} warnings`);
process.exitCode = errors.length ? 1 : 0;
