import { useState } from 'react';
import { can, formatRate, MAX_RATE, parseRate } from '@hangover/shared';
import { api } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Card, CommitField } from '../../ui.tsx';
import { expensesOf } from './format.ts';

/** Rate of one currency; saved when the field is left (F7.6, F7.7). */
function RateField({
  currency,
  rate,
  disabled,
}: {
  currency: string;
  rate?: number;
  disabled: boolean;
}) {
  const shell = useShell();
  const t = useT().expenses.rates;
  const shown = rate ? formatRate(rate) : '';
  const [error, setError] = useState('');
  const save = async (text: string) => {
    const value = parseRate(text);
    if (/[.,]\d{10,}$/.test(text.trim())) return setError(t.maxNine);
    if (value === null) return setError(t.missing);
    if (value > MAX_RATE) return setError(t.maxRate);
    setError('');
    try {
      // Decimal text, exact to nine places (B7).
      await api('PUT', `/api/weekends/${shell.current!.id}/expenses/rates/${currency}`, {
        rate: formatRate(value),
      });
      shell.refresh();
      shell.toast(t.recalculated);
    } catch {
      setError(t.failed);
    }
  };
  return (
    <label className="ui-field">
      {t.inFrancs(currency)}
      <CommitField
        className="ui-input ui-num"
        inputMode="decimal"
        placeholder={t.placeholder}
        value={shown}
        disabled={disabled}
        onCommit={(text) => void save(text)}
      />
      <span className="ui-field__hint">{error || t.applies(currency)}</span>
    </label>
  );
}

/** Rates of the weekend in the administration; currencies in use without rate stay empty (F7.6). */
export function RatesCard() {
  const shell = useShell();
  const t = useT().expenses.rates;
  const part = expensesOf(shell.modules);
  const detail = shell.detail;
  if (!part || !detail) return null;
  const rates = new Map(part.rates.map((r) => [r.currency, r.rateBillionths]));
  const used = part.expenses.map((e) => e.currency).filter((c) => c !== 'CHF');
  const codes = [...new Set([...rates.keys(), ...used])].sort();
  const disabled =
    !shell.online ||
    detail.state === 'archive' ||
    !can(shell.actor, 'rate.manage', detail.role, false);
  return (
    <Card title={t.title}>
      {codes.length ? (
        <div className="ui-form">
          {codes.map((code) => (
            <RateField key={code} currency={code} rate={rates.get(code)} disabled={disabled} />
          ))}
        </div>
      ) : (
        <p className="ui-note">{t.none}</p>
      )}
    </Card>
  );
}
