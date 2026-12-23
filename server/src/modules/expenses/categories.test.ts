import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { uuidv7 } from '@hangover/shared';
import { addPerson, callerOf, signInAdmin, testApp } from '../../test-app.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The list of categories for all weekends through the API (F7.22). */
async function setup(t: TestContext) {
  const { app, db } = await testApp(t, { files: true });
  // A caller is a session cookie or the bearer of a key.
  const call = callerOf(app);
  const admin = await signInAdmin(app, db);
  const orga = await addPerson(app, admin, 'Renzo');
  const weekend = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Weekend 2027',
      startsOn: '2027-09-16',
      endsOn: '2027-09-19',
      destination: 'Porto',
      participants: [{ personId: orga.id, role: 'organizer' }],
    })
  ).body;
  const base = `/api/weekends/${weekend.id}`;
  const names = async () =>
    ((await call(admin, 'GET', '/api/expense-categories')).body.categories as Json[]).map(
      (c) => c.name as string,
    );
  const ofWeekend = async () =>
    (await call(orga.cookie, 'GET', `${base}/expenses`)).body.categories as string[];
  const spend = async (category: string) =>
    call(orga.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, {
      title: 'Nachtessen',
      date: '2026-11-05',
      amount: 3_000,
      currency: 'CHF',
      category,
      payers: [{ personId: orga.id }],
      shares: [{ personId: orga.id }],
    });
  return { db, call, admin, orga, base, names, ofWeekend, spend };
}

test('F7.22: the list starts with the five defaults and only the administrator reads or keeps it', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.names(), [
    'Transport',
    'Groceries',
    'Restaurants',
    'Entertainment',
    'Lodging',
  ]);
  assert.deepEqual(await s.ofWeekend(), await s.names());
  const id = (
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[]
  )[0]!.id;
  for (const [method, url, payload] of [
    ['GET', '/api/expense-categories'],
    ['POST', '/api/expense-categories', { name: 'Getränke' }],
    ['PATCH', `/api/expense-categories/${id}`, { name: 'X' }],
    ['PUT', '/api/expense-categories/order', { ids: [] }],
    ['DELETE', `/api/expense-categories/${id}`],
  ] as [string, string, Json?][]) {
    assert.equal(
      (await s.call(s.orga.cookie, method, url, payload)).status,
      403,
      `${method} ${url}`,
    );
  }
  assert.equal((await s.call('', 'GET', '/api/expense-categories')).status, 401);
});

test('F7.22: add, order and remove; a name exists once whatever its spelling', async (t) => {
  const s = await setup(t);
  const added = await s.call(s.admin, 'POST', '/api/expense-categories', { name: 'Getränke' });
  assert.equal(added.status, 200);
  assert.equal(added.body.categories.at(-1).name, 'Getränke');
  assert.equal(
    (await s.call(s.admin, 'POST', '/api/expense-categories', { name: 'getränke' })).status,
    409,
  );
  assert.ok((await s.ofWeekend()).includes('Getränke'), 'every weekend offers it');

  const ids = (added.body.categories as Json[]).map((c) => c.id as string).reverse();
  const ordered = await s.call(s.admin, 'PUT', '/api/expense-categories/order', { ids });
  assert.equal(ordered.body.categories[0].name, 'Getränke');
  assert.equal((await s.ofWeekend())[0], 'Getränke');
  assert.equal(
    (await s.call(s.admin, 'PUT', '/api/expense-categories/order', { ids: ids.slice(1) })).status,
    400,
  );

  const id = ids[0]!;
  const removed = await s.call(s.admin, 'DELETE', `/api/expense-categories/${id}`);
  assert.equal(removed.status, 200);
  assert.ok(!(await s.names()).includes('Getränke'));
});

