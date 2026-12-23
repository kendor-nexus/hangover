import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from '../../core/errors.ts';
import { rejects } from '../../core/test-support.ts';
import { getWeekend, updateWeekend } from '../../core/weekends.ts';
import { solidPng } from '../../external/fake-images.ts';
import { fakeExternal, type ImageSource } from '../../external/index.ts';
import { enterDestination, startRound } from './rounds.ts';
import { chooseImage, readImage, searchImages, uploadImage } from './images.ts';
import {
  deleteDestination,
  discardPreview,
  setPreview,
  takeShortlist,
  updateDestination,
} from './shortlist.ts';
import { firstDestinations, referenceShortlist, setup } from './testing.ts';
import { findingOf, progress } from './view.ts';

test('F4.1 takes the reference shortlist and moves the weekend into the destination step', (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  setPreview(organizer, weekendId, referenceShortlist());
  assert.equal(getWeekend(organizer, weekendId).state, 'responses');
  assert.equal(findingOf(organizer, weekendId).preview?.length, 35);

  const taken = takeShortlist(organizer, weekendId, false);
  assert.equal(taken.stage, 'shortlist');
  assert.equal(taken.preview, null);
  assert.deepEqual(
    taken.shortlist.slice(0, 3).map((d) => d.city),
    ['Budapest', 'Prag', 'Belgrad'],
  );
  assert.equal(getWeekend(organizer, weekendId).state, 'destination');
  // F2.5: until the preliminary round starts the organizers are missing.
  assert.deepEqual(progress(organizer.db, weekendId).missing?.destination, [
    people.organizer.personId,
  ]);
});

test('F4.1 a new shortlist replaces the old one until a round starts, then only single ones change', (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  setPreview(organizer, weekendId, firstDestinations(3));
  takeShortlist(organizer, weekendId, false);
  setPreview(organizer, weekendId, firstDestinations(5).slice(3));
  const replaced = takeShortlist(organizer, weekendId, true);
  assert.deepEqual(
    replaced.shortlist.map((d) => d.city),
    ['Sofia', 'Bukarest'],
  );
  assert.equal(replaced.stage, 'round');
  rejects(() => setPreview(organizer, weekendId, firstDestinations(2)), 409, 'no new preview');
  const [sofia] = replaced.shortlist;
  updateDestination(organizer, weekendId, sofia!.id, { ...sofia!, summary: 'Neu geschrieben.' });
  assert.equal(findingOf(organizer, weekendId).shortlist[0]!.summary, 'Neu geschrieben.');
  rejects(() => deleteDestination(organizer, weekendId, sofia!.id), 409, 'part of a round');
});

test('F4.10 the preview belongs to the organizers and every attribute changes before taking it', (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  const participant = as(people.participant);
  const [first] = setPreview(organizer, weekendId, firstDestinations(3));
  assert.equal(findingOf(participant, weekendId).preview, null);
  assert.equal(findingOf(as(people.admin), weekendId).preview?.length, 3);
  rejects(() => setPreview(participant, weekendId, firstDestinations(1)), 403, 'participant');
  rejects(() => takeShortlist(participant, weekendId, false), 403, 'participant takes');
  rejects(() => setPreview(as(people.outsider), weekendId, firstDestinations(1)), 404, 'outsider');

  const [budapest] = firstDestinations(1);
  const changed = {
    ...budapest!,
    character: 'Thermalbäder',
    flight: { ...budapest!.flight, hours: 2, airlines: ['SWISS'] },
    costs: { ...budapest!.costs, totalMax: 999 },
    dayTrips: [],
    events: 'Weinfest',
  };
  rejects(
    () => updateDestination(participant, weekendId, first!, changed),
    403,
    'participant edits',
  );
  assert.equal(updateDestination(organizer, weekendId, first!, changed), false);
  discardPreview(organizer, weekendId);
  assert.equal(findingOf(organizer, weekendId).preview, null);

  const ids = setPreview(organizer, weekendId, [changed, ...firstDestinations(3).slice(1)]);
  const removed = deleteDestination(organizer, weekendId, ids[1]!).preview;
  assert.equal(removed?.length, 2);
  const view = removed!.find((d) => d.id === ids[0])!;
  assert.equal(view.character, 'Thermalbäder');
  assert.deepEqual(view.flight.airlines, ['SWISS']);
  assert.equal(view.costs.totalMax, 999);
  assert.equal(view.events, 'Weinfest');
  const taken = takeShortlist(organizer, weekendId, false).shortlist;
  assert.equal(taken.length, 2);
  deleteDestination(organizer, weekendId, taken[1]!.id);
  assert.equal(findingOf(organizer, weekendId).shortlist.length, 1);
});

