// Checks that no versioned path contains a German word: code, folders and files are English.
// Usage: node scripts/check-names.mjs
// Prints each offending path with the German word found and exits with 1 if there is any.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// German word stems, lower case, umlauts written as ae/oe/ue. A path part matches a stem alone or
// with a plural or case ending (e, en, n, s), so "zusagen" matches "zusage" but "zielgruppe" does not.
const STEMS = [
  // old German names before v0.7.0
  'termin',
  'zusage',
  'ziel',
  'programm',
  'ausgabe',
  'foto',
  'kurs',
  'milliardstel',
  'abnahme',
  'entscheid',
  'anforderung',
  'ablauf',
  'architektur',
  'planung',
  'dokument',
  'oberflaeche',
  'kategorie',
  'verwaltung',
  'geraet',
  'saldo',
  // common others
  'uebersicht',
  'bericht',
  'fragebogen',
  'beleg',
  'reise',
  'abrechnung',
  'umfrage',
  'runde',
  'stimme',
];
const ENDING = '(?:e|en|n|s)?';
const PATTERN = new RegExp(`^(?:${STEMS.join('|')})${ENDING}$`);

// Paths that stay German on purpose; none needed today.
const EXCEPTIONS = new Set([]);

/** Splits a path into lower-case word parts at separators and at lower-to-upper case changes. */
export function wordParts(path) {
  return path
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s/._-]+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase());
}

export function germanWords(path) {
  if (EXCEPTIONS.has(path)) return [];
  return wordParts(path).filter((part) => PATTERN.test(part));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path && !path.startsWith('.claude-sessions/'));
  let found = 0;
  for (const path of files) {
    const words = germanWords(path);
    if (words.length > 0) {
      found += 1;
      console.log(`${path}  (German: ${[...new Set(words)].join(', ')})`);
    }
  }
  console.log(`${found} of ${files.length} paths contain a German word`);
  process.exit(found > 0 ? 1 : 0);
}
