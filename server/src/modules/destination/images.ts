import { can, uuidv7, type DestinationFinding, type DestinationImage } from '@hangover/shared';
import { notFound, validation } from '../../core/errors.ts';
import { IMAGE_TYPES, isImageOf, MAX_IMAGE_BYTES } from '../../core/files.ts';
import { authorize, bumpVersion } from '../../core/weekends.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';
import { destinationRow } from './shortlist.ts';
import { findingOf, type DestinationRow, type DestinationContext } from './view.ts';

// Pictures of the destinations (F4.12, F4.13, F4.23): suggestions of the image source, searched in
// the background, an own picture and pictures of Wikimedia Commons.

/** Suggestions kept per destination (F4.12). */
const IMAGES_PER_DESTINATION = 4;
/** Destinations searched at the same time, to stay polite to Wikimedia. */
const PARALLEL_SEARCHES = 3;

/** Chooses one of the pictures, or none (F4.12, F4.13). */
export function chooseImage(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
  imageId: string | null,
): DestinationFinding {
  authorize(ctx, weekendId, 'destination.manage');
  transaction(ctx.db, () => {
    destinationRow(ctx, weekendId, id);
    if (
      imageId !== null &&
      !getRow(
        ctx.db,
        'SELECT 1 FROM destination_image WHERE id = ? AND destination_id = ?',
        imageId,
        id,
      )
    ) {
      throw notFound('Picture');
    }
    run(ctx.db, 'UPDATE destination_image SET chosen = 0 WHERE destination_id = ?', id);
    if (imageId !== null) {
      run(ctx.db, 'UPDATE destination_image SET chosen = 1 WHERE id = ?', imageId);
    }
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

const nextImagePosition = (db: Database, id: string) =>
  getRow<{ n: number }>(
    db,
    'SELECT COALESCE(MAX(position), 0) + 1 AS n FROM destination_image WHERE destination_id = ?',
    id,
  )!.n;

/** Adds a picture after the others of its destination. */
function insertImage(
  db: Database,
  image: {
    id: string;
    destinationId: string;
    sha256: string;
    source: DestinationImage['source'];
    title: string;
    author: string;
    license: string;
    sourceUrl: string | null;
    chosen: boolean;
  },
): void {
  run(
    db,
    `INSERT INTO destination_image (id, destination_id, file_sha256, source, title, author,
       license, source_url, position, chosen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    image.id,
    image.destinationId,
    image.sha256,
    image.source,
    image.title,
    image.author,
    image.license,
    image.sourceUrl,
    nextImagePosition(db, image.destinationId),
    image.chosen ? 1 : 0,
  );
}

/** Own picture instead of the suggestions, already scaled to 1280 px by the device (F4.12). */
export function uploadImage(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
  bytes: Uint8Array,
  type: string,
): DestinationFinding {
  authorize(ctx, weekendId, 'destination.manage');
  if (!(IMAGE_TYPES as readonly string[]).includes(type) || !isImageOf(bytes, type)) {
    throw validation('not_an_image', 'Only JPEG, PNG or WebP pictures', 'image');
  }
  if (bytes.length > MAX_IMAGE_BYTES) throw validation('too_large', 'Picture too large', 'image');
  destinationRow(ctx, weekendId, id);
  const sha256 = ctx.files.put(ctx.db, bytes, type, ctx.now);
  const name = getRow<{ name: string }>(
    ctx.db,
    'SELECT name FROM person WHERE id = ?',
    ctx.actor.personId,
  )!.name;
  transaction(ctx.db, () => {
    destinationRow(ctx, weekendId, id);
    run(ctx.db, 'UPDATE destination_image SET chosen = 0 WHERE destination_id = ?', id);
    // One own picture per destination: a new one replaces it.
    run(ctx.db, "DELETE FROM destination_image WHERE destination_id = ? AND source = 'own'", id);
    insertImage(ctx.db, {
      id: uuidv7(ctx.now.getTime()),
      destinationId: id,
      sha256,
      source: 'own',
      // Stored without language; the UI names an own picture in its own (docs/03-arch.md).
      title: '',
      author: name,
      license: '',
      sourceUrl: null,
      chosen: true,
    });
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

const COMMONS_FILE_PAGE = 'https://commons.wikimedia.org/wiki/File:';

/** Name of the file of a page on Wikimedia Commons, without «File:»; null for any other address. */
function commonsFileName(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const page = `${parsed.origin}${parsed.pathname}`;
  if (!page.startsWith(COMMONS_FILE_PAGE)) return null;
  try {
    const name = decodeURIComponent(page.slice(COMMONS_FILE_PAGE.length)).replace(/_/g, ' ').trim();
    return name && name.length <= 255 ? name : null;
  } catch {
    return null;
  }
}

/**
 * A picture of Wikimedia Commons by the page of its file, loaded like a suggestion with its credit
 * and chosen (F4.23). A picture of the destination with the same page is only chosen.
 */
export async function addCommonsImage(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
  url: string,
): Promise<DestinationFinding> {
  authorize(ctx, weekendId, 'destination.manage');
  destinationRow(ctx, weekendId, id);
  const name = commonsFileName(url);
  if (!name) throw validation('invalid', 'Only pages of files on Wikimedia Commons', 'url');
  const unknown = () => validation('not_an_image', 'File unknown or not loadable', 'url');
  const candidate = await ctx.external.images.file(name).catch(() => null);
  if (!candidate) throw unknown();
  const known = (source: string | null) =>
    source === null
      ? undefined
      : getRow<{ id: string }>(
          ctx.db,
          'SELECT id FROM destination_image WHERE destination_id = ? AND source_url = ?',
          id,
          source,
        );
  const existing = known(candidate.sourceUrl);
  if (existing) return chooseImage(ctx, weekendId, id, existing.id);
  const image = await ctx.external.images.fetch(candidate).catch(() => null);
  if (!image) throw unknown();
  const sha256 = ctx.files.put(ctx.db, image.bytes, image.type, ctx.now);
  transaction(ctx.db, () => {
    destinationRow(ctx, weekendId, id);
    run(ctx.db, 'UPDATE destination_image SET chosen = 0 WHERE destination_id = ?', id);
    const again = known(candidate.sourceUrl);
    if (again) {
      run(ctx.db, 'UPDATE destination_image SET chosen = 1 WHERE id = ?', again.id);
    } else {
      insertImage(ctx.db, {
        id: uuidv7(ctx.now.getTime()),
        destinationId: id,
        sha256,
        source: 'wikimedia',
        title: candidate.title,
        author: candidate.author,
        license: candidate.license,
        sourceUrl: candidate.sourceUrl,
        chosen: true,
      });
    }
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

/** Picture of a destination; one in the preview only for those who manage the shortlist. */
export function readImage(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
  imageId: string,
): { bytes: Buffer; type: string } {
  const role = authorize(ctx, weekendId, 'weekend.read');
  const row = destinationRow(ctx, weekendId, id);
  if (
    row.status === 'preview' &&
    !can(ctx.actor, 'destination.manage', role, ctx.viaKey ?? false)
  ) {
    throw notFound('Destination');
  }
  const image = getRow<{ file_sha256: string }>(
    ctx.db,
    'SELECT file_sha256 FROM destination_image WHERE id = ? AND destination_id = ?',
    imageId,
    id,
  );
  if (!image) throw notFound('Picture');
  return ctx.files.read(ctx.db, image.file_sha256);
}

/**
 * Looks for pictures of destinations whose search is pending (F4.12): suggestions of the image
 * source, loaded and kept in the data folder, the first one chosen unless one is chosen already.
 * Nothing found or a failing source leaves the destination without a picture (F4.13).
 */
export async function searchImages(
  ctx: SearchEnv,
  weekendId: string,
  ids: readonly string[],
): Promise<void> {
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      await searchOne(ctx, weekendId, id);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_SEARCHES }, worker));
}

async function searchOne(ctx: SearchEnv, weekendId: string, id: string): Promise<void> {
  const row = getRow<DestinationRow>(ctx.db, 'SELECT * FROM destination WHERE id = ?', id);
  if (!row || row.images_pending !== 1) return;
  const found: {
    sha256: string;
    title: string;
    author: string;
    license: string;
    url: string | null;
  }[] = [];
  try {
    const candidates = await ctx.external.images.suggest(
      row.city,
      row.country,
      IMAGES_PER_DESTINATION,
    );
    for (const candidate of candidates) {
      try {
        const image = await ctx.external.images.fetch(candidate);
        const sha256 = ctx.files.put(ctx.db, image.bytes, image.type, ctx.now);
        found.push({ sha256, ...candidate, url: candidate.sourceUrl });
      } catch {
        // A picture that does not load is left out; the others still count.
      }
    }
  } catch {
    // The source failed: the card stays without a picture (F4.13).
  }
  transaction(ctx.db, () => {
    const current = getRow<{ city: string; country: string; images_pending: number }>(
      ctx.db,
      'SELECT city, country, images_pending FROM destination WHERE id = ?',
      id,
    );
    // Deleted, or the city changed meanwhile and a newer search takes over.
    if (!current || current.city !== row.city || current.country !== row.country) return;
    for (const image of found) {
      insertImage(ctx.db, {
        id: uuidv7(ctx.now.getTime()),
        destinationId: id,
        sha256: image.sha256,
        source: 'wikimedia',
        title: image.title,
        author: image.author,
        license: image.license,
        sourceUrl: image.url,
        chosen: false,
      });
    }
    const chosen = getRow(
      ctx.db,
      'SELECT 1 FROM destination_image WHERE destination_id = ? AND chosen = 1',
      id,
    );
    if (!chosen) {
      run(
        ctx.db,
        `UPDATE destination_image SET chosen = 1 WHERE id = (
           SELECT id FROM destination_image WHERE destination_id = ? ORDER BY position, id LIMIT 1)`,
        id,
      );
    }
    run(ctx.db, 'UPDATE destination SET images_pending = 0 WHERE id = ?', id);
    bumpVersion(ctx.db, weekendId);
  });
}

/** What a search needs; requests and the job of the module both have it. */
export type SearchEnv = Pick<DestinationContext, 'db' | 'files' | 'external' | 'now'>;
type Log = { error: (details: object, message: string) => void };

/** Destinations whose search runs in this process, so a second start does not repeat it. */
const searching = new Set<string>();

/** Starts the search in the background; the answer of a request does not wait for it. */
export function startSearch(env: SearchEnv, weekendId: string, ids: readonly string[], log: Log) {
  const fresh = ids.filter((id) => !searching.has(id));
  if (!fresh.length) return;
  for (const id of fresh) searching.add(id);
  void searchImages(env, weekendId, fresh)
    .catch((error: unknown) => log.error({ err: error }, 'picture search failed'))
    .finally(() => fresh.forEach((id) => searching.delete(id)));
}

/** Searches still open after a restart of the server; the job of the module starts them again. */
export function resumeSearches(env: SearchEnv, log: Log): void {
  const rows = allRows<{ weekend_id: string; id: string }>(
    env.db,
    'SELECT weekend_id, id FROM destination WHERE images_pending = 1 ORDER BY weekend_id, position',
  );
  for (const [weekendId, group] of Map.groupBy(rows, (row) => row.weekend_id)) {
    const ids = group.map((row) => row.id);
    startSearch(env, weekendId, ids, log);
  }
}
