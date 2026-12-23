import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { dayIn as localDate, photoFrameHead, type Actor, type PhotoMeta } from '@hangover/shared';
import { buildApp } from '../../app.ts';
import { bootstrapAdmin } from '../../core/auth.ts';
import { createKey } from '../../core/keys.ts';
import { fileStore } from '../../core/files.ts';
import { AppError } from '../../core/errors.ts';
import { closeWeekend, createWeekend } from '../../core/weekends.ts';
import { tempDir, testDatabase } from '../../db/test-db.ts';
import { contextFor, days, NOW, seedPeople, seedWeekend } from '../../core/test-support.ts';
import { deletePhoto, getPhotos, putPhoto, readPhoto } from './photos.ts';

const JPEG = (text: string) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(text)]);
const WEBP = (text: string) =>
  Buffer.concat([Buffer.from('RIFF\u0001\u0002\u0003\u0004WEBPVP8 '), Buffer.from(text)]);
const MP4 = Buffer.from([
  0,
  0,
  0,
  24,
  ...Buffer.from('ftypisom'),
  0,
  0,
  0,
  0,
  ...Buffer.from('isomiso2'),
]);
const frame = (
  original: Buffer,
  meta: PhotoMeta = { width: 4000, height: 3000, name: 'IMG_0001.JPG' },
) => Buffer.concat([...photoFrameHead(meta, WEBP('thumb'), WEBP('preview')), original]);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Store tests: Renzo organizes, Pöl takes part, Sandor is outside; the weekend starts 2027-09-16. */
function setup(t: TestContext) {
  const db = testDatabase(t);
  const dir = tempDir(t, 'hangover-photos-');
  const people = seedPeople(db);
  const files = fileStore(dir);
  const as = (actor: Actor, today = '2027-09-16', now = NOW) =>
    contextFor(db, actor, { files, today, now });
  const id = seedWeekend(as(people.admin), people, {
    dates: { startsOn: '2027-09-16', endsOn: '2027-09-19' },
    destination: 'Porto',
  });
  return { db, dir, people, as, id };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? error.statusCode : error;
  }
  return 'ok';
};

test('F8.1 a participant adds a photo, everybody in the weekend sees it, outsiders do not', (t) => {
  const { people, as, id } = setup(t);
  const original = JPEG('original bytes');
  const result = putPhoto(as(people.participant), id, frame(original));
  assert.equal(result.photos.length, 1);
  const photo = result.photos[0]!;
  assert.equal(photo.personId, people.participant.personId);
  assert.equal(photo.type, 'image/jpeg');
  assert.equal(photo.sha256, sha(original), 'the original is kept as it came');
  assert.equal(photo.size, original.length);
  assert.deepEqual([photo.width, photo.height, photo.name], [4000, 3000, 'IMG_0001.JPG']);
  assert.equal(getPhotos(as(people.organizer), id).photos.length, 1);
  assert.equal(
    code(() => getPhotos(as(people.outsider), id)),
    404,
  );
  assert.equal(
    code(() => putPhoto(as(people.outsider), id, frame(original))),
    404,
  );
  assert.equal(readPhoto(as(people.organizer), id, photo.id, 'thumb').type, 'image/webp');
});

test('F8.1 HEIC goes up unchanged', (t) => {
  const { people, as, id } = setup(t);
  const heic = Buffer.from([
    0,
    0,
    0,
    24,
    ...Buffer.from('ftypheic'),
    0,
    0,
    0,
    0,
    ...Buffer.from('mif1heic'),
    9,
    9,
  ]);
  const photo = putPhoto(as(people.participant), id, frame(heic)).photos[0]!;
  assert.equal(photo.type, 'image/heic');
  assert.equal(
    sha(readFileSync(readPhoto(as(people.participant), id, photo.id, 'original').file)),
    sha(heic),
  );
});

