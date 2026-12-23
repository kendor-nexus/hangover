import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_IMAGE_BYTES } from '../core/files.ts';
import type { ImageCandidate } from './index.ts';
import { wikimediaImages } from './wikimedia.ts';

const UPLOAD = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/';
const THUMB = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/';
const json = (body: unknown) => Response.json(body);

/** Wikidata and Commons as answered for one city; the picture info comes from `infos`. */
function commons(infos: Record<string, unknown>[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const action = url.searchParams.get('action');
    if (action === 'wbsearchentities') return json({ search: [{ id: 'Q1' }] });
    if (action === 'wbgetentities') {
      const claim = (value: string) => [{ mainsnak: { datavalue: { value } } }];
      return json({
        entities: { Q1: { claims: { P18: claim('Main.jpg'), P373: claim('City') } } },
      });
    }
    if (url.searchParams.get('titles')) return json({ query: { pages: [infos[0]] } });
    return json({ query: { pages: infos.slice(1) } });
  }) as typeof fetch;
}

const page = (title: string, info: Record<string, unknown>) => ({
  title: `File:${title}.jpg`,
  imageinfo: [{ mime: 'image/jpeg', width: 4000, height: 3000, ...info }],
});

test('F4.23: Wikimedia: only pictures from upload and thumb.wikimedia.org, sources from Commons, short credits', async () => {
  const long = 'A'.repeat(500);
  const images = wikimediaImages(
    'hangover/test',
    commons([
      page('Main', {
        thumburl: `${UPLOAD}main.jpg`,
        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Main.jpg',
        extmetadata: { Artist: { value: `<b>${long}</b>` }, LicenseShortName: { value: long } },
      }),
      page('Elsewhere', {
        thumburl: 'https://example.org/elsewhere.jpg',
        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Elsewhere.jpg',
      }),
      page('Foreign source', {
        thumburl: `${UPLOAD}foreign.jpg`,
        descriptionurl: 'javascript:alert(1)',
      }),
      page('Scaled', { thumburl: `${THUMB}scaled.jpg/1280px-scaled.jpg` }),
    ]),
  );
  const found = await images.suggest('Stadt', 'Land', 4);
  assert.deepEqual(
    found.map((c) => c.url),
    [`${UPLOAD}main.jpg`, `${UPLOAD}foreign.jpg`, `${THUMB}scaled.jpg/1280px-scaled.jpg`],
  );
  assert.equal(found[0]!.sourceUrl, 'https://commons.wikimedia.org/wiki/File:Main.jpg');
  assert.equal(found[1]!.sourceUrl, null);
  assert.equal(found[0]!.author.length, 200);
  assert.equal(found[0]!.license.length, 200);
});

test('F4.23 Wikimedia: one file of Commons by its name, with credit, none if unknown or elsewhere', async () => {
  let asked = '';
  const answers = [
    page('Parlament', {
      thumburl: `${UPLOAD}Parlament.jpg/1280px-Parlament.jpg`,
      descriptionurl: 'https://commons.wikimedia.org/wiki/File:Parlament.jpg',
      extmetadata: {
        Artist: { value: '<a href="x">Foto Grafin</a>' },
        LicenseShortName: { value: 'CC BY-SA 4.0' },
      },
    }),
    page('Fremd', { thumburl: 'https://example.org/Fremd.jpg' }),
  ];
  const source = wikimediaImages('hangover/test', (async (input: string | URL | Request) => {
    asked = new URL(String(input)).searchParams.get('titles') ?? '';
    const index = asked === 'File:Parlament.jpg' ? 0 : asked === 'File:Fremd.jpg' ? 1 : -1;
    return json({
      query: { pages: index < 0 ? [{ title: asked, missing: true }] : [answers[index]] },
    });
  }) as typeof fetch);

  assert.deepEqual(await source.file('Parlament.jpg'), {
    url: `${UPLOAD}Parlament.jpg/1280px-Parlament.jpg`,
    title: 'Parlament',
    author: 'Foto Grafin',
    license: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Parlament.jpg',
  });
  assert.equal(asked, 'File:Parlament.jpg');
  assert.equal(await source.file('Fremd.jpg'), null, 'not from upload.wikimedia.org');
  assert.equal(await source.file('Fehlt.jpg'), null, 'unknown file');
});

test('F4.23: Wikimedia: a picture loads only from upload and thumb.wikimedia.org, without redirect, up to 8 MB', async () => {
  const calls: RequestInit[] = [];
  const answer = (
    body: ConstructorParameters<typeof Response>[0],
    headers: Record<string, string> = {},
  ) =>
    (async (_input: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(body, { headers: { 'content-type': 'image/jpeg', ...headers } });
    }) as typeof fetch;
  const candidate = (url: string): ImageCandidate => ({
    url,
    title: 'Bild',
    author: 'Fotograf',
    license: 'CC BY 4.0',
    sourceUrl: null,
  });
  const small = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);

  await assert.rejects(
    wikimediaImages('t', answer(small)).fetch(candidate('https://example.org/x.jpg')),
  );
  assert.equal(calls.length, 0, 'nothing is fetched from elsewhere');

  const loaded = await wikimediaImages('t', answer(small)).fetch(candidate(`${UPLOAD}x.jpg`));
  assert.deepEqual(loaded, { bytes: small, type: 'image/jpeg' });
  assert.equal(calls[0]!.redirect, 'error');
  const scaled = await wikimediaImages('t', answer(small)).fetch(candidate(`${THUMB}x.jpg`));
  assert.deepEqual(scaled, { bytes: small, type: 'image/jpeg' });

  const announced = answer(small, { 'content-length': String(MAX_IMAGE_BYTES + 1) });
  await assert.rejects(wikimediaImages('t', announced).fetch(candidate(`${UPLOAD}x.jpg`)), {
    message: 'picture too large',
  });

  // Without a length the body is read only up to the limit.
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
  });
  await assert.rejects(wikimediaImages('t', answer(endless)).fetch(candidate(`${UPLOAD}x.jpg`)), {
    message: 'picture too large',
  });
  assert.ok(sent <= 10, `read ${sent} MB`);
});