test('F7.22: renaming rewrites the expenses, a used category is hidden instead of removed', async (t) => {
  const s = await setup(t);
  assert.equal((await s.spend('Restaurants')).status, 200);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const restaurants = (await list()).find((c) => c.name === 'Restaurants')!;
  assert.equal(restaurants.used, 1);

  const before = (await s.call(s.orga.cookie, 'GET', `${s.base}/snapshot?since=-1`)).body.version;
  const renamed = await s.call(s.admin, 'PATCH', `/api/expense-categories/${restaurants.id}`, {
    name: 'Gaststätten',
  });
  assert.equal(renamed.status, 200);
  const overview = (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body;
  assert.equal(overview.expenses[0].category, 'Gaststätten');
  assert.ok(
    overview.categories.includes('Gaststätten') && !overview.categories.includes('Restaurants'),
  );
  const after = (await s.call(s.orga.cookie, 'GET', `${s.base}/snapshot?since=-1`)).body.version;
  assert.ok(after > before, 'devices compare again and see the new list');
  assert.equal(
    (
      await s.call(s.admin, 'PATCH', `/api/expense-categories/${restaurants.id}`, {
        name: 'groceries',
      })
    ).status,
    409,
  );

  // Used: not removed, hidden. The weekend that uses it keeps showing it.
  assert.equal(
    (await s.call(s.admin, 'DELETE', `/api/expense-categories/${restaurants.id}`)).status,
    409,
  );
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${restaurants.id}`, { hidden: true });
  assert.ok((await s.ofWeekend()).includes('Gaststätten'), 'the expense keeps its category');
  // Unused and hidden: gone from the choice.
  const lodging = (await list()).find((c) => c.name === 'Lodging')!;
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${lodging.id}`, { hidden: true });
  assert.ok(!(await s.ofWeekend()).includes('Lodging'));
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${lodging.id}`, { hidden: false });
  assert.ok((await s.ofWeekend()).includes('Lodging'));
  assert.equal(
    (await s.call(s.admin, 'DELETE', `/api/expense-categories/${lodging.id}`)).status,
    200,
  );
});

test('F7.14, F7.22: a participant still adds an own category for the weekend', async (t) => {
  const s = await setup(t);
  assert.equal((await s.spend('Mitbringsel')).status, 200);
  assert.ok((await s.ofWeekend()).includes('Mitbringsel'));
  assert.ok(!(await s.names()).includes('Mitbringsel'), 'not in the list of all weekends');
  // A name the list has is not added to the weekend a second time, whatever its spelling.
  assert.equal((await s.spend('restaurants')).status, 200);
  assert.equal((await s.ofWeekend()).filter((n) => n.toLowerCase() === 'restaurants').length, 1);
});

test('F7.22: an order with a former name gets the current one, a name of the list its spelling', async (t) => {
  const s = await setup(t);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const restaurants = (await list()).find((c) => c.name === 'Restaurants')!;
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${restaurants.id}`, { name: 'Beizen' });
  assert.equal((await s.spend('restaurants')).status, 200);
  assert.equal((await s.spend('transport')).status, 200);
  const overview = (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body;
  assert.deepEqual((overview.expenses as Json[]).map((e) => e.category).sort(), [
    'Beizen',
    'Transport',
  ]);
  assert.deepEqual(overview.categories, await s.names(), 'no own category of the weekend');
  assert.equal((await list()).find((c) => c.name === 'Beizen')!.used, 1);
  // A new category with the former name takes it over.
  await s.call(s.admin, 'POST', '/api/expense-categories', { name: 'Restaurants' });
  assert.equal((await s.spend('Restaurants')).status, 200);
  assert.equal((await list()).find((c) => c.name === 'Restaurants')!.used, 1);
});