test('F8.2 a video or a damaged upload is refused with a reason', (t) => {
  const { people, as, id } = setup(t);
  const refused = (body: Buffer) => {
    try {
      putPhoto(as(people.participant), id, body);
    } catch (error) {
      assert.ok(error instanceof AppError);
      return `${error.statusCode} ${error.message}`;
    }
    return 'ok';
  };
  assert.match(refused(frame(MP4)), /^400 Only photos.*no videos/);
  assert.match(refused(frame(Buffer.alloc(0))), /^400 The file is empty/);
  assert.match(refused(Buffer.from('nonsense')), /^400 The upload is incomplete/);
  assert.match(refused(frame(JPEG('x'), { width: 0, height: 5 })), /^400 Width and height/);
  const badPreview = Buffer.concat([
    ...photoFrameHead({ width: 1, height: 1 }, Buffer.from('not an image'), WEBP('p')),
    JPEG('x'),
  ]);
  assert.match(refused(badPreview), /^400 The previews/);
  assert.equal(getPhotos(as(people.participant), id).photos.length, 0);
});

test('F8.3 the original comes back with the checksum it went up with', (t) => {
  const { people, as, id } = setup(t);
  const original = JPEG(`big ${'x'.repeat(100_000)}`);
  const photo = putPhoto(as(people.participant), id, frame(original)).photos[0]!;
  const file = readPhoto(as(people.organizer), id, photo.id, 'original');
  assert.equal(sha(readFileSync(file.file)), sha(original));
  assert.equal(file.size, original.length);
  assert.equal(file.type, 'image/jpeg');
  assert.equal(file.name, 'IMG_0001.JPG');
});

test('F8.5 photos are refused before the first day, taken from it on and in the archive', (t) => {
  const { people, as, id } = setup(t);
  const body = frame(JPEG('a'));
  assert.equal(
    code(() => putPhoto(as(people.participant, '2027-09-15'), id, body)),
    409,
  );
  assert.equal(
    code(() => putPhoto(as(people.participant, '2027-09-16'), id, body)),
    'ok',
  );
  assert.equal(
    code(() => putPhoto(as(people.participant, '2027-09-18'), id, body)),
    'ok',
  );
  // After the end the weekend is in settlement; closing moves it to the archive.
  closeWeekend(as(people.organizer, '2027-09-25'), id);
  assert.equal(
    code(() => putPhoto(as(people.participant, '2027-09-26'), id, body)),
    'ok',
  );
  assert.equal(getPhotos(as(people.participant), id).photos.length, 3);
});

test('F8.5 a weekend without dates takes no photos', (t) => {
  const { people, as } = setup(t);
  const undated = createWeekend(as(people.admin), {
    title: 'Ohne Datum',
    startsOn: null,
    endsOn: null,
    destination: null,
    participants: [{ personId: people.participant.personId, role: 'participant' }],
  });
  assert.equal(
    code(() => putPhoto(as(people.participant), undated.id, frame(JPEG('a')))),
    409,
  );
});

test('F8.6 everybody deletes own photos, only organizers those of others', (t) => {
  const { people, as, id } = setup(t);
  const add = (actor: Actor, text: string) =>
    putPhoto(as(actor), id, frame(JPEG(text))).photos.find((p) => p.sha256 === sha(JPEG(text)))!;
  const mine = add(people.participant, 'mine');
  const hers = add(people.organizer, 'hers');
  assert.equal(
    code(() => deletePhoto(as(people.participant), id, hers.id)),
    403,
  );
  assert.equal(
    code(() => deletePhoto(as(people.outsider), id, mine.id)),
    404,
  );
  assert.equal(deletePhoto(as(people.participant), id, mine.id).photos.length, 1);
  assert.equal(deletePhoto(as(people.organizer), id, hers.id).photos.length, 0);
  assert.equal(
    code(() => deletePhoto(as(people.organizer), id, hers.id)),
    404,
  );
  const theirs = add(people.participant, 'again');
  assert.equal(
    deletePhoto(as(people.organizer), id, theirs.id).photos.length,
    0,
    'organizers delete all',
  );
});

