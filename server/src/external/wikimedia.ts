import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../core/files.ts';
import type { ImageCandidate, ImageSource } from './index.ts';

/** Width in which pictures are loaded and kept (docs/03-arch.md, External services). */
const IMAGE_WIDTH = 1280;
const TIMEOUT_MS = 15_000;
/**
 * Pictures come only from here, originals and scaled versions, their pages only from Commons
 * (docs/03-arch.md, External services).
 */
const IMAGE_ORIGINS = ['https://upload.wikimedia.org/', 'https://thumb.wikimedia.org/'];
const fromWikimedia = (url: string) => IMAGE_ORIGINS.some((origin) => url.startsWith(origin));
const SOURCE_ORIGIN = 'https://commons.wikimedia.org/';
const MAX_TEXT = 200;

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);

/** Reads a body up to `limit` bytes and gives up beyond, before all of it is loaded. */
async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length;
    if (size > limit) {
      await reader!.cancel();
      throw new Error('picture too large');
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

type Json = Record<string, unknown>;
type ImageInfo = {
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  width?: number;
  height?: number;
  mime?: string;
  extmetadata?: Record<string, { value?: unknown }>;
};

const stripHtml = (html: unknown) =>
  typeof html === 'string'
    ? html
        .replace(/<[^>]*>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#0?39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
    : '';

const claimValues = (entity: Json | undefined, property: string): string[] => {
  const claims = (entity?.claims as Record<string, Json[]> | undefined)?.[property] ?? [];
  return claims
    .map((c) => (c.mainsnak as Json | undefined)?.datavalue as Json | undefined)
    .map((v) => v?.value)
    .filter((v): v is string => typeof v === 'string');
};

/**
 * Wikimedia (docs/03-arch.md, External services): the first Wikidata item for the city with a picture
 * (P18), that picture first, then landscape files of its Commons category (P373).
 */
export function wikimediaImages(userAgent: string, fetchImpl: typeof fetch = fetch): ImageSource {
  const headers = { 'user-agent': userAgent, 'api-user-agent': userAgent };

  async function api(host: string, params: Record<string, string>): Promise<Json> {
    const url = new URL(`https://${host}/w/api.php`);
    for (const [key, value] of Object.entries({ ...params, format: 'json', formatversion: '2' })) {
      url.searchParams.set(key, value);
    }
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${host} answered ${response.status}`);
    return (await response.json()) as Json;
  }

  async function imageInfos(params: Record<string, string>): Promise<[string, ImageInfo][]> {
    const data = await api('commons.wikimedia.org', {
      action: 'query',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(IMAGE_WIDTH),
      iiextmetadatafilter: 'Artist|LicenseShortName',
      ...params,
    });
    const pages = ((data.query as Json | undefined)?.pages as Json[] | undefined) ?? [];
    return pages
      .map((page): [string, ImageInfo] => [
        String(page.title ?? ''),
        ((page.imageinfo as ImageInfo[] | undefined) ?? [])[0] ?? {},
      ])
      .filter(([, info]) => info.mime && (IMAGE_TYPES as readonly string[]).includes(info.mime));
  }

  const candidateOf = ([title, info]: [string, ImageInfo]): ImageCandidate => {
    const url = info.thumburl ?? info.url ?? '';
    const source = info.descriptionurl ?? '';
    return {
      url: fromWikimedia(url) ? url : '',
      title: clip(title.replace(/^File:/, '').replace(/\.[a-z]+$/i, '')),
      author: clip(stripHtml(info.extmetadata?.Artist?.value) || 'unbekannt'),
      license: clip(stripHtml(info.extmetadata?.LicenseShortName?.value)),
      sourceUrl: source.startsWith(SOURCE_ORIGIN) && source.length <= 2000 ? source : null,
    };
  };

  return {
    async suggest(city, _country, limit) {
      const search = await api('www.wikidata.org', {
        action: 'wbsearchentities',
        search: city,
        language: 'de',
        uselang: 'de',
        type: 'item',
        limit: '7',
      });
      const ids = ((search.search as Json[] | undefined) ?? []).map((s) => String(s.id));
      if (!ids.length) return [];
      const entities = await api('www.wikidata.org', {
        action: 'wbgetentities',
        ids: ids.join('|'),
        props: 'claims',
      });
      const byId = (entities.entities as Record<string, Json> | undefined) ?? {};
      const entity = ids.map((id) => byId[id]).find((e) => claimValues(e, 'P18').length);
      if (!entity) return [];
      const [main] = claimValues(entity, 'P18');
      const [category] = claimValues(entity, 'P373');
      const found = await imageInfos({ titles: `File:${main}` });
      if (category) {
        const members = await imageInfos({
          generator: 'categorymembers',
          gcmtitle: `Category:${category}`,
          gcmtype: 'file',
          gcmlimit: '40',
        });
        found.push(
          ...members.filter(
            ([title, info]) =>
              title !== found[0]?.[0] &&
              (info.width ?? 0) >= IMAGE_WIDTH &&
              (info.width ?? 0) > (info.height ?? 0) * 1.2,
          ),
        );
      }
      return found
        .slice(0, limit)
        .map(candidateOf)
        .filter((c) => c.url);
    },

    async file(name) {
      const [found] = await imageInfos({ titles: `File:${name}` });
      const candidate = found ? candidateOf(found) : null;
      return candidate?.url ? candidate : null;
    },

    async fetch(candidate) {
      if (!fromWikimedia(candidate.url)) throw new Error('picture not from Wikimedia');
      const response = await fetchImpl(candidate.url, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim();
      if (!response.ok || !(IMAGE_TYPES as readonly string[]).includes(type)) {
        throw new Error(`picture not loaded: ${response.status} ${type}`);
      }
      if (Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
        throw new Error('picture too large');
      }
      return { bytes: await readLimited(response, MAX_IMAGE_BYTES), type };
    },
  };
}
