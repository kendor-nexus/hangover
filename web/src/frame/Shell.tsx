import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { can, pickWeekend, type Person } from '@hangover/shared';
import type { AppPage } from '@hangover/shared/pages';
import { api } from '../api.ts';
import { initialsOf, localToday } from '../format.ts';
import { texts, useLanguage, useT, type Texts } from '../i18n/index.tsx';
import type { IconName } from '../icons.ts';
import { WeekendPicture } from '../picture.tsx';
import { navigate, usePath } from '../router.ts';
import {
  enqueue,
  isOnline,
  onNotice,
  openEntries,
  refresh,
  startSync,
  useSync,
  viewOf,
  watch,
} from '../sync/sync.ts';
import { applyTheme } from '../theme.ts';
import { Button, Icon, Initials } from '../ui.tsx';
import { Admin } from './Admin.tsx';
import { Devices } from './Devices.tsx';
import { LoginCodeDialog, SignOutDialog } from './dialogs.tsx';
import { ShareDialog, WeekendPickerDialog } from './WeekendDialogs.tsx';
import { Offline, PendingMark, StalledNote } from './Offline.tsx';
import { More } from './More.tsx';
import { Planning } from './Planning.tsx';
import { Overview } from './Overview.tsx';
import { Expenses } from '../modules/expenses/Expenses.tsx';
import { ExpenseDialog } from '../modules/expenses/ExpenseDialog.tsx';
import { Photos } from '../modules/photos/Photos.tsx';
import { Documents } from '../modules/program/Documents.tsx';
import { programShown } from '../modules/program/format.ts';
import { Program } from '../modules/program/Program.tsx';
import { RefusedNote } from './Refused.tsx';
import { ReleaseNote } from './Release.tsx';
import { initialsFor, ShellContext, type Shell as ShellState } from './shell.ts';
import { Weekends } from './Weekends.tsx';

type Page = { title: keyof Texts['frame']['nav']; icon: IconName; render: () => ReactNode };

// Every page of the app but the invitation has its view; the type checks the list against APP_PAGES.
const VIEWS: Record<Exclude<AppPage, '/e'>, Page> = {
  '/': { title: 'overview', icon: 'house', render: () => <Overview /> },
  '/planning': {
    title: 'planning',
    icon: 'calendar-days',
    render: () => <Planning />,
  },
  '/program': {
    title: 'program',
    icon: 'route',
    render: () => <Program />,
  },
  '/documents': {
    title: 'documents',
    icon: 'file-text',
    render: () => <Documents />,
  },
  '/expenses': {
    title: 'expenses',
    icon: 'wallet',
    render: () => <Expenses />,
  },
  '/photos': {
    title: 'photos',
    icon: 'image',
    render: () => <Photos />,
  },
  '/weekends': { title: 'weekends', icon: 'archive', render: () => <Weekends /> },
  '/admin': { title: 'admin', icon: 'settings', render: () => <Admin /> },
  '/more': { title: 'more', icon: 'ellipsis', render: () => <More /> },
  '/devices': { title: 'devices', icon: 'monitor-smartphone', render: () => <Devices /> },
};
const PAGES: Record<string, Page> = VIEWS;
const SIDE = ['/', '/planning', '/program', '/documents', '/expenses', '/photos'];
const BOTTOM = ['/', '/planning', '/program', '/expenses', '/more'];
const SELECTED = 'hangover.weekend';

function follow(to: string) {
  return (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(to);
  };
}