test('F8.2 the API names the reason and field of a refused photo, F8.1 F11.1 the endpoints work through the API and are described in /api/docs', async (t) => {
  const db = testDatabase(t);
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-photos-api-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = await buildApp({
    version: '1.0.0',
    db,
    baseUrl: 'https://hangover.test',
    timeZone: 'Europe/Zurich',
    filesDir: dir,
  });
  t.after(() => app.close());
  const session = await app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token: bootstrapAdmin(db, new Date())! },
  });
  const cookie = String(session.headers['set-cookie']).split(';')[0]!;
  const organizer = (
    await app.inject({
      method: 'POST',
      url: '/api/persons',
      headers: { cookie },
      payload: { name: 'Renzo' },
    })
  ).json();
  const today = localDate(days(0, new Date()), 'Europe/Zurich');
  const weekend = (
    await app.inject({
      method: 'POST',
      url: '/api/weekends',
      headers: { cookie },
      payload: {
        title: 'Heute',
        startsOn: today,
        endsOn: today,
        participants: [{ personId: organizer.person.id, role: 'organizer' }],
      },
    })
  ).json();
  const base = `/api/weekends/${weekend.id}/photos`;
  const original = JPEG('through the api');
  const post = (body: Buffer, type = 'application/x-hangover-photo') =>
    app.inject({
      method: 'POST',
      url: base,
      headers: { cookie, 'content-type': type },
      payload: body,
    });

  const created = await post(frame(original));
  assert.equal(created.statusCode, 201);
  const photo = created.json().photos[0];
  assert.equal(photo.sha256, sha(original));

  const download = await app.inject({
    method: 'GET',
    url: `${base}/${photo.id}/original`,
    headers: { cookie },
  });
  assert.equal(sha(download.rawPayload), sha(original));
  assert.match(
    String(download.headers['content-disposition']),
    /^attachment; filename="IMG_0001\.JPG"/,
  );
  assert.equal(download.headers['content-type'], 'image/jpeg');
  assert.equal(download.headers['content-length'], String(original.length));
  assert.equal(download.headers['cache-control'], 'private, no-store');
  const preview = await app.inject({
    method: 'GET',
    url: `${base}/${photo.id}/preview`,
    headers: { cookie },
  });
  assert.equal(preview.headers['content-type'], 'image/webp');
  assert.equal(preview.headers['content-disposition'], undefined);
  assert.equal(
    (await app.inject({ method: 'GET', url: `${base}/${photo.id}/other`, headers: { cookie } }))
      .statusCode,
    400,
  );
  assert.equal(
    (await app.inject({ method: 'GET', url: `${base}/${photo.id}/original` })).statusCode,
    401,
  );
  // F8.2: a refusal names the reason and the field for the caller, and nothing else.
  const video = await post(frame(MP4));
  assert.equal(video.statusCode, 400);
  assert.deepEqual(video.json(), { error: 'validation', reason: 'not_a_photo', field: 'original' });
  const empty = await post(frame(Buffer.alloc(0)));
  assert.deepEqual(empty.json(), { error: 'validation', reason: 'empty', field: 'original' });
  const json = await post(Buffer.from('{}'), 'application/json');
  assert.equal(json.statusCode, 400);
  assert.deepEqual(json.json(), {
    error: 'validation',
    reason: 'wrong_content_type',
    field: 'body',
  });
  assert.equal((await post(Buffer.from('x'), 'image/jpeg')).statusCode, 415, 'only the frame type');

  const docs = JSON.stringify(
    (await app.inject({ method: 'GET', url: '/api/docs', headers: { cookie } })).json(),
  );
  assert.ok(
    docs.includes('/weekends/{weekendId}/photos/{photoId}/{variant}'),
    'described in /api/docs',
  );
  const deleted = await app.inject({
    method: 'DELETE',
    url: `${base}/${photo.id}`,
    headers: { cookie },
  });
  assert.deepEqual(deleted.json(), { photos: [] });
});

