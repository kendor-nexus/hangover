import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { uuidv7, type DestinationFinding } from '@hangover/shared';
import { addPerson, injectorOf, signInAdmin, testApp } from '../test-app.ts';
import { TOOLS } from './tools.ts';

const fixture = JSON.parse(
  readFileSync(new URL('../../../shared/fixtures/shortlist-2027.json', import.meta.url), 'utf8'),
) as { destinations: Record<string, unknown>[] };

/**
 * Listening app with the weekend of Orga (organizer), Anna and Ben, all confirmed; keys come
 * through the API of the administration like in the app.
 */
async function setup(t: TestContext) {
  // Pictures of destinations land in the data folder (F4.23).
  const { app, db, port } = await testApp(t, { files: true, listen: true });
  const call = injectorOf(app);
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  const [orga, anna, ben] = [await person('Orga'), await person('Anna'), await person('Ben')];
  const weekend = (
    await call('POST', '/api/weekends', {
      cookie: admin,
      payload: {
        title: 'Weekend 2027',
        startsOn: '2027-09-23',
        endsOn: '2027-09-26',
        participants: [
          { personId: orga.id, role: 'organizer' },
          { personId: anna.id, role: 'participant' },
          { personId: ben.id, role: 'participant' },
        ],
      },
    })
  ).json() as { id: string };
  const base = `/api/weekends/${weekend.id}`;
  for (const who of [orga, anna, ben]) {
    const answer = { cookie: who.cookie, payload: { answer: 'yes' } };
    assert.equal((await call('PATCH', `${base}/responses/${who.id}`, answer)).statusCode, 200);
  }
  /**
   * Key of a person: made administrator for the moment, she creates it in her own name. Taking
   * the flag through the API would delete the key (F11.7), so the test takes it in the database:
   * the key still has no more than the rights of its person.
   */
  const keyOf = async (who: { id: string; cookie: string } | null, access: 'read' | 'write') => {
    if (who) {
      const flagged = { cookie: admin, payload: { isAdmin: true } };
      assert.equal((await call('PATCH', `/api/persons/${who.id}`, flagged)).statusCode, 200);
    }
    const created = await call('POST', '/api/keys', {
      cookie: who?.cookie ?? admin,
      payload: { name: `KI ${access}`, access },
    });
    if (who) db.prepare('UPDATE person SET is_admin = 0 WHERE id = ?').run(who.id);
    assert.equal(created.statusCode, 201);
    return created.json() as { key: { id: string }; secret: string };
  };
  const connect = async (secret: string) => {
    const client = new Client({ name: 'hangover-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    });
    await client.connect(transport);
    t.after(() => client.close());
    const use = async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult;
    return { client, use };
  };
  return { db, app, call, admin, orga, anna, ben, weekendId: weekend.id, base, keyOf, connect };
}

const textOf = (result: CallToolResult) =>
  result.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
const jsonOf = <T>(result: CallToolResult): T => {
  assert.ok(!result.isError, textOf(result));
  return JSON.parse(textOf(result)) as T;
};

/** Dinner for 90.00 francs shared by all, paid by one. */
const dinner = (all: { id: string }[], payer: { id: string }) => ({
  title: 'Nachtessen',
  date: '2027-09-24',
  amount: 9000,
  currency: 'CHF',
  category: 'Restaurants',
  payers: [{ personId: payer.id }],
  shares: all.map((p) => ({ personId: p.id })),
});

const flight = {
  kind: 'flight',
  title: 'Hinflug',
  startsAt: '2027-09-23T06:20:00.000Z',
  endsAt: '2027-09-23T08:05:00.000Z',
  timeZone: 'Europe/Zurich',
  place: 'Zürich',
  flightNo: 'LX 1234',
};

test('F11.2: an MCP client lists the tools and reads and changes a weekend through the API', async (t) => {
  const { call, orga, weekendId, base, keyOf, connect } = await setup(t);
  const { client, use } = await connect((await keyOf(orga, 'write')).secret);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    TOOLS.map((tool) => tool.name),
  );
  for (const tool of tools) {
    const own = TOOLS.find((x) => x.name === tool.name)!;
    assert.equal(tool.annotations?.readOnlyHint, own.readOnly, tool.name);
  }
  assert.ok(
    'destinations' in
      (
        tools.find((x) => x.name === 'submit_shortlist')!.inputSchema.properties!.shortlist as {
          properties: object;
        }
      ).properties,
    'the shortlist format comes from shared',
  );

  assert.equal(jsonOf<{ person: { name: string } }>(await use('whoami')).person.name, 'Orga');
  const listed = jsonOf<{ weekends: { id: string }[] }>(await use('list_weekends'));
  assert.deepEqual(
    listed.weekends.map((w) => w.id),
    [weekendId],
  );
  type Program = { items: { id: string; title: string; flightNo: string }[] };
  const added = jsonOf<Program>(await use('add_program_item', { weekendId, item: flight }));
  const program = (await call('GET', `${base}/program`, { cookie: orga.cookie })).json() as Program;
  assert.deepEqual(
    program.items.map((i) => [i.id, i.title, i.flightNo]),
    [[added.items[0]!.id, 'Hinflug', 'LX 1234']],
  );
  jsonOf(await use('update_weekend', { weekendId, title: 'Weekend Krakau' }));
  const detail = (await call('GET', base, { cookie: orga.cookie })).json() as { title: string };
  assert.equal(detail.title, 'Weekend Krakau');

  // Errors of the API reach the AI as errors of the tool, with status and code.
  const missing = await use('get_weekend', { weekendId: 'unknown' });
  assert.equal(missing.isError, true);
  assert.match(textOf(missing), /^API answered 404 .*"error":\s*"not_found"/s);
});

test('F11.3: a read-only key reads through MCP, and every changing tool gets 403', async (t) => {
  const { call, orga, anna, ben, weekendId, base, keyOf, connect } = await setup(t);
  // Something to change: a program item and a destination in the preview.
  const [item] = (
    (
      await call('POST', `${base}/program/items`, { cookie: orga.cookie, payload: flight })
    ).json() as {
      items: { id: string }[];
    }
  ).items;
  const preview = (
    await call('PUT', `${base}/shortlist/preview`, { cookie: orga.cookie, payload: fixture })
  ).json() as DestinationFinding;
  const destination = preview.preview![0]!;
  const { id: destinationId, ...destinationInput } = destination;
  const expenseId = uuidv7();
  const paymentId = uuidv7();
  const expense = dinner([orga, anna, ben], orga);
  for (const [url, payload] of [
    [`${base}/expenses/items/${expenseId}`, expense],
    [`${base}/expenses/payments/${paymentId}`, { fromId: anna.id, toId: orga.id, amount: 1000 }],
  ] as const) {
    assert.equal((await call('PUT', url, { cookie: orga.cookie, payload })).statusCode, 200);
  }
  const { use } = await connect((await keyOf(orga, 'read')).secret);
  assert.ok(jsonOf<{ items: unknown[] }>(await use('get_program', { weekendId })).items.length);
  assert.equal(
    jsonOf<{ expenses: unknown[] }>(await use('get_expenses', { weekendId })).expenses.length,
    1,
  );

  const changes: Record<string, Record<string, unknown>> = {
    update_weekend: { weekendId, title: 'Anders' },
    submit_shortlist: { weekendId, shortlist: fixture },
    update_destination: {
      weekendId,
      destinationId,
      destination: Object.fromEntries(
        Object.entries(destinationInput).filter(
          ([k]) => !['images', 'imageId', 'unbookable'].includes(k),
        ),
      ),
    },
    choose_destination_image: { weekendId, destinationId, imageId: null },
    set_commons_image: {
      weekendId,
      destinationId,
      url: 'https://commons.wikimedia.org/wiki/File:Budapest.jpg',
    },
    add_program_item: { weekendId, item: flight },
    update_program_item: { weekendId, itemId: item!.id, item: flight },
    delete_program_item: { weekendId, itemId: item!.id },
    set_attendance: { weekendId, itemId: item!.id, attending: true },
    add_expense: { weekendId, expense },
    update_expense: { weekendId, expenseId, expense },
    delete_expense: { weekendId, expenseId },
    add_payment: { weekendId, payment: { fromId: ben.id, toId: orga.id, amount: 500 } },
    delete_payment: { weekendId, paymentId },
    set_rate: { weekendId, currency: 'EUR', rate: '0.9412' },
  };
  assert.deepEqual(
    Object.keys(changes).sort(),
    TOOLS.filter((x) => !x.readOnly)
      .map((x) => x.name)
      .sort(),
    'every changing tool is tried',
  );
  for (const [name, args] of Object.entries(changes)) {
    const result = await use(name, args);
    assert.equal(result.isError, true, name);
    assert.match(textOf(result), /^API answered 403/, `${name}: ${textOf(result)}`);
  }
  const after = (await call('GET', `${base}/program`, { cookie: orga.cookie })).json() as {
    items: unknown[];
  };
  assert.equal(after.items.length, 1, 'nothing changed');
  const money = (await call('GET', `${base}/expenses`, { cookie: orga.cookie })).json() as {
    expenses: unknown[];
    payments: unknown[];
    rates: unknown[];
  };
  assert.deepEqual([money.expenses.length, money.payments.length, money.rates.length], [1, 1, 0]);
});

test('F7, F11.2, F11.6: expenses through MCP are entered, settled and marked in the history', async (t) => {
  const { call, orga, anna, ben, weekendId, base, keyOf, connect } = await setup(t);
  const all = [orga, anna, ben];
  // One expense through the app, one through the key of Anna.
  const byApp = await call('PUT', `${base}/expenses/items/${uuidv7()}`, {
    cookie: orga.cookie,
    payload: { ...dinner(all, orga), title: 'Apéro' },
  });
  assert.equal(byApp.statusCode, 200);
  const { use } = await connect((await keyOf(anna, 'write')).secret);
  jsonOf(await use('add_expense', { weekendId, expense: dinner(all, anna) }));
  jsonOf(
    await use('add_payment', {
      weekendId,
      payment: { fromId: ben.id, toId: anna.id, amount: 1500 },
    }),
  );

  type History = { subjectLabel: string; personName: string; viaKey: boolean }[];
  const seen = (await call('GET', `${base}/expenses`, { cookie: orga.cookie })).json() as {
    expenses: { title: string; createdBy: string }[];
    history: History;
  };
  assert.deepEqual(seen.expenses.map((e) => e.title).sort(), ['Apéro', 'Nachtessen']);
  const marks = seen.history.map((h) => [h.subjectLabel, h.personName, h.viaKey]);
  assert.deepEqual(marks.filter(([label]) => label === 'Apéro' || label === 'Nachtessen').sort(), [
    ['Apéro', 'Orga', false],
    ['Nachtessen', 'Anna', true],
  ]);
  assert.ok(
    seen.history.some(
      (h) => h.viaKey && h.personName === 'Anna' && h.subjectLabel !== 'Nachtessen',
    ),
    'the payment through the key is marked as well',
  );

  // Balances: each paid 90.00 for three, Ben paid Anna 15.00 back.
  const settlement = jsonOf<{ balances: { name: string; balance: number }[] }>(
    await use('get_settlement', { weekendId }),
  );
  assert.deepEqual(Object.fromEntries(settlement.balances.map((b) => [b.name, b.balance])), {
    Orga: 3000,
    Anna: 1500,
    Ben: -4500,
  });

  // Further payers above the amount are refused with the difference (F7.12).
  const over = await use('add_expense', {
    weekendId,
    expense: {
      ...dinner(all, anna),
      payers: [{ personId: anna.id }, { personId: ben.id, amount: 10_000 }],
    },
  });
  assert.equal(over.isError, true);
  assert.match(textOf(over), /^API answered 400.*payers_exceed.*10\.00 CHF/s);
});

test('F10.3, F11.2: add_expense and add_payment repeated with the same id enter it once', async (t) => {
  const { call, orga, anna, ben, weekendId, base, keyOf, connect } = await setup(t);
  const all = [orga, anna, ben];
  const { use } = await connect((await keyOf(anna, 'write')).secret);
  type Answer = { id: string; duplicate: boolean };
  const id = uuidv7();
  const first = jsonOf<Answer>(
    await use('add_expense', { weekendId, id, expense: dinner(all, anna) }),
  );
  const again = jsonOf<Answer>(
    await use('add_expense', { weekendId, id, expense: dinner(all, anna) }),
  );
  assert.deepEqual([first.id, first.duplicate, again.id, again.duplicate], [id, false, id, true]);
  const payment = {
    weekendId,
    id: uuidv7(),
    payment: { fromId: ben.id, toId: anna.id, amount: 1500 },
  };
  assert.equal(jsonOf<Answer>(await use('add_payment', payment)).duplicate, false);
  assert.equal(jsonOf<Answer>(await use('add_payment', payment)).duplicate, true);
  const money = async () =>
    (await call('GET', `${base}/expenses`, { cookie: orga.cookie })).json() as {
      expenses: { id: string }[];
      payments: { id: string }[];
    };
  const seen = await money();
  assert.deepEqual(
    seen.expenses.map((e) => e.id),
    [id],
  );
  assert.deepEqual(
    seen.payments.map((p) => p.id),
    [payment.id],
  );
  // Without an id every call enters a new expense.
  const fresh = jsonOf<Answer>(await use('add_expense', { weekendId, expense: dinner(all, anna) }));
  assert.notEqual(fresh.id, id);
  assert.equal((await money()).expenses.length, 2);
});

test('F7.7, F11.2: set_rate takes francs per unit as decimal text, a number is refused', async (t) => {
  const { orga, weekendId, keyOf, connect } = await setup(t);
  const { use } = await connect((await keyOf(orga, 'write')).secret);
  const old = await use('set_rate', { weekendId, currency: 'IDR', rate: 47 });
  assert.equal(old.isError, true, 'millionths as a number');
  const set = jsonOf<{ rates: { currency: string; rateBillionths: number }[] }>(
    await use('set_rate', { weekendId, currency: 'IDR', rate: '0.000046805' }),
  );
  assert.deepEqual(
    set.rates.map((r) => [r.currency, r.rateBillionths]),
    [['IDR', 46_805]],
  );
});

test('F11.5: a shortlist through MCP lands in the preview first, like a pasted answer', async (t) => {
  const { call, orga, weekendId, base, keyOf, connect } = await setup(t);
  const { use } = await connect((await keyOf(orga, 'write')).secret);
  const template = jsonOf<{ text: string }>(
    await use('get_shortlist_template', { weekendId, count: 12 }),
  );
  assert.match(template.text, /12/);
  const result = jsonOf<DestinationFinding>(
    await use('submit_shortlist', { weekendId, shortlist: fixture }),
  );
  assert.equal(result.preview?.length, 35);
  assert.equal(result.shortlist.length, 0);
  const seen = (
    await call('GET', `${base}/destination-finding`, { cookie: orga.cookie })
  ).json() as DestinationFinding;
  assert.equal(seen.preview?.length, 35);
  assert.equal(seen.shortlist.length, 0, 'taken only by an organizer');

  // F4.23: a picture of Commons is loaded with its credit and chosen, then none is chosen.
  const destinationId = result.preview![0]!.id;
  const pictured = jsonOf<DestinationFinding>(
    await use('set_commons_image', {
      weekendId,
      destinationId,
      url: 'https://commons.wikimedia.org/wiki/File:Budapest_Parliament.jpg',
    }),
  );
  const chosen = pictured.preview![0]!.images.find((i) => i.chosen)!;
  assert.deepEqual([chosen.title, chosen.author], ['Budapest Parliament', 'Fake-Fotograf']);
  const none = jsonOf<DestinationFinding>(
    await use('choose_destination_image', { weekendId, destinationId, imageId: null }),
  );
  assert.equal(none.preview![0]!.images.filter((i) => i.chosen).length, 0);
  const unknown = await use('set_commons_image', {
    weekendId,
    destinationId,
    url: 'https://commons.wikimedia.org/wiki/File:Fehlt.jpg',
  });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /^API answered 400/);

  // A destination without its city is refused with destination and field, nothing is taken (F4.11).
  const broken = structuredClone(fixture);
  delete broken.destinations[2]!.city;
  const refused = await use('submit_shortlist', { weekendId, shortlist: broken });
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /destinations[\s\S]*2[\s\S]*city/);
});

