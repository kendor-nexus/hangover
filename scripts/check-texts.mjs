// Checks that the UI shows no text from outside the language files (docs/03-arch.md, Languages).
// Usage: node scripts/check-texts.mjs [--list]
// Language files end in .en.ts or .de.ts. Reported elsewhere in web, shared and server, without
// tests: text between JSX tags; every literal with a letter in a text attribute, and one that
// looks like words in any other attribute but the technical ones; every string with a letter that
// a JSX child or a text attribute shows, also through a condition; strings that look like a
// sentence (a capital letter, then a word) in the web and in the files of SHOWN; everywhere
// strings with umlauts or guillemets. Messages of thrown errors and of the console are
// English for developers and stay; such a message must never be shown to a person.
// Exits with 1 on a finding.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['web/src', 'shared/src', 'server/src'];
const ATTRIBUTES = new Set([
  'title',
  'aria-label',
  'label',
  'placeholder',
  'alt',
  'text',
  'hint',
  'lead',
  'failure',
  'action',
  'submitLabel',
  'step',
]);
// Attributes whose values are never shown: classes, types, names of icons and fields, addresses.
const TECHNICAL = new Set([
  'className',
  'type',
  'kind',
  'icon',
  'id',
  'href',
  'role',
  'key',
  'autoComplete',
  'inputMode',
  'accept',
  'rel',
  'target',
  'htmlFor',
  'lang',
  'pattern',
  'src',
  'd',
  'transform',
  'viewBox',
  'fill',
  'stroke',
  'points',
  'xmlns',
  'preserveAspectRatio',
  'style',
  'value',
  'aria-current',
]);
// Files outside web whose strings a person reads: sentences there count as UI text too.
const SHOWN = new Set([
  'server/src/modules/expenses/export.ts',
  'shared/src/shortlist.ts',
  'shared/src/weekend.ts',
]);
const WORDS = /\s|^[A-ZÄÖÜ]|[äöüÄÖÜ«»]/;
const LETTER = /\p{L}/u;
const GERMAN = /[äöüÄÖÜ«»]/;
const SENTENCE = /^[A-ZÄÖÜ][a-zäöü]+(?:[\s,.:;!?…]|$)/;
// Words that are no UI text: the name of the app and words of protocols and formats.
const ALLOWED = new Set([
  'hangover',
  'Bearer',
  'Content-Type',
  'Enter',
  'Escape',
  'API',
  '/api',
  '/mcp',
  'XXXX-XXXX',
  'CHF',
  'Roboto',
]);
// The stored name of a session without a known device, only where it is defined.
const STORED = { 'shared/src/device.ts': 'Unbekanntes Gerät' };

const skip = (path) =>
  /\.(en|de)\.ts$/.test(path) ||
  /\.test\.tsx?$/.test(path) ||
  /\.d\.ts$/.test(path) ||
  path.includes('/migrations/') ||
  path.endsWith('test-support.ts');

function* files(dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) yield* files(path);
    else if (/\.tsx?$/.test(entry.name) && !skip(path)) yield path;
  }
}

/** Shown by JSX: a child or the value of a text attribute, directly or through a condition. */
function shownByJsx(node) {
  const JOIN = new Set([
    ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.PlusToken,
  ]);
  let child = node;
  let n = node.parent;
  // Up through what passes the value on: branches of a condition, joins and templates, not a
  // comparison or the condition itself.
  while (
    n &&
    ((ts.isConditionalExpression(n) && n.condition !== child) ||
      ts.isParenthesizedExpression(n) ||
      (ts.isBinaryExpression(n) && JOIN.has(n.operatorToken.kind)) ||
      ts.isTemplateSpan(n) ||
      ts.isTemplateExpression(n))
  ) {
    child = n;
    n = n.parent;
  }
  if (!n || !ts.isJsxExpression(n)) return false;
  const holder = n.parent;
  if (ts.isJsxAttribute(holder)) {
    const name = holder.name.getText();
    // `name` names an icon or a field when its value is computed; a literal still counts above.
    return (
      ATTRIBUTES.has(name) || (!TECHNICAL.has(name) && name !== 'name' && !name.startsWith('data-'))
    );
  }
  return ts.isJsxElement(holder) || ts.isJsxFragment(holder);
}

/** Inside `new Error(…)`, `throw …`, a console call, an import or a property key? */
function exempt(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isImportTypeNode?.(n)) {
      return true;
    }
    if (ts.isThrowStatement(n)) return true;
    if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText())) return true;
    if (ts.isCallExpression(n) && /^console\.|^log\.|\.log\.|logger/.test(n.expression.getText())) {
      return true;
    }
    if (ts.isTypeNode(n) || ts.isLiteralTypeNode(n)) return true;
    if (ts.isExpressionStatement(n) || ts.isVariableStatement(n) || ts.isReturnStatement(n)) break;
  }
  // A property key, and messages of schemas and descriptions of the API, read by developers.
  const property = node.parent;
  if (!ts.isPropertyAssignment(property)) return false;
  return (
    property.name === node || /^(error|message|description|summary)$/.test(property.name.getText())
  );
}

const findings = [];
for (const path of DIRS.flatMap((d) => [...files(d)])) {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(root, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const report = (node, text) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    findings.push(`${path}:${line + 1}: ${text.trim().replace(/\s+/g, ' ').slice(0, 70)}`);
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const text = node.getText();
      if (LETTER.test(text) && !ALLOWED.has(text.trim())) report(node, text);
    } else if (
      ts.isJsxAttribute(node) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      LETTER.test(node.initializer.text) &&
      !ALLOWED.has(node.initializer.text)
    ) {
      const name = node.name.getText();
      const text = node.initializer.text;
      if (
        ATTRIBUTES.has(name) ||
        (!TECHNICAL.has(name) && !name.startsWith('data-') && WORDS.test(text))
      ) {
        report(node, text);
      }
    } else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const text = node.text;
      const sentences = path.startsWith('web/') || SHOWN.has(path);
      const ui =
        GERMAN.test(text) ||
        (sentences && SENTENCE.test(text.trim())) ||
        (path.endsWith('.tsx') && LETTER.test(text) && shownByJsx(node));
      const stored = STORED[path] === text;
      if (ui && !stored && !ALLOWED.has(text) && !ts.isJsxAttribute(node.parent) && !exempt(node)) {
        report(node, text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

for (const finding of findings) console.log(finding);
const count = findings.length;
console.log(
  count === 0
    ? 'No UI text outside the language files'
    : `${count} UI texts outside the language files`,
);
process.exit(count === 0 ? 0 : 1);