/** The signed-in app: side bar from 768 px, title bar and bottom navigation below (N6). */
export function Shell({ me }: { me: Person }) {
  const t = useT();
  const language = useLanguage();
  const path = usePath();
  const sync = useSync();
  const persons = sync.persons ?? [];
  // Once per list of persons, not on every render: an organizer has all persons of the server.
  const initials = useMemo(
    () => initialsOf((sync.persons ?? []).map((p) => p.name)),
    [sync.persons],
  );
  const weekends = sync.weekends;
  const [selected, setSelected] = useState(() => sessionStorage.getItem(SELECTED));
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [toastText, setToastText] = useState<{
    text: string;
    key: number;
    online: boolean;
  } | null>(null);
  const [version, setVersion] = useState('');
  const [theme, setTheme] = useState(
    () =>
      (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light') as 'light' | 'dark',
  );
  const [today] = useState(localToday);

  useEffect(() => {
    void api<{ version: string }>('GET', '/api/health').then(
      (h) => setVersion(h.version),
      () => undefined,
    );
  }, []);
  // Local state first, then the server (docs/03-arch.md, Sync).
  useEffect(() => {
    void startSync(me).then(refresh);
  }, [me]);

  const current = useMemo(
    () =>
      weekends ? (weekends.find((w) => w.id === selected) ?? pickWeekend(weekends) ?? null) : null,
    [weekends, selected],
  );
  const currentId = current?.id;
  useEffect(() => watch(currentId ?? null), [currentId]);
  const view = useMemo(() => viewOf(sync, currentId, me.id), [sync, currentId, me.id]);
  const open = openEntries(sync).length;

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  useEffect(() => {
    if (!toastText) return;
    const timer = setTimeout(() => setToastText(null), 3000);
    return () => clearTimeout(timer);
  }, [toastText]);

  const closeDialog = useCallback(() => setDialog(null), []);
  // A toast belongs to the state of the connection it came with: it sits above the note without
  // connection and leaves with it instead of moving (N8).
  const online = sync.online;
  const toast = useCallback(
    (text: string) =>
      setToastText((old) => ({ text, online: isOnline(), key: (old?.key ?? 0) + 1 })),
    [],
  );
  useEffect(
    () =>
      onNotice(({ kind, count }) =>
        toast(
          kind === 'transferred'
            ? texts().frame.shell.transferred(count)
            : texts().frame.shell.refused(count),
        ),
      ),
    [toast],
  );
  const shell: ShellState = {
    me,
    actor: { personId: me.id, isAdmin: me.isAdmin },
    persons,
    initials,
    weekends: weekends ?? [],
    current,
    detail: current ? (view?.weekend ?? null) : null,
    modules: current ? (view?.modules ?? null) : null,
    pending: view?.pending ?? [],
    online: sync.online,
    save: (type, payload, baseVersion) => {
      if (!current) return;
      void enqueue(current.id, type, payload, baseVersion);
      toast(sync.online ? t.frame.shell.saved : t.frame.shell.savedOnDevice);
    },
    today,
    version,
    theme,
    toggleLanguage: language.toggle,
    refresh,
    select: (id) => {
      sessionStorage.setItem(SELECTED, id);
      setSelected(id);
      setDialog(null);
      navigate('/');
    },
    openDialog: setDialog,
    newExpense: (prefill) => setDialog(<ExpenseDialog prefill={prefill} />),
    closeDialog,
    toast,
    toggleTheme: () => {
      const next = theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('hangover.theme', next);
      setTheme(next);
    },
    signOut: () => setDialog(<SignOutDialog />),
  };

  if (weekends === null) return null;
  const page = PAGES[path] ?? PAGES['/']!;
  const pagePath = PAGES[path] ? path : '/';
  const role = current?.role ?? null;
  const manages = can(shell.actor, 'weekend.update', role, false);
  const weekendTitle = current?.title ?? t.frame.nav.noWeekend;
  const openPicker = () => setDialog(<WeekendPickerDialog />);
  const navItem = (to: string) => (
    <a
      key={to}
      className="ui-nav__item"
      href={to}
      onClick={follow(to)}
      aria-current={pagePath === to ? 'page' : undefined}
    >
      <Icon name={PAGES[to]!.icon} size={18} />
      {t.frame.nav[PAGES[to]!.title]}
    </a>
  );
  const active = BOTTOM.includes(pagePath) ? pagePath : '/more';

  return (
    <ShellContext.Provider value={shell}>
      <div className="ui-app">
        <aside className="ui-side">
          <a className="ui-brand" href="/" onClick={follow('/')}>
            <PendingMark open={open} />
            <span className="ui-brand__name">hangover</span>
          </a>
          <button
            type="button"
            className="weekend-picker"
            onClick={openPicker}
            aria-label={t.frame.nav.switchWeekend}
          >
            {current ? (
              <WeekendPicture id={current.id} className="thumbnail" />
            ) : (
              <span className="thumbnail" />
            )}
            <span className="center">
              <b className="truncate">{weekendTitle}</b>
              <span className="ui-note truncate">
                {current ? t.frame.state[current.state] : t.frame.nav.noneCreated}
              </span>
            </span>
            <Icon name="chevron-down" />
          </button>
          <nav className="ui-nav" aria-label={t.frame.nav.main}>
            {SIDE.map(navItem)}
            <hr className="ui-nav__sep" />
            {navItem('/weekends')}
            {navItem('/devices')}
            {manages && navItem('/admin')}
          </nav>
          <div className="ui-side__foot">
            <div className="ui-side__row">
              <div className="side-person">
                <Initials name={me.name} initials={initialsFor(shell, me.name)} />
                <span className="truncate" title={me.name}>
                  {me.name}
                </span>
              </div>
              <Button
                icon="smartphone"
                kind="icon sm"
                label={t.frame.nav.signInCode}
                onClick={() => setDialog(<LoginCodeDialog />)}
              />
              <Button
                icon={theme === 'dark' ? 'sun' : 'moon'}
                kind="icon sm"
                label={theme === 'dark' ? t.frame.nav.lightScheme : t.frame.nav.darkScheme}
                onClick={shell.toggleTheme}
              />
              <Button
                icon="languages"
                kind="icon sm"
                label={t.common.otherLanguage}
                onClick={language.toggle}
              />
              <Button
                icon="log-out"
                kind="icon sm"
                label={t.frame.nav.signOut}
                onClick={shell.signOut}
              />
            </div>
            <div>
              {t.common.version} <span className="ui-mono">{version}</span>
            </div>
          </div>
        </aside>
        <main className="ui-main">
          <div className="ui-mobilebar">
            <PendingMark open={open} />
            <button
              type="button"
              className="weekend-title"
              onClick={openPicker}
              aria-label={t.frame.nav.switchWeekend}
            >
              <b className="truncate">
                {pagePath === '/' ? t.common.appName : t.frame.nav[page.title]}
              </b>
              <span>
                {weekendTitle}
                <Icon name="chevron-down" size={12} />
              </span>
            </button>
            {programShown(shell.detail?.state) && (
              <Button
                icon="ticket"
                kind="icon"
                label={t.frame.nav.documents}
                onClick={() => navigate('/documents')}
              />
            )}
            {pagePath === '/' && shell.detail && (
              <Button
                icon="share-2"
                kind="icon"
                label={t.frame.nav.shareInChat}
                onClick={() => setDialog(<ShareDialog />)}
              />
            )}
          </div>
          <div className="ui-content stack" id="content">
            <ReleaseNote />
            <RefusedNote />
            <StalledNote />
            {page.render()}
          </div>
        </main>
        <nav className="ui-bottomnav" aria-label={t.frame.nav.bottom}>
          {BOTTOM.map((to) => (
            <a
              key={to}
              className="ui-bottomnav__item"
              href={to}
              onClick={follow(to)}
              aria-current={active === to ? 'page' : undefined}
            >
              <Icon name={PAGES[to]!.icon} size={22} />
              {t.frame.nav[PAGES[to]!.title]}
            </a>
          ))}
        </nav>
      </div>
      {!sync.online && <Offline />}
      {dialog}
      {toastText?.online === online &&
        createPortal(
          <div key={toastText.key} className="ui-toast" role="status">
            <Icon name="check" />
            {toastText.text}
          </div>,
          // A dialog closing in the same moment takes no toast along.
          (dialog && document.querySelector('dialog[open]')) || document.body,
        )}
    </ShellContext.Provider>
  );
}
