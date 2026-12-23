import { DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, type ProgramOverview } from '@hangover/shared';
import { api } from '../../api.ts';
import { texts } from '../../i18n/index.tsx';

/** What is wrong with a file before it goes up, or null. */
export function checkFile(file: File): string | null {
  const t = texts().program.upload;
  if (!(DOCUMENT_TYPES as readonly string[]).includes(file.type)) {
    return t.onlyTypes;
  }
  if (file.size === 0) return t.empty;
  if (file.size > MAX_DOCUMENT_BYTES) return t.tooBig;
  return null;
}

/** Sends a file as document of an item, for all or for one person (F6.3, F6.6). */
export function uploadDocument(
  weekendId: string,
  itemId: string,
  file: File,
  title: string,
  personId?: string,
): Promise<ProgramOverview> {
  const query = new URLSearchParams({ title, ...(personId ? { personId } : {}) });
  return api<ProgramOverview>(
    'POST',
    `/api/weekends/${weekendId}/program/items/${itemId}/documents?${query}`,
    file,
  );
}
