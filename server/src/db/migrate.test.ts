import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDatabase, type Database } from './database.ts';
import { MIGRATIONS_DIR, migrate, readMigrations } from './migrate.ts';

const CORE = `
CREATE TABLE weekend (id TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT;
CREATE TABLE person (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
`;

// A module like tasks and things to bring: own table, hanging only on weekend and person.
const TEST_MODULE = `
CREATE TABLE task (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  person_id TEXT REFERENCES person (id),
  title TEXT NOT NULL
) STRICT;
CREATE INDEX task_weekend ON task (weekend_id);
`;

/** Fresh database and migration folder in a throwaway directory. */
function setup(t: TestContext): {
  db: Database;
  dir: string;
  add: (name: string, sql: string) => void;
} {
  const root = mkdtempSync(path.join(tmpdir(), 'hangover-migrate-'));
  const dir = path.join(root, 'migrations');
  mkdirSync(dir);
  const db = openDatabase(path.join(root, 'test.db'));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { db, dir, add: (name, sql) => writeFileSync(path.join(dir, name), sql) };
}

function schema(db: Database): Map<string, string> {
  const rows = db.prepare('SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL').all();
  return new Map(rows.map((row) => [String(row.name), String(row.sql)]));
}

test('N1: a new module adds its own tables, existing tables and data stay unchanged', (t) => {
  const { db, dir, add } = setup(t);
  add('0001-core.sql', CORE);
  migrate(db, readMigrations(dir));
  db.prepare("INSERT INTO weekend (id, title) VALUES ('w1', 'Weekend 2027')").run();
  const before = schema(db);

  add('0002-tasks.sql', TEST_MODULE);
  assert.deepEqual(migrate(db, readMigrations(dir)), ['0002-tasks.sql']);

  const after = schema(db);
  for (const [name, sql] of before) {
    assert.equal(after.get(name), sql, `${name} must not change`);
  }
  assert.ok(after.has('task'));
  const weekends = db.prepare('SELECT id, title FROM weekend').all();
  assert.deepEqual(
    weekends.map((row) => ({ ...row })),
    [{ id: 'w1', title: 'Weekend 2027' }],
  );
});

test('applies each migration once', (t) => {
  const { db, dir, add } = setup(t);
  add('0001-core.sql', CORE);
  assert.deepEqual(migrate(db, readMigrations(dir)), ['0001-core.sql']);
  assert.deepEqual(migrate(db, readMigrations(dir)), []);
});

test('refuses to start when an applied migration changed', (t) => {
  const { db, dir, add } = setup(t);
  add('0001-core.sql', CORE);
  migrate(db, readMigrations(dir));
  add('0001-core.sql', `${CORE}CREATE TABLE extra (id TEXT PRIMARY KEY) STRICT;`);
  assert.throws(() => migrate(db, readMigrations(dir)), /0001-core\.sql changed/);
});

test('skips applied migrations the code does not know, as after a rollback', (t) => {
  const { db, dir, add } = setup(t);
  add('0001-core.sql', CORE);
  add('0002-tasks.sql', TEST_MODULE);
  migrate(db, readMigrations(dir));
  const previousVersion = readMigrations(dir).filter((m) => m.name === '0001-core.sql');
  assert.deepEqual(migrate(db, previousVersion), []);
});

