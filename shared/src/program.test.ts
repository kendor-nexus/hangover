import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayOf, timeOf, zonedToUtc } from './dates.ts';
import {
  dueDocuments,
  missingDocuments,
  programDays,
  programItemInputSchema,
  sniffDocumentType,
  type ProgramDocument,
  type ProgramItem,
  type ProgramOverview,
} from './program.ts';

const item = (over: Partial<ProgramItem> & { id: string }): ProgramItem => ({
  kind: 'excursion',
  title: over.id,
  startsAt: '2027-09-16T08:00:00.000Z',
  endsAt: null,
  timeZone: 'Europe/Zurich',
  place: null,
  flightNo: null,
  bookingNo: null,
  cost: null,
  note: null,
  attendees: [],
  ...over,
});

const document = (
  over: Partial<ProgramDocument> & { id: string; itemId: string },
): ProgramDocument => ({
  personId: 'anna',
  title: 'Bordkarte',
  type: 'application/pdf',
  sha256: 'a'.repeat(64),
  size: 10,
  updatedAt: '2027-09-01T00:00:00.000Z',
  ...over,
});

describe('time zone of the place (F6.2)', () => {
  it('reads day and time in the zone of the place, not in UTC', () => {
    // 22:30 UTC on the 16th is 00:30 on the 17th in Zurich (summer time) but 23:30 in Lisbon.
    assert.equal(dayOf('2027-09-16T22:30:00.000Z', 'Europe/Zurich'), '2027-09-17');
    assert.equal(timeOf('2027-09-16T22:30:00.000Z', 'Europe/Zurich'), '00:30');
    assert.equal(dayOf('2027-09-16T22:30:00.000Z', 'Europe/Lisbon'), '2027-09-16');
    assert.equal(timeOf('2027-09-16T22:30:00.000Z', 'Europe/Lisbon'), '23:30');
  });

  it('F6.2: turns the clock of a zone into UTC, summer and winter', () => {
    assert.equal(zonedToUtc('2027-09-16', '10:20', 'Europe/Zurich'), '2027-09-16T08:20:00.000Z');
    assert.equal(zonedToUtc('2027-01-16', '10:20', 'Europe/Zurich'), '2027-01-16T09:20:00.000Z');
    assert.equal(zonedToUtc('2027-09-16', '10:20', 'Europe/Lisbon'), '2027-09-16T09:20:00.000Z');
    assert.equal(zonedToUtc('2027-09-16', '00:00', 'America/New_York'), '2027-09-16T04:00:00.000Z');
  });

  it('F6.2: keeps a time across the change to winter time', () => {
    // Clocks in Zurich go back on 31 October 2027, 03:00 to 02:00.
    assert.equal(zonedToUtc('2027-10-30', '12:00', 'Europe/Zurich'), '2027-10-30T10:00:00.000Z');
    assert.equal(zonedToUtc('2027-10-31', '12:00', 'Europe/Zurich'), '2027-10-31T11:00:00.000Z');
  });
});

describe('days of the program (F6.2)', () => {
  it('orders entries by day and time and puts a hotel on arrival and departure', () => {
    const days = programDays([
      item({ id: 'dinner', startsAt: '2027-09-16T18:00:00.000Z' }),
      item({
        id: 'hotel',
        kind: 'hotel',
        startsAt: '2027-09-16T13:00:00.000Z',
        endsAt: '2027-09-19T09:00:00.000Z',
      }),
      item({ id: 'flight', kind: 'flight', startsAt: '2027-09-16T08:20:00.000Z' }),
    ]);
    assert.deepEqual(
      days.map((d) => [d.day, d.entries.map((e) => `${e.item.id}:${e.edge}`)]),
      [
        ['2027-09-16', ['flight:start', 'hotel:start', 'dinner:start']],
        ['2027-09-19', ['hotel:end']],
      ],
    );
  });

  it('F6.2: puts an entry after midnight of Zurich on the next day', () => {
    const days = programDays([item({ id: 'club', startsAt: '2027-09-16T22:30:00.000Z' })]);
    assert.equal(days[0]!.day, '2027-09-17');
  });

  it('F6.2: shows a hotel without end once', () => {
    const days = programDays([item({ id: 'hotel', kind: 'hotel' })]);
    assert.equal(days.flatMap((d) => d.entries).length, 1);
  });
});