test('F4.8, F11.3: a key sees the votes of its person only, the administrator’s none', async (t) => {
  const { call, orga, anna, weekendId, base, keyOf, connect } = await setup(t);
  await call('PUT', `${base}/shortlist/preview`, { cookie: orga.cookie, payload: fixture });
  const taken = (
    await call('POST', `${base}/shortlist/take`, { cookie: orga.cookie, payload: { start: true } })
  ).json() as DestinationFinding;
  const round = taken.rounds[0]!;
  const annas = {
    answers: Object.fromEntries(taken.shortlist.map((d, i) => [d.id, i === 0])),
  };
  const saved = await call('PUT', `${base}/rounds/${round.id}/ballot`, {
    cookie: anna.cookie,
    payload: annas,
  });
  assert.equal(saved.statusCode, 200);

  const annasKey = await connect((await keyOf(anna, 'read')).secret);
  const own = jsonOf<DestinationFinding>(
    await annasKey.use('get_destination_finding', { weekendId }),
  );
  assert.deepEqual(own.myBallot, annas);
  for (const [who, key] of [
    ['administrator', await keyOf(null, 'write')],
    ['Orga', await keyOf(orga, 'write')],
  ] as const) {
    const { use } = await connect(key.secret);
    const result = await use('get_destination_finding', { weekendId });
    const view = jsonOf<DestinationFinding>(result);
    assert.equal(view.myBallot, null, who);
    assert.ok(!textOf(result).includes('"answers"'), `${who}: no ballot at all`);
  }
});

test('F11.4: a deleted key is refused by the MCP server at the next request', async (t) => {
  const { call, admin, keyOf, connect } = await setup(t);
  const { key, secret } = await keyOf(null, 'read');
  const { use } = await connect(secret);
  assert.ok(!(await use('list_weekends')).isError);
  assert.equal((await call('DELETE', `/api/keys/${key.id}`, { cookie: admin })).statusCode, 204);
  await assert.rejects(use('list_weekends'), /401|nauthorized/);
});