test('F4.12 suggests pictures with credit, the first chosen, another or an own one choosable', async (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  const participant = as(people.participant);
  const ids = setPreview(organizer, weekendId, firstDestinations(2));
  assert.equal(findingOf(organizer, weekendId).preview![0]!.imagesPending, true);
  await searchImages(organizer, weekendId, ids);

  const [budapest] = findingOf(organizer, weekendId).preview!;
  assert.equal(budapest!.imagesPending, false);
  assert.equal(budapest!.images.length, 3);
  assert.deepEqual(
    budapest!.images.map((i) => [i.title, i.author, i.license, i.source, i.chosen]),
    [
      ['Budapest 1', 'Fake-Fotograf', 'CC BY-SA 4.0', 'wikimedia', true],
      ['Budapest 2', 'Fake-Fotograf', 'CC BY-SA 4.0', 'wikimedia', false],
      ['Budapest 3', 'Fake-Fotograf', 'CC BY-SA 4.0', 'wikimedia', false],
    ],
  );
  const second = budapest!.images[1]!;
  const chosen = chooseImage(organizer, weekendId, budapest!.id, second.id).preview![0]!;
  assert.deepEqual(
    chosen.images.map((i) => i.chosen),
    [false, true, false],
  );
  const picture = readImage(organizer, weekendId, budapest!.id, second.id);
  assert.equal(picture.type, 'image/png');
  // A picture of the preview stays hidden from participants.
  assert.throws(() => readImage(participant, weekendId, budapest!.id, second.id), AppError);

  const own = solidPng(8, 5, [1, 2, 3]);
  const uploaded = uploadImage(organizer, weekendId, budapest!.id, own, 'image/png').preview![0]!;
  const mine = uploaded.images.find((i) => i.chosen)!;
  assert.equal(mine.source, 'own');
  assert.equal(mine.author, 'Renzo');
  assert.equal(uploaded.images.length, 4);
  rejects(
    () => uploadImage(organizer, weekendId, budapest!.id, Buffer.from('<svg/>'), 'image/svg+xml'),
    400,
    'no SVG',
  );
  takeShortlist(organizer, weekendId, false);
  assert.deepEqual(
    readImage(participant, weekendId, budapest!.id, mine.id).bytes,
    Buffer.from(own),
  );
  assert.equal(
    chooseImage(organizer, weekendId, budapest!.id, null).shortlist[0]!.images.some(
      (i) => i.chosen,
    ),
    false,
  );
});

test('F4.12 a new city searches again and keeps the own picture', async (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  const [id] = setPreview(organizer, weekendId, firstDestinations(1));
  await searchImages(organizer, weekendId, [id!]);
  uploadImage(organizer, weekendId, id!, solidPng(4, 4, [9, 9, 9]), 'image/png');
  const [budapest] = firstDestinations(1);
  assert.equal(updateDestination(organizer, weekendId, id!, { ...budapest!, city: 'Pest' }), true);
  const pending = findingOf(organizer, weekendId).preview![0]!;
  assert.equal(pending.imagesPending, true);
  assert.deepEqual(
    pending.images.map((i) => i.source),
    ['own'],
  );
  await searchImages(organizer, weekendId, [id!]);
  const done = findingOf(organizer, weekendId).preview![0]!;
  assert.deepEqual(
    done.images.map((i) => [i.title, i.chosen]),
    [
      ['', true],
      ['Pest 1', false],
      ['Pest 2', false],
      ['Pest 3', false],
    ],
  );
});

