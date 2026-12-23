import type { syncEn } from './sync.en.ts';

// German (Switzerland) texts of the area «sync», with the keys of the English file.
export const syncDe: typeof syncEn = {
  reasons: {
    weekendClosed: 'Das Weekend ist inzwischen abgeschlossen.',
    expenseDeleted: 'Die Ausgabe wurde inzwischen gelöscht.',
    paymentDeleted: 'Die Zahlung wurde inzwischen gelöscht.',
    settlementChanged: 'Der Ausgleich hat sich inzwischen geändert.',
    notParticipant: 'Eine beteiligte Person ist nicht mehr im Weekend.',
    forbidden: 'Dafür fehlt die Berechtigung.',
    gone: 'Der Eintrag ist auf dem Server nicht mehr vorhanden.',
    conflict: 'Der Eintrag passt nicht mehr zum Stand des Servers.',
    rejected: 'Der Server hat die Angaben nicht angenommen.',
  },
};
