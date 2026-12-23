import { plural } from '@hangover/shared';
import type { photosEn } from './photos.en.ts';

// German (Switzerland) texts of the area «photos», with the keys of the English file.
export const photosDe: typeof photosEn = {
  title: 'Fotos',
  lead: (n) => `${n} ${plural(n, 'Foto', 'Fotos')} im Original`,
  upload: 'Fotos hochladen',
  unknown: 'Unbekannt',
  tile: (index, name) => `Foto ${index} von ${name}`,
  empty: {
    title: 'Noch keine Fotos',
    open: 'Lade die ersten Fotos des Weekends hoch.',
    closed: 'Hochladen ist ab dem ersten Tag des Weekends möglich.',
  },
  viewer: {
    photo: 'Foto',
    title: (index, total) => `Foto ${index} von ${total}`,
    gone: 'Das Foto gibt es nicht mehr.',
    original: 'Original',
    alt: (by) => `Foto von ${by}`,
    info: (by, width, height, size) => `Von ${by}, ${width} × ${height}, ${size}`,
    previous: 'Vorheriges Foto',
    next: 'Nächstes Foto',
    remove: {
      title: 'Foto löschen?',
      text: 'Das Foto verschwindet für alle.',
      done: 'Foto gelöscht',
    },
  },
  progress: {
    incomplete: 'Nicht alles hochgeladen',
    uploaded: (n) => plural(n, '1 Foto hochgeladen', `${n} Fotos hochgeladen`),
    step: (current, total) => `Foto ${current} von ${total}`,
    preparing: 'wird vorbereitet',
  },
  problem: {
    tooEarly: 'Fotos lassen sich erst ab dem ersten Tag hochladen.',
    forbidden: 'Das darfst du nicht.',
    offline: 'Ohne Empfang geht das Hochladen nicht.',
    rejected: 'Die App hat das Foto abgelehnt.',
    stale: 'Eine neue Version der App ist da, bitte die App neu laden.',
    cannotScale: 'Das Foto lässt sich auf diesem Gerät nicht verkleinern.',
  },
  refused: {
    empty: 'Die Datei ist leer.',
    tooBig: 'Das Foto ist grösser als 30 MB.',
    video: 'Videos nimmt die App nicht an, nur Fotos.',
    notPhoto: 'Das ist kein Foto. Möglich sind JPEG, PNG, WebP und HEIC.',
  },
};
