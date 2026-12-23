import type { Photo, WeekendModules } from '@hangover/shared';

/** Photos of a stored state; one from before the module existed has none. */
export const photosOf = (modules: WeekendModules | null): Photo[] =>
  (modules as { photos?: WeekendModules['photos'] } | null)?.photos?.photos ?? [];

/** Size of a file for people, with a decimal point (docs/02-spec-ui.html, Design rules). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