test('a failing migration leaves no partial change', (t) => {
  const { db, dir, add } = setup(t);
  add('0001-broken.sql', 'CREATE TABLE half (id TEXT PRIMARY KEY) STRICT; CREATE TABLE oops (;');
  assert.throws(() => migrate(db, readMigrations(dir)), /0001-broken\.sql failed/);
  assert.equal(schema(db).has('half'), false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migration').get()?.n, 0);
});

// Checksums of the migrations released up to v0.8.0; a released file never changes, not even a
// comment, or the server no longer starts on an existing database.
const RELEASED: Record<string, string> = {
  '0001-core.sql': 'bb865af4f2eb31b16fbf133741b0fa0158edcf0a55b2d04896c91dfd6e776845',
  '0002-dates.sql': '717a209bcee9c5e47afe521c3f1ebf196dbbbfa890aaad035ce0098ccf69d0df',
  '0003-responses.sql': '6ad352542ef1ac80ae9650d65e2335f298479e935c1b0736624b95b536f4cfb8',
  '0004-files.sql': 'f002e201e50a22e00f4481cfcf9e118d901441012fee47d7d00d18a4b833a285',
  '0005-destination.sql': '3179a14807af7727a4de0b94f5c206ff77cb9b06f4da09c13168e9d673f382a8',
  '0010-sync.sql': '6dfb0d684939d88e28891307744dfeb8bd024fc5954350bc8f716a7ed6ee4686',
  '0020-program.sql': '6ed1b09fda36aa684a539cf0f323ed59839aa02cd8c3bbec6f1c2004df104b51',
  '0030-expenses.sql': '4c5d8e1ffc76298286f48e93ec6e7769589a34259a89ab44143de9d726ecf5f0',
  '0040-photos.sql': '1e028c348baa29eab1776f09a9b77dce1a6d6c47fb2a61a7422f78433d6f5139',
  '0060-keys.sql': '55a068e0c3d503b191c4137b8b060c8c7d25f73e66f2f8ba325636659a95bd51', // gitleaks:allow, a checksum
  '0070-response-before-fix.sql':
    '2cdeb94bee318a68a2aafbaebbcbea7807e3bcbd262e832d8f2f10e08d10f171',
  '0073-session-device.sql': 'e5ba4e87a03987b0c53216821ec5c42c6cbfcdb8a0c8c67e24ea1e844bb62889',
  '0074-rates-billionths.sql': '1043e5f6b8023274964b2a72b4f634b7c45e44dd28a7566bdb4d9e564e85752b',
  '0075-categories.sql': '7838ac29499c252f82c621af1acf65b1d552eda98fcbd4e8ad29fba25855ffb9',
  '0076-response-cancelled-date.sql':
    'bacdf44e3231eca7b7cd3c0bd4003f550757e47d541b26c7035ee025503b5669',
  '0077-category-alias.sql': '42009a43cad1b3f5ea570c8b20c11c6f7086497735812099589c016ca70f76eb',
  '0078-english-categories.sql': 'a36f2725c32ab401fa262670771ef5889a58360fd7fd864704634a3edab148a2',
  '0079-swap-round-kinds.sql': '81b0dfaa9a9f08bf781529f19a16a82174e44c4f5d9833c0d3b055fe018b7c58',
  '0080-drop-legacy-rate.sql': '498196c97af5d51f451be4246af797e473fe211f9fac69ca064cce99cd73f4df',
};

// The documented exceptions to additive migrations (docs/04-impl.md, Persistence).
const NOT_ADDITIVE = new Set(['0080-drop-legacy-rate.sql']);

test('a released migration keeps its checksum, also under its English name', () => {
  const current = new Map(readMigrations(MIGRATIONS_DIR).map((m) => [m.name, m.checksum]));
  for (const [name, checksum] of Object.entries(RELEASED)) {
    assert.equal(current.get(name), checksum, `${name} must stay byte for byte as released`);
  }
});

test('a changed migration under a German name refuses to start and keeps the old names', (t) => {
  const { db } = setup(t);
  const current = readMigrations(MIGRATIONS_DIR);
  migrate(
    db,
    current.map((m) => (m.name === '0002-dates.sql' ? { ...m, name: '0002-termin.sql' } : m)),
  );
  const changed = current.map((m) =>
    m.name === '0002-dates.sql' ? { ...m, checksum: 'changed' } : m,
  );
  assert.throws(() => migrate(db, changed), /0002-dates\.sql changed/);
  const names = db.prepare("SELECT name FROM schema_migration WHERE name LIKE '0002-%'").all();
  assert.deepEqual(
    names.map((row) => row.name),
    ['0002-termin.sql'],
  );
});

test('every migration in the repository is additive and applies to an empty database', (t) => {
  const { db } = setup(t);
  const migrations = readMigrations(MIGRATIONS_DIR);
  for (const { name, sql } of migrations) {
    if (NOT_ADDITIVE.has(name)) continue;
    assert.doesNotMatch(sql, /\b(DROP|RENAME)\b/i, `${name} must only add (docs/06-cicd.md)`);
  }
  assert.deepEqual(
    migrate(db, migrations),
    migrations.map((m) => m.name),
  );
});

test('0074: rates of v0.6.0 in millionths become billionths without loss, a rollback keeps them', (t) => {
  const { db } = setup(t);
  const all = readMigrations(MIGRATIONS_DIR);
  migrate(
    db,
    all.filter((m) => m.name < '0074'),
  );
  db.exec('PRAGMA foreign_keys = OFF');
  const write = (sql: string) => db.exec(sql);
  write(`INSERT INTO expense_rate (weekend_id, currency, rate, rate_date, updated_at) VALUES
    ('w', 'IDR', 47, NULL, 't'), ('w', 'EUR', 935000, '2026-12-14', 't')`);
  assert.deepEqual(
    migrate(
      db,
      all.filter((m) => m.name < '0075'),
    ),
    ['0074-rates-billionths.sql'],
  );
  const rates = () =>
    db
      .prepare('SELECT currency, rate, rate_billionths FROM expense_rate ORDER BY currency')
      .all()
      .map((r) => [r.currency, r.rate, r.rate_billionths]);
  assert.deepEqual(rates(), [
    ['EUR', 935_000, 935_000_000],
    ['IDR', 47, 47_000],
  ]);
  // The previous version after a rollback, with its statements of 30d414a word for word.
  const fetched =
    db.prepare(`INSERT INTO expense_rate (weekend_id, currency, rate, rate_date, updated_at)
       VALUES (?, ?, ?, ?, ?)`);
  const byHand =
    db.prepare(`INSERT INTO expense_rate (weekend_id, currency, rate, rate_date, updated_at)
       VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT (weekend_id, currency) DO UPDATE SET rate = excluded.rate, rate_date = NULL,
         updated_at = excluded.updated_at`);
  fetched.run('w', 'KRW', 650, '2026-12-14', 't');
  byHand.run('w', 'EUR', 936_000, 't');
  byHand.run('w', 'ISK', 6_790, 't');
  // This version writes both; its billionths stay.
  write(`UPDATE expense_rate SET rate = 47, rate_billionths = 46805 WHERE currency = 'IDR'`);
  assert.deepEqual(rates(), [
    ['EUR', 936_000, 936_000_000],
    ['IDR', 47, 46_805],
    ['ISK', 6_790, 6_790_000],
    ['KRW', 650, 650_000],
  ]);
  // The previous version stores the same millionths again: the exact billionths stay.
  byHand.run('w', 'IDR', 47, 't');
  assert.equal(rates()[1]![2], 46_805);
  write(
    `UPDATE expense_rate SET rate = 935412, rate_billionths = 935412345 WHERE currency = 'EUR'`,
  );
  assert.equal(rates()[0]![2], 935_412_345);
});

test('a database migrated under the German file names starts with the English ones', (t) => {
  const { db } = setup(t);
  const current = readMigrations(MIGRATIONS_DIR);
  const old = new Map([
    ['0002-dates.sql', '0002-termin.sql'],
    ['0003-responses.sql', '0003-zusagen.sql'],
    ['0005-destination.sql', '0005-ziel.sql'],
    ['0020-program.sql', '0020-programm.sql'],
    ['0030-expenses.sql', '0030-ausgaben.sql'],
    ['0040-photos.sql', '0040-fotos.sql'],
    ['0074-rates-billionths.sql', '0074-kurse-milliardstel.sql'],
  ]);
  migrate(
    db,
    current.map((m) => ({ ...m, name: old.get(m.name) ?? m.name })),
  );
  assert.deepEqual(migrate(db, current), []);
  const names = db
    .prepare('SELECT name FROM schema_migration ORDER BY name')
    .all()
    .map((row) => row.name);
  assert.deepEqual(
    names,
    current.map((m) => m.name),
  );
});

test('F7.22 English defaults on a new installation, an installation with weekends keeps its list', (t) => {
  const names = (db: Database) =>
    db
      .prepare("SELECT name FROM category WHERE id LIKE 'default-%' ORDER BY id")
      .all()
      .map((row) => row.name);

  // New installation: all migrations, no weekend.
  const fresh = setup(t).db;
  migrate(fresh);
  assert.deepEqual(names(fresh), [
    'Transport',
    'Groceries',
    'Restaurants',
    'Entertainment',
    'Lodging',
  ]);

  // Existing installation: up to 0077, a weekend, then 0078.
  const old = setup(t).db;
  const all = readMigrations();
  const upTo0078 = all.filter((m) => m.name < '0079');
  migrate(
    old,
    all.filter((m) => m.name < '0078'),
  );
  old
    .prepare("INSERT INTO weekend (id, title, created_at, version) VALUES ('w', 'W', 'x', 1)")
    .run();
  const before = names(old);
  assert.ok(before.includes('Restaurants'));
  assert.notEqual(before[0], 'Transport', 'the old list is not English yet');
  assert.deepEqual(migrate(old, upTo0078), ['0078-english-categories.sql']);
  assert.deepEqual(names(old), before, 'the list of an installation with weekends stays');

  // Without a weekend, a renamed default stays, and a taken English name keeps the German one.
  const edited = setup(t).db;
  migrate(
    edited,
    all.filter((m) => m.name < '0078'),
  );
  edited.prepare("UPDATE category SET name = 'Snacks' WHERE id = 'default-2'").run();
  edited.prepare("INSERT INTO category (id, name, position) VALUES ('own', 'lodging', 6)").run();
  assert.deepEqual(migrate(edited, upTo0078), ['0078-english-categories.sql']);
  assert.deepEqual(names(edited), [
    'Transport',
    'Snacks',
    'Restaurants',
    'Entertainment',
    'Unterkunft',
  ]);
});

test('F1.6, F4.12: 0081 empties the German name of an unknown device and the title of own images', (t) => {
  const { db } = setup(t);
  const all = readMigrations();
  migrate(
    db,
    all.filter((m) => m.name < '0081'),
  );
  // Only the columns in question count here; the rows they hang on are left out.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`INSERT INTO session (id, person_id, invite_id, token_hash, created_at, last_used_at,
      expires_at, device_name)
    VALUES ('s1', 'p', 'i', 'h1', 'x', 'x', 'x', 'Unbekanntes Gerät'),
      ('s2', 'p', 'i', 'h2', 'x', 'x', 'x', 'Mac · Safari')`);
  db.exec(`INSERT INTO destination_image (id, destination_id, file_sha256, source, title, author,
      license, position)
    VALUES ('own', 'd', 'f', 'own', 'Eigenes Bild', 'Pöl', '', 0),
      ('commons', 'd', 'g', 'wikimedia', 'Eigenes Bild', 'Someone', 'CC BY 4.0', 1)`);
  db.exec('PRAGMA foreign_keys = ON');
  assert.deepEqual(
    migrate(
      db,
      all.filter((m) => m.name < '0082'),
    ),
    ['0081-neutral-values.sql'],
  );
  const values = (sql: string) =>
    db
      .prepare(sql)
      .all()
      .map((row) => Object.values(row).join(' '));
  assert.deepEqual(values('SELECT id, device_name FROM session ORDER BY id'), [
    's1 ',
    's2 Mac · Safari',
  ]);
  assert.deepEqual(values('SELECT id, title FROM destination_image ORDER BY id'), [
    'commons Eigenes Bild',
    'own ',
  ]);
});
