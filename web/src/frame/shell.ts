import { createContext, useContext, type ReactNode } from 'react';
import type {
  Actor,
  MutationPayloadInput,
  MutationType,
  Person,
  PersonListItem,
  WeekendDetail,
  WeekendModules,
  WeekendSummary,
  ExpensePrefill,
} from '@hangover/shared';
import type { Queued } from '../sync/local.ts';

/** State of the signed-in app that every page and dialog of the frame reads. */
export type Shell = {
  me: Person;
  actor: Actor;
  /** All persons; devices and invitation only for the administrator. */
  persons: PersonListItem[];
  initials: Map<string, string>;
  weekends: WeekendSummary[];
  /** Weekend shown, chosen or picked on opening (F2.9, F2.10). */
  current: WeekendSummary | null;
  /** Details of `current` from the local state, null until it is on the device. */
  detail: WeekendDetail | null;
  /** Parts of the modules of `current`, with the effect of the orders still in the queue. */
  modules: WeekendModules | null;
  /** Orders of `current` the server does not have yet (F10.2, F10.3). */
  pending: readonly Queued[];
  /** The server answers; without it, entries wait in the queue. */
  online: boolean;
  /** Saves a change of `current` through the queue (docs/03-arch.md, Sync). */
  /** Puts an order into the queue; `baseVersion` is the version a form was opened on (F10.10). */
  save: <T extends MutationType>(
    type: T,
    payload: MutationPayloadInput<T>,
    baseVersion?: number,
  ) => void;
  today: string;
  version: string;
  theme: 'light' | 'dark';
  refresh: () => void;
  select: (weekendId: string) => void;
  openDialog: (dialog: ReactNode) => void;
  /** Opens the form of a new expense, prefilled for an excursion (F6.5). */
  newExpense: (prefill: ExpensePrefill) => void;
  closeDialog: () => void;
  toast: (text: string) => void;
  toggleTheme: () => void;
  /** Switches between English and German on this device (F12.2). */
  toggleLanguage: () => void;
  signOut: () => void;
};

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('useShell outside of the shell');
  return shell;
}

/** Initials of a name; its first letter where the weekend has none for it, such as a former guest. */
export function initialsFor(shell: Pick<Shell, 'initials'>, name: string): string {
  return shell.initials.get(name) ?? name.slice(0, 1);
}

/** Name and initials of participants of the chosen weekend, such as for the row «Still missing». */
export function personsOf(shell: Pick<Shell, 'detail' | 'initials'>, ids: Iterable<string>) {
  const names = new Map(shell.detail?.participants.map((p) => [p.personId, p.name]));
  return [...ids].map((id) => {
    const name = names.get(id) ?? '';
    return { id, name, initials: initialsFor(shell, name) };
  });
}