test('F4.13 without a found picture or with a failing source the card has none', async (t) => {
  const { as, people, weekendId } = setup(t);
  const skopje = referenceShortlist().at(-1)!;
  assert.equal(skopje.city, 'Skopje');
  const organizer = as(people.organizer);
  const [id] = setPreview(organizer, weekendId, [skopje, ...firstDestinations(1)]);
  await searchImages(organizer, weekendId, [id!]);
  const [found] = findingOf(organizer, weekendId).preview!;
  assert.equal(found!.imagesPending, false);
  assert.deepEqual(found!.images, []);

  const failing: ImageSource = {
    suggest: () => Promise.reject(new Error('offline')),
    file: () => Promise.reject(new Error('offline')),
    fetch: () => Promise.reject(new Error('offline')),
  };
  const broken = as(people.organizer, { external: { ...fakeExternal(), images: failing } });
  const second = findingOf(organizer, weekendId).preview![1]!;
  await searchImages(broken, weekendId, [second.id]);
  const after = findingOf(organizer, weekendId).preview![1]!;
  assert.equal(after.imagesPending, false);
  assert.deepEqual(after.images, []);
});

test('F4.1 take without preview or start without confirmations refuses and changes nothing', (t) => {
  const { as, people, weekendId } = setup(t, { confirmed: false });
  const organizer = as(people.organizer);
  rejects(() => takeShortlist(organizer, weekendId, false), 409, 'no preview');
  setPreview(organizer, weekendId, firstDestinations(2));
  rejects(() => takeShortlist(organizer, weekendId, true), 409, 'nobody confirmed (D1)');
  assert.equal(findingOf(organizer, weekendId).stage, 'empty');
  takeShortlist(organizer, weekendId, false);
  rejects(() => startRound(organizer, weekendId), 409, 'still nobody confirmed');
});

test('F4.1 the destination of the weekend stays: neither deleted nor replaced by a new shortlist', (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  setPreview(organizer, weekendId, firstDestinations(3));
  const [budapest] = takeShortlist(organizer, weekendId, false).shortlist;
  updateWeekend(organizer, weekendId, { settings: { destinationMode: 'external' } });
  enterDestination(organizer, weekendId, { destinationId: budapest!.id });
  rejects(() => deleteDestination(organizer, weekendId, budapest!.id), 409, 'chosen destination');
  updateWeekend(organizer, weekendId, { settings: { destinationMode: 'app' } });
  setPreview(organizer, weekendId, firstDestinations(2));
  rejects(() => takeShortlist(organizer, weekendId, false), 409, 'new shortlist over it');
  assert.equal(getWeekend(organizer, weekendId).destination, 'Budapest');
});

test('F4.12 an own picture is checked by its first bytes and replaces the previous own one', (t) => {
  const { as, people, weekendId } = setup(t);
  const organizer = as(people.organizer);
  const [id] = setPreview(organizer, weekendId, firstDestinations(1));
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  rejects(() => uploadImage(organizer, weekendId, id!, html, 'image/png'), 400, 'HTML as PNG');
  rejects(
    () => uploadImage(organizer, weekendId, id!, solidPng(2, 2, [0, 0, 0]), 'image/jpeg'),
    400,
    'PNG as JPEG',
  );
  uploadImage(organizer, weekendId, id!, solidPng(4, 4, [1, 1, 1]), 'image/png');
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  uploadImage(organizer, weekendId, id!, jpeg, 'image/jpeg');
  const webp = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([4, 0, 0, 0]),
    Buffer.from('WEBPVP8 '),
  ]);
  const last = uploadImage(organizer, weekendId, id!, webp, 'image/webp').preview![0]!;
  const own = last.images.filter((i) => i.source === 'own');
  assert.equal(own.length, 1);
  assert.equal(own[0]!.chosen, true);
  assert.deepEqual(readImage(organizer, weekendId, id!, own[0]!.id).bytes, webp);
});