test('N10, F8.3: a 30 MB original streams with checksum, type, length and name, without its size in memory, while other requests answer', async (t) => {
  const { db, dir, people, as, id } = setup(t);
  const size = 30 * 1024 * 1024;
  const original = Buffer.alloc(size, 7);
  original.set([0xff, 0xd8, 0xff, 0xe0]);
  const body = frame(original, { width: 8000, height: 6000, name: 'Grösse.JPG' });
  const photo = putPhoto(as(people.participant), id, body).photos[0]!;
  // The route gets the path of the original, never its bytes: reading it whole is refused here.
  const located = readPhoto(as(people.participant), id, photo.id, 'original');
  assert.equal(located.size, size);
  const wholeRefused = { ...fileStore(dir), read: () => assert.fail('read whole') };
  assert.equal(
    readPhoto(contextFor(db, people.participant, { files: wholeRefused }), id, photo.id, 'original')
      .file,
    located.file,
  );
  const { secret } = createKey(as(people.admin), { name: 'Test', access: 'read' });
  const app = await buildApp({
    version: '1.0.0',
    db,
    baseUrl: 'https://hangover.test',
    timeZone: 'Europe/Zurich',
    filesDir: dir,
  });
  t.after(async () => {
    // fetch keeps its connection alive; without this, closing waits for its timeout.
    app.server.closeAllConnections();
    await app.close();
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const headers = { authorization: `Bearer ${secret}` };

  // Garbage counts until it is collected, so every measurement collects first.
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const inUse = () => {
    gc();
    return process.memoryUsage().arrayBuffers;
  };
  const before = inUse();
  const response = await fetch(`${url}/api/weekends/${id}/photos/${photo.id}/original`, {
    headers,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('content-length'), String(size));
  assert.equal(
    response.headers.get('content-disposition'),
    `attachment; filename="Gr_sse.JPG"; filename*=UTF-8''Gr%C3%B6sse.JPG`,
  );
  const reader = response.body!.getReader();
  const hash = createHash('sha256');
  const first = await reader.read();
  hash.update(first.value!);
  let received = first.value!.length;
  // The download stalls on the side of the device: a file read whole would now sit in memory.
  const other = await fetch(`${url}/api/health`);
  assert.equal(other.status, 200, 'another request answers meanwhile');
  await new Promise((resolve) => setTimeout(resolve, 200));
  const held = inUse() - before;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    hash.update(chunk.value);
    received += chunk.value.length;
  }
  assert.equal(received, size);
  assert.equal(hash.digest('hex'), sha(original));
  // Read whole, the original alone would add 30 MB; a stream holds a few chunks at a time.
  assert.ok(held < 8 * 1024 * 1024, `memory grew by ${held} bytes`);
  assert.equal(body.length > size, true, 'the upload stays referenced, so its memory is no gap');
});

test('F8.2 a photo over 30 MB is refused with a reason, 30 MB itself goes up', (t) => {
  const { people, as, id } = setup(t);
  const sized = (size: number) =>
    Buffer.concat([JPEG('big'), Buffer.alloc(size - JPEG('big').length)]);
  const limit = 30 * 1024 * 1024;
  assert.throws(
    () => putPhoto(as(people.participant), id, frame(sized(limit + 1))),
    (error) =>
      error instanceof AppError &&
      error.statusCode === 400 &&
      error.reason === 'too_large' &&
      /30 MB/.test(error.message),
  );
  assert.equal(getPhotos(as(people.participant), id).photos.length, 0);
  assert.equal(putPhoto(as(people.participant), id, frame(sized(limit))).photos.length, 1);
});
