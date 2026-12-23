import { createHash } from 'node:crypto';
import {
  can,
  categoryKey,
  uuidv7,
  type CategoryEntry,
  type CategoryPresets,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { byName } from '../../core/persons.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';

// The list of categories for all weekends (F7.22). Only the administrator keeps it.

function requireRight(ctx: Context): void {
  if (!can(ctx.actor, 'category.manage', null, ctx.viaKey ?? false)) throw forbidden();
}

/** Number of expenses per category name in any spelling, umlauts included; NOCASE knows only ASCII. */
function usage(db: Database): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of allRows<{ category: string; n: number }>(
    db,
    'SELECT category, COUNT(*) AS n FROM expense WHERE category IS NOT NULL GROUP BY category',
  )) {
    const key = categoryKey(row.category);
    counts.set(key, (counts.get(key) ?? 0) + row.n);
  }
  return counts;
}

/** The spellings expenses and own categories of weekends use for these names (F7.14, F7.22). */
function spellings(db: Database, table: 'expense' | 'expense_category', names: string[]): string[] {
  const keys = new Set(names.map(categoryKey));
  const column = table === 'expense' ? 'category' : 'name';
  return allRows<{ name: string }>(
    db,
    `SELECT DISTINCT ${column} AS name FROM ${table} WHERE ${column} IS NOT NULL`,
  )
    .map((r) => r.name)
    .filter((name) => keys.has(categoryKey(name)));
}

const placeholders = (list: readonly unknown[]) => list.map(() => '?').join(', ');

/**
 * Gives the expenses whose category is one of `names` in any spelling the name of the list, also
 * in the archive and without a history entry, and merges own categories of weekends with that
 * name into it (F7.22). Their weekends change their version, so their devices compare again;
 * every change of the list also changes its stamp, so a device loads the whole state at its next
 * comparison.
 */
function mergeInto(db: Database, name: string, names: string[]): void {
  const used = spellings(db, 'expense', names);
  const own = spellings(db, 'expense_category', [name]);
  if (used.length + own.length === 0) return;
  run(
    db,
    `UPDATE weekend SET version = version + 1 WHERE id IN
       (SELECT weekend_id FROM expense WHERE category IN (${placeholders(used)})
        UNION SELECT weekend_id FROM expense_category WHERE name IN (${placeholders(own)}))`,
    ...used,
    ...own,
  );
  run(
    db,
    `UPDATE expense SET category = ? WHERE category IN (${placeholders(used)})`,
    name,
    ...used,
  );
  run(db, `DELETE FROM expense_category WHERE name IN (${placeholders(own)})`, ...own);
}

/** The list in its order, with the number of expenses that use each category. */
export function listCategories(ctx: Context): CategoryEntry[] {
  requireRight(ctx);
  const used = usage(ctx.db);
  return allRows<Listed>(ctx.db, 'SELECT id, name, hidden FROM category ORDER BY position, id').map(
    (r) => ({
      id: r.id,
      name: r.name,
      hidden: r.hidden === 1,
      used: used.get(categoryKey(r.name)) ?? 0,
    }),
  );
}

type Listed = { id: string; name: string; hidden: number };
const listed = (db: Database) =>
  allRows<Listed>(db, 'SELECT id, name, hidden FROM category ORDER BY position, id');

/** The category of the list with this name in any spelling; NOCASE knows only ASCII. */
const find = (db: Database, name: string): Listed | undefined => {
  const key = categoryKey(name);
  return listed(db).find((c) => categoryKey(c.name) === key);
};

type Alias = { name: string; category_id: string };

/**
 * The former names with this name's key, in any spelling, newest first; NOCASE of the table knows
 * only ASCII, so older data may hold several («Äpfel» and «äpfel»). The newest is the last renaming.
 */
const formersOf = (db: Database, name: string): Alias[] => {
  const key = categoryKey(name);
  return allRows<Alias>(
    db,
    'SELECT name, category_id FROM category_alias ORDER BY rowid DESC',
  ).filter((a) => categoryKey(a.name) === key);
};

const formerOf = (db: Database, name: string): Alias | undefined => formersOf(db, name)[0];

/** Forgets every former name with this name's key, so no spelling points to another category. */
function forgetFormer(db: Database, name: string): void {
  for (const former of formersOf(db, name)) {
    run(db, 'DELETE FROM category_alias WHERE name = ?', former.name);
  }
}

const taken = (db: Database, name: string, exceptId = '') => {
  const found = find(db, name);
  return found !== undefined && found.id !== exceptId;
};

/** Adds a category at the end; own categories of weekends with its name merge into it (F7.22). */
export function addListCategory(ctx: Context, name: string): CategoryEntry[] {
  requireRight(ctx);
  transaction(ctx.db, () => {
    if (taken(ctx.db, name)) throw conflict(`Category «${name}» exists already`);
    const last = getRow<{ p: number | null }>(ctx.db, 'SELECT MAX(position) AS p FROM category');
    run(
      ctx.db,
      'INSERT INTO category (id, name, position) VALUES (?, ?, ?)',
      uuidv7(),
      name,
      (last?.p ?? 0) + 1,
    );
    // A new category with a former name of another one takes the name over.
    forgetFormer(ctx.db, name);
    mergeInto(ctx.db, name, [name]);
  });
  return listCategories(ctx);
}

/**
 * Renames (also in all expenses, merging own categories of weekends with the new name) and hides or
 * shows a category (F7.22).
 */