test('F7.22: former names count regardless of capitalization, umlauts included', async (t) => {
  const s = await setup(t);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const idOf = async (name: string) => (await list()).find((c) => c.name === name)!.id as string;
  const rename = async (name: string, to: string) =>
    s.call(s.admin, 'PATCH', `/api/expense-categories/${await idOf(name)}`, { name: to });
  const add = (name: string) => s.call(s.admin, 'POST', '/api/expense-categories', { name });
  const spent = async (category: string) => {
    const id = uuidv7();
    await s.call(s.orga.cookie, 'PUT', `${s.base}/expenses/items/${id}`, {
      title: 'Znüni',
      date: '2026-11-05',
      amount: 1_000,
      currency: 'CHF',
      category,
      payers: [{ personId: s.orga.id }],
      shares: [{ personId: s.orga.id }],
    });
    const overview = (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body;
    return (overview.expenses as Json[]).find((e) => e.id === id)!.category as string;
  };
  await add('Äpfel');
  await rename('Äpfel', 'Obst');
  // An order with the former name in another spelling gets the current one.
  assert.equal(await spent('äPFEL'), 'Obst');
  // A new category with the former name in another spelling takes it over, also after renaming.
  assert.equal((await add('ÄPFEL')).status, 200);
  await rename('ÄPFEL', 'Früchte');
  assert.equal(await spent('Äpfel'), 'Früchte');
  // So does a category renamed to it.
  await add('Birnen');
  await rename('Birnen', 'äpfel');
  await rename('äpfel', 'Kernobst');
  assert.equal(await spent('Äpfel'), 'Kernobst');
  assert.equal(await spent('ÄPFEL'), 'Kernobst');
});

test('F7.22: former names of old data with the same name in several spellings answer the newest one and all go when the name is taken', async (t) => {
  const s = await setup(t);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const idOf = async (name: string) => (await list()).find((c) => c.name === name)!.id as string;
  const add = (name: string) => s.call(s.admin, 'POST', '/api/expense-categories', { name });
  const spent = async (category: string) => {
    const id = uuidv7();
    await s.call(s.orga.cookie, 'PUT', `${s.base}/expenses/items/${id}`, {
      title: 'Znüni',
      date: '2026-11-05',
      amount: 1_000,
      currency: 'CHF',
      category,
      payers: [{ personId: s.orga.id }],
      shares: [{ personId: s.orga.id }],
    });
    const overview = (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body;
    return (overview.expenses as Json[]).find((e) => e.id === id)!.category as string;
  };
  const aliases = () =>
    (s.db.prepare('SELECT name FROM category_alias ORDER BY name').all() as { name: string }[]).map(
      (a) => a.name,
    );
  await add('Obst');
  await add('Kernobst');
  // NOCASE of the table knows only ASCII, so older versions stored both spellings.
  const alias = s.db.prepare('INSERT INTO category_alias (name, category_id) VALUES (?, ?)');
  alias.run('Äpfel', await idOf('Obst'));
  alias.run('äpfel', await idOf('Kernobst'));
  alias.run('Birnen', await idOf('Obst'));
  // The newest former name answers, whatever the spelling of the order.
  assert.equal(await spent('ÄPFEL'), 'Kernobst');
  assert.equal(await spent('Äpfel'), 'Kernobst');
  // A category renamed to the name takes over every spelling of it.
  const renamed = await s.call(s.admin, 'PATCH', `/api/expense-categories/${await idOf('Obst')}`, {
    name: 'ÄPFEL',
  });
  assert.equal(renamed.status, 200);
  assert.deepEqual(aliases(), ['Birnen', 'Obst']);
  // So does a new category with the name.
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${await idOf('ÄPFEL')}`, {
    name: 'Früchte',
  });
  alias.run('äpfel', await idOf('Kernobst'));
  assert.deepEqual(aliases(), ['Birnen', 'Obst', 'ÄPFEL', 'äpfel']);
  assert.equal((await add('äPfel')).status, 200);
  assert.deepEqual(aliases(), ['Birnen', 'Obst']);
});

test('F7.22: the proposals follow renaming, hidden or removed the first visible one', async (t) => {
  const s = await setup(t);
  const presets = async () =>
    (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body.presets as Json;
  assert.deepEqual(await presets(), { expense: 'Restaurants', excursion: 'Entertainment' });
  const list = (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const id = (name: string) => list.find((c) => c.name === name)!.id as string;
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${id('Restaurants')}`, {
    name: 'Beizen',
  });
  assert.deepEqual(await presets(), { expense: 'Beizen', excursion: 'Entertainment' });
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${id('Restaurants')}`, { hidden: true });
  await s.call(s.admin, 'DELETE', `/api/expense-categories/${id('Entertainment')}`);
  await s.call(s.admin, 'PATCH', `/api/expense-categories/${id('Transport')}`, { hidden: true });
  assert.deepEqual(await presets(), { expense: 'Groceries', excursion: 'Groceries' });
});

test('F7.22: every change of the list changes the stamp of the state, a device loads it whole', async (t) => {
  const s = await setup(t);
  const snapshot = async (query: string) =>
    (await s.call(s.orga.cookie, 'GET', `${s.base}/snapshot${query}`)).body;
  const first = await snapshot('');
  const { version, lists } = first as { version: number; lists: string };
  assert.match(lists, /^[0-9a-f]{12}$/);
  assert.deepEqual(await snapshot(`?since=${version}&lists=${lists}`), { version, lists });
  assert.deepEqual(await snapshot(`?since=${version}`), { version, lists }, 'older build');
  assert.ok((await snapshot(`?since=${version}&lists=`)).modules, 'stored without stamp');
  const list = (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const changes: [string, string, Json?][] = [
    ['PUT', '/api/expense-categories/order', { ids: list.map((c) => c.id).reverse() }],
    ['POST', '/api/expense-categories', { name: 'Getränke' }],
    ['PATCH', `/api/expense-categories/${list[4]!.id}`, { hidden: true }],
    ['DELETE', `/api/expense-categories/${list[0]!.id}`],
  ];
  let known = lists;
  for (const [method, url, payload] of changes) {
    assert.equal((await s.call(s.admin, method, url, payload)).status, 200, `${method} ${url}`);
    const next = await snapshot(`?since=${version}&lists=${known}`);
    assert.equal(next.version, version, `${method}: the weekend is unchanged`);
    assert.notEqual(next.lists, known, method);
    assert.ok(next.modules, `${method}: whole state`);
    known = next.lists as string;
  }
  const categories = (await snapshot('')).modules.expenses.categories as string[];
  assert.ok(categories.includes('Getränke') && !categories.includes('Lodging'));
});

test('F7.22: a renamed default category keeps its fixed id in the state, own ones have none', async (t) => {
  const s = await setup(t);
  const defaults = async () =>
    (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body.defaults as Json;
  assert.deepEqual(await defaults(), {
    'default-1': 'Transport',
    'default-2': 'Groceries',
    'default-3': 'Restaurants',
    'default-4': 'Entertainment',
    'default-5': 'Lodging',
  });
  await s.call(s.admin, 'POST', '/api/expense-categories', { name: 'Bier' });
  await s.call(s.admin, 'PATCH', '/api/expense-categories/default-1', { name: 'Reise' });
  await s.call(s.admin, 'PATCH', '/api/expense-categories/default-5', { hidden: true });
  await s.call(s.admin, 'DELETE', '/api/expense-categories/default-2');
  assert.deepEqual(await defaults(), {
    'default-1': 'Reise',
    'default-3': 'Restaurants',
    'default-4': 'Entertainment',
    'default-5': 'Lodging',
  });
});

test('F7.22, F11.1, F11.3: a write key of the administrator keeps the list, a read key only reads, the key of a person who is no longer an administrator is refused', async (t) => {
  const s = await setup(t);
  const keyOf = async (cookie: string, access: 'read' | 'write') =>
    `Bearer ${String((await s.call(cookie, 'POST', '/api/keys', { name: 'KI', access })).body.secret)}`;
  const write = await keyOf(s.admin, 'write');
  const read = await keyOf(s.admin, 'read');
  // Keys only belong to administrators; once the flag is gone, the key of the person is refused (F11.7).
  await s.call(s.admin, 'PATCH', `/api/persons/${s.orga.id}`, { isAdmin: true });
  const other = await keyOf(s.orga.cookie, 'write');
  await s.call(s.admin, 'PATCH', `/api/persons/${s.orga.id}`, { isAdmin: false });
  const url = '/api/expense-categories';

  const added = await s.call(write, 'POST', url, { name: 'Getränke' });
  assert.equal(added.status, 200);
  const list = added.body.categories as Json[];
  const id = list.at(-1)!.id as string;
  assert.equal(
    (await s.call(write, 'PATCH', `${url}/${id}`, { name: 'Drinks' })).body.categories.at(-1).name,
    'Drinks',
  );
  assert.equal(
    (await s.call(write, 'PATCH', `${url}/${id}`, { hidden: true })).body.categories.at(-1).hidden,
    true,
  );
  const ids = list.map((c) => c.id as string).reverse();
  assert.equal((await s.call(write, 'PUT', `${url}/order`, { ids })).body.categories[0].id, id);
  assert.equal((await s.call(write, 'DELETE', `${url}/${id}`)).status, 200);
  assert.ok(!(await s.names()).includes('Drinks'));

  assert.equal((await s.call(read, 'GET', url)).status, 200);
  for (const [method, path, payload] of [
    ['POST', url, { name: 'KI' }],
    ['PATCH', `${url}/${list[0]!.id}`, { name: 'X' }],
    ['PUT', `${url}/order`, { ids: [] }],
    ['DELETE', `${url}/${list[0]!.id}`],
  ] as [string, string, Json?][]) {
    assert.equal((await s.call(read, method, path, payload)).status, 403, `${method} ${path}`);
  }
  assert.equal((await s.call(other, 'GET', url)).status, 401);
  assert.equal((await s.call(other, 'POST', url, { name: 'KI' })).status, 401);
});

test('F7.14: an own category that matches an existing one in any spelling, umlauts included, is that one', async (t) => {
  const s = await setup(t);
  const add = (name: string) =>
    s.call(s.orga.cookie, 'POST', `${s.base}/expenses/categories`, { name });
  assert.equal((await add('Pizza')).status, 200);
  assert.equal((await add('pizza')).status, 200);
  assert.equal((await add('Äpfel')).status, 200);
  assert.equal((await add('äPFEL')).status, 200);
  assert.equal((await add('restaurants')).status, 200);
  const own = (await s.ofWeekend()).filter((n) =>
    ['pizza', 'äpfel', 'restaurants'].includes(n.toLowerCase()),
  );
  assert.deepEqual(own.sort(), ['Pizza', 'Restaurants', 'Äpfel'].sort());
  // An expense in another spelling takes the spelling of the category.
  await s.spend('äpfel');
  await s.spend('PIZZA');
  const view = (await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body;
  assert.deepEqual(view.expenses.map((e: Json) => e.category).sort(), ['Pizza', 'Äpfel'].sort());
});

test('F7.14: the selection shows the visible ones of the list, then hidden ones still used, then own ones alphabetically', async (t) => {
  const s = await setup(t);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const hide = async (name: string) =>
    s.call(
      s.admin,
      'PATCH',
      `/api/expense-categories/${(await list()).find((c) => c.name === name)!.id}`,
      {
        hidden: true,
      },
    );
  await s.spend('Transport');
  await hide('Transport');
  await hide('Groceries');
  for (const name of ['Zmorge', 'Bier', 'apéro', 'Äpfel']) await s.spend(name);
  assert.deepEqual(await s.ofWeekend(), [
    'Restaurants',
    'Entertainment',
    'Lodging',
    'Transport',
    // Swiss German order: umlauts and accents next to their letter, capitals among the small.
    'apéro',
    'Äpfel',
    'Bier',
    'Zmorge',
  ]);
});

test('F7.22: renaming or adding to the list merges an own category of another spelling, umlauts included', async (t) => {
  const s = await setup(t);
  const list = async () =>
    (await s.call(s.admin, 'GET', '/api/expense-categories')).body.categories as Json[];
  const categories = async () =>
    ((await s.call(s.orga.cookie, 'GET', `${s.base}/expenses`)).body.expenses as Json[])
      .map((e) => e.category as string)
      .sort();
  await s.spend('Entertainment');
  await s.spend('pizza');
  await s.spend('äpfel');
  const entertainment = (await list()).find((c) => c.name === 'Entertainment')!;
  const before = (await s.call(s.orga.cookie, 'GET', `${s.base}/snapshot?since=-1`)).body.version;
  const renamed = await s.call(s.admin, 'PATCH', `/api/expense-categories/${entertainment.id}`, {
    name: 'Pizza',
  });
  assert.equal(renamed.status, 200);
  assert.deepEqual(await categories(), ['Pizza', 'Pizza', 'äpfel']);
  assert.equal((await list()).find((c) => c.name === 'Pizza')!.used, 2);

  const added = await s.call(s.admin, 'POST', '/api/expense-categories', { name: 'Äpfel' });
  assert.equal(added.status, 200);
  assert.deepEqual(await categories(), ['Pizza', 'Pizza', 'Äpfel']);
  const apples = (await list()).find((c) => c.name === 'Äpfel')!;
  assert.equal(apples.used, 1, 'counted whatever the spelling of umlauts');
  assert.equal(
    (await s.call(s.admin, 'DELETE', `/api/expense-categories/${apples.id}`)).status,
    409,
  );
  const choice = await s.ofWeekend();
  assert.equal(choice.filter((n) => n.toLowerCase() === 'pizza').length, 1);
  assert.equal(choice.filter((n) => n.toLowerCase() === 'äpfel').length, 1);
  assert.ok(choice.includes('Pizza') && choice.includes('Äpfel'));
  const after = (await s.call(s.orga.cookie, 'GET', `${s.base}/snapshot?since=-1`)).body.version;
  assert.ok(after > before, 'devices compare again');
});