describe('documents due (F6.8)', () => {
  const program = (items: ProgramItem[], documents: ProgramDocument[]): ProgramOverview => ({
    items,
    documents,
    missing: [],
  });
  const flight = item({ id: 'f', kind: 'flight', startsAt: '2027-09-16T08:20:00.000Z' });
  const mine = document({ id: 'd1', itemId: 'f' });

  it('F6.8: is due from the day before, local midnight of the place', () => {
    const p = program([flight], [mine]);
    // The day before is the 15th; Zurich midnight is 22:00 UTC on the 14th.
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-14T21:59:00.000Z')).length, 0);
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-14T22:00:00.000Z')).length, 1);
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-16T20:00:00.000Z')).length, 1);
  });

  it('F6.8: is no longer due after the last day', () => {
    const p = program([flight], [mine]);
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-16T21:59:00.000Z')).length, 1);
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-16T22:00:00.000Z')).length, 0);
  });

  it('F6.8: lasts until the departure day of a hotel', () => {
    const hotel = item({
      id: 'h',
      kind: 'hotel',
      startsAt: '2027-09-16T13:00:00.000Z',
      endsAt: '2027-09-19T09:00:00.000Z',
    });
    const p = program([hotel], [document({ id: 'd2', itemId: 'h' })]);
    assert.equal(dueDocuments(p, 'anna', new Date('2027-09-18T12:00:00.000Z')).length, 1);
  });

  it('F6.8: orders several by time and ignores documents of others, for all and excursions left', () => {
    const early = item({ id: 'e', kind: 'flight', startsAt: '2027-09-16T06:00:00.000Z' });
    const dinner = item({ id: 'x', startsAt: '2027-09-16T18:00:00.000Z', attendees: ['anna'] });
    const left = item({ id: 'y', startsAt: '2027-09-16T19:00:00.000Z', attendees: [] });
    const p = program(
      [dinner, flight, early, left],
      [
        document({ id: 'd-x', itemId: 'x' }),
        mine,
        document({ id: 'd-e', itemId: 'e' }),
        document({ id: 'd-y', itemId: 'y' }),
        document({ id: 'd-other', itemId: 'f', personId: 'ben' }),
        document({ id: 'd-all', itemId: 'f', personId: null }),
      ],
    );
    const ids = dueDocuments(p, 'anna', new Date('2027-09-15T10:00:00.000Z')).map(
      (d) => d.document.id,
    );
    assert.deepEqual(ids, ['d-e', 'd1', 'd-x']);
  });
});

describe('missing documents (F6.11)', () => {
  const documents = [{ itemId: 'x', personId: 'anna' }];
  it('names the signed-up persons for an excursion and the confirmed for the rest', () => {
    const items = [
      item({ id: 'x', attendees: ['anna', 'ben'] }),
      item({ id: 'f', kind: 'flight' }),
      item({ id: 'h', kind: 'hotel' }),
    ];
    assert.deepEqual(missingDocuments(items, documents, ['anna', 'ben', 'cleo']), [
      { itemId: 'x', personIds: ['ben'] },
      { itemId: 'f', personIds: ['anna', 'ben', 'cleo'] },
      { itemId: 'h', personIds: ['anna', 'ben', 'cleo'] },
    ]);
  });

  it('F6.11: lists nothing once everybody has one', () => {
    const items = [item({ id: 'x', attendees: ['anna'] })];
    assert.deepEqual(missingDocuments(items, documents, ['anna']), []);
  });
});

describe('item input and files', () => {
  it('refuses an end before the start and an unknown time zone', () => {
    const base = { kind: 'flight', title: 'Flug', startsAt: '2027-09-16T08:20:00.000Z' };
    assert.equal(programItemInputSchema.safeParse(base).success, true);
    assert.equal(
      programItemInputSchema.safeParse({ ...base, endsAt: '2027-09-16T08:00:00.000Z' }).success,
      false,
    );
    assert.equal(
      programItemInputSchema.safeParse({ ...base, timeZone: 'Mars/Base' }).success,
      false,
    );
    assert.equal(programItemInputSchema.parse(base).timeZone, 'Europe/Zurich');
  });

  it('F6.3 F8.2: knows the allowed files by their first bytes', () => {
    const bytes = (...values: number[]) => new Uint8Array(values);
    assert.equal(sniffDocumentType(new TextEncoder().encode('%PDF-1.4\n')), 'application/pdf');
    assert.equal(sniffDocumentType(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
    assert.equal(
      sniffDocumentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)),
      'image/png',
    );
    assert.equal(sniffDocumentType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
    assert.equal(sniffDocumentType(new TextEncoder().encode('GIF89a')), null);
    assert.equal(sniffDocumentType(new TextEncoder().encode('<html><script>')), null);
  });
});