export function changeCategory(
  ctx: Context,
  id: string,
  patch: { name?: string | undefined; hidden?: boolean | undefined },
): CategoryEntry[] {
  requireRight(ctx);
  transaction(ctx.db, () => {
    const row = getRow<{ name: string }>(ctx.db, 'SELECT name FROM category WHERE id = ?', id);
    if (!row) throw notFound('Category');
    if (patch.name !== undefined && patch.name !== row.name) {
      if (taken(ctx.db, patch.name, id)) throw conflict(`Category «${patch.name}» exists already`);
      run(ctx.db, 'UPDATE category SET name = ? WHERE id = ?', patch.name, id);
      // An order made before the renaming still names the former name (docs/03-arch.md).
      forgetFormer(ctx.db, patch.name);
      if (categoryKey(patch.name) !== categoryKey(row.name)) {
        forgetFormer(ctx.db, row.name);
        run(ctx.db, 'INSERT INTO category_alias (name, category_id) VALUES (?, ?)', row.name, id);
      }
      mergeInto(ctx.db, patch.name, [row.name, patch.name]);
    }
    if (patch.hidden !== undefined) {
      run(ctx.db, 'UPDATE category SET hidden = ? WHERE id = ?', patch.hidden ? 1 : 0, id);
    }
  });
  return listCategories(ctx);
}

/** Removes a category no expense uses; a used one is only hidden. */
export function removeCategory(ctx: Context, id: string): CategoryEntry[] {
  requireRight(ctx);
  transaction(ctx.db, () => {
    const row = getRow<{ name: string }>(ctx.db, 'SELECT name FROM category WHERE id = ?', id);
    if (!row) throw notFound('Category');
    const used = usage(ctx.db).get(categoryKey(row.name)) ?? 0;
    if (used > 0) throw conflict(`Category «${row.name}» is used by ${used} expenses; hide it`);
    run(ctx.db, 'DELETE FROM category_alias WHERE category_id = ?', id);
    run(ctx.db, 'DELETE FROM category WHERE id = ?', id);
  });
  return listCategories(ctx);
}

/** New order: all identifiers of the list, each once. */
export function orderCategories(ctx: Context, ids: readonly string[]): CategoryEntry[] {
  requireRight(ctx);
  transaction(ctx.db, () => {
    const known = allRows<{ id: string }>(ctx.db, 'SELECT id FROM category').map((r) => r.id);
    if (
      ids.length !== known.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((i) => known.includes(i))
    ) {
      throw validation('order', 'The order names every category exactly once', 'ids');
    }
    ids.forEach((id, i) => run(ctx.db, 'UPDATE category SET position = ? WHERE id = ?', i + 1, id));
  });
  return listCategories(ctx);
}

/**
 * Names for a weekend (F7.14): the visible ones of the list in its order, then the hidden ones its
 * expenses still use, then its own in alphabetical order after Swiss German rules; each name once
 * whatever its spelling.
 */
export function categoriesOf(db: Database, weekendId: string): string[] {
  const used = new Set(
    allRows<{ category: string }>(
      db,
      'SELECT DISTINCT category FROM expense WHERE weekend_id = ? AND category IS NOT NULL',
      weekendId,
    ).map((r) => categoryKey(r.category)),
  );
  const list = listed(db);
  const visible = list.filter((c) => c.hidden === 0).map((c) => c.name);
  const hidden = list
    .filter((c) => c.hidden === 1 && used.has(categoryKey(c.name)))
    .map((c) => c.name);
  const own = allRows<{ name: string }>(
    db,
    'SELECT name FROM expense_category WHERE weekend_id = ?',
    weekendId,
  )
    .map((r) => r.name)
    .sort((a, b) => byName(a, b) || (a < b ? -1 : a > b ? 1 : 0));
  const seen = new Set<string>();
  return [...visible, ...hidden, ...own].filter((name) => {
    const key = categoryKey(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Whether the list of all weekends has the name, whatever its spelling or state. */
export const inList = (db: Database, name: string): boolean => find(db, name) !== undefined;

/**
 * The name an expense keeps: a name of the list in its spelling, a former name as the current one,
 * an own category of the weekend in its spelling, else the name as typed (F7.14, F7.22).
 */
export function currentName(db: Database, weekendId: string, name: string): string {
  const inTheList = find(db, name);
  if (inTheList) return inTheList.name;
  const former = formerOf(db, name);
  const current = former && listed(db).find((c) => c.id === former.category_id);
  if (current) return current.name;
  const key = categoryKey(name);
  const own = allRows<{ name: string }>(
    db,
    'SELECT name FROM expense_category WHERE weekend_id = ?',
    weekendId,
  ).find((r) => categoryKey(r.name) === key);
  return own?.name ?? name;
}

/**
 * Proposals of the dialog «New expense»: the categories that began as Restaurants and as
 * Unterhaltung (migration 0075) under their current name, else the first visible one (F7.22).
 */
export function presetsOf(db: Database): CategoryPresets {
  const visible = listed(db).filter((c) => c.hidden === 0);
  const pick = (id: string) => (visible.find((c) => c.id === id) ?? visible[0])?.name ?? null;
  return { expense: pick('default-3'), excursion: pick('default-4') };
}

/**
 * Current names of the default categories by their fixed id (migration 0075), hidden ones too, so
 * that a renamed default keeps its icon; a removed default is missing.
 */
export function defaultsOf(db: Database): Record<string, string> {
  return Object.fromEntries(
    listed(db)
      .filter((c) => /^default-[1-5]$/.test(c.id))
      .map((c) => [c.id, c.name]),
  );
}

/** Stamp of the list: a device whose state has another one loads it whole (docs/03-arch.md, Sync). */
export function listStamp(db: Database): string {
  const rows = allRows<{ id: string; name: string; position: number; hidden: number }>(
    db,
    'SELECT id, name, position, hidden FROM category ORDER BY position, id',
  );
  return createHash('sha1').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
}
