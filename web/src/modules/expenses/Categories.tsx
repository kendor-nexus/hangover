import { useCallback, useEffect, useState } from 'react';
import type { CategoryEntry } from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { Button, Card, FormDialog } from '../../ui.tsx';

type Answer = { categories: CategoryEntry[] };
const URL = '/api/expense-categories';

const usage = (c: CategoryEntry) => {
  const t = texts().expenses.categories;
  return [c.hidden && t.hidden, c.used ? t.used(c.used) : t.unused].filter(Boolean).join(' · ');
};

/** One category of the list: rename, hide or show, remove (F7.22). */
function CategoryDialog({
  entry,
  onChanged,
}: {
  entry?: CategoryEntry;
  onChanged: (list: CategoryEntry[]) => void;
}) {
  const shell = useShell();
  const { common, expenses } = useT();
  const t = expenses.categories;
  const [name, setName] = useState(entry?.name ?? '');
  const [error, setError] = useState('');
  const call = async (method: string, url: string, body?: unknown, toast = t.saved) => {
    try {
      const answer = await api<Answer>(method, url, body);
      onChanged(answer.categories);
      shell.refresh();
      shell.closeDialog();
      shell.toast(toast);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      setError(status === 409 ? t.exists : status === 0 ? t.offline : t.failed);
    }
  };
  // Hiding or showing takes a name changed in the dialog along.
  const toggle = () => {
    const trimmed = name.trim();
    const renamed = entry && trimmed && trimmed !== entry.name ? { name: trimmed } : {};
    return call('PATCH', `${URL}/${entry!.id}`, { hidden: !entry!.hidden, ...renamed });
  };
  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) return setError(t.nameMissing);
    if (!entry) return call('POST', URL, { name: trimmed });
    if (trimmed === entry.name) return shell.closeDialog();
    return call('PATCH', `${URL}/${entry.id}`, { name: trimmed });
  };
  return (
    <FormDialog
      title={entry ? t.one : t.new}
      onClose={shell.closeDialog}
      submitLabel={common.save}
      error={error}
      extra={(run, busy) => (
        <>
          {entry && entry.used === 0 && (
            <Button
              kind="ghost danger"
              disabled={busy}
              onClick={() => run(() => call('DELETE', `${URL}/${entry.id}`, undefined, t.removed))}
            >
              {t.remove}
            </Button>
          )}
          {entry && (entry.used > 0 || entry.hidden) && (
            <Button disabled={busy} onClick={() => run(toggle)}>
              {entry.hidden ? t.show : t.hide}
            </Button>
          )}
        </>
      )}
      onSubmit={save}
    >
      <label className="ui-field">
        {t.name}
        <input
          className="ui-input"
          value={name}
          maxLength={60}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
        />
        {entry && entry.used > 0 && (
          <span className="ui-field__hint">{t.renameHint(entry.used)}</span>
        )}
      </label>
    </FormDialog>
  );
}

/** Manage: categories of the expenses for all weekends, for the administrator (F7.22). */
export function CategoriesCard() {
  const shell = useShell();
  const t = useT().expenses.categories;
  const [list, setList] = useState<CategoryEntry[] | null>(null);
  const load = useCallback(() => {
    void api<Answer>('GET', URL).then(
      (a) => setList(a.categories),
      () => undefined,
    );
  }, []);
  useEffect(load, [load]);
  const move = async (index: number, by: -1 | 1) => {
    if (!list) return;
    const ids = list.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    try {
      setList((await api<Answer>('PUT', `${URL}/order`, { ids })).categories);
      shell.refresh();
    } catch {
      load();
    }
  };
  return (
    <Card
      title={t.title}
      right={
        <Button
          kind="sm"
          icon="plus"
          onClick={() => shell.openDialog(<CategoryDialog onChanged={setList} />)}
        >
          {t.add}
        </Button>
      }
    >
      <ul className="list">
        {(list ?? []).map((c, i) => (
          <li key={c.id}>
            <button
              type="button"
              className="button-row"
              onClick={() => shell.openDialog(<CategoryDialog entry={c} onChanged={setList} />)}
            >
              <span className="center">
                <b>{c.name}</b>
                <span className="ui-note truncate">{usage(c)}</span>
              </span>
            </button>
            <Button
              icon="arrow-up"
              kind="icon ghost"
              label={t.up(c.name)}
              disabled={i === 0}
              onClick={() => void move(i, -1)}
            />
            <Button
              icon="arrow-down"
              kind="icon ghost"
              label={t.down(c.name)}
              disabled={i === (list?.length ?? 0) - 1}
              onClick={() => void move(i, 1)}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
