import { useState } from 'react';
import {
  dayOf,
  DEFAULT_TIME_ZONE,
  isTimeZone,
  PROGRAM_KINDS,
  timeOf,
  zonedToUtc,
  type ProgramItem,
  type ProgramKind,
} from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Choice, FormDialog } from '../../ui.tsx';
import { kindLabel } from './format.ts';

const ZONES = [
  'Europe/Zurich',
  'Europe/Lisbon',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Budapest',
  'Europe/Copenhagen',
  'Europe/Belgrade',
  'Europe/Dublin',
  'Europe/London',
  'Europe/Athens',
];

/** Form to add or change an item of the program; day and time are those of the place (F6.1). */
export function ItemForm({ item, firstDay }: { item?: ProgramItem; firstDay: string | null }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.program.form;
  const weekendId = shell.current!.id;
  const zone = item?.timeZone ?? DEFAULT_TIME_ZONE;
  const [kind, setKind] = useState<ProgramKind>(item?.kind ?? 'excursion');
  const [title, setTitle] = useState(item?.title ?? '');
  const [timeZone, setTimeZone] = useState(zone);
  const [startDay, setStartDay] = useState(item ? dayOf(item.startsAt, zone) : (firstDay ?? ''));
  const [startTime, setStartTime] = useState(item ? timeOf(item.startsAt, zone) : '');
  const [endDay, setEndDay] = useState(item?.endsAt ? dayOf(item.endsAt, zone) : '');
  const [endTime, setEndTime] = useState(item?.endsAt ? timeOf(item.endsAt, zone) : '');
  const [place, setPlace] = useState(item?.place ?? '');
  const [flightNo, setFlightNo] = useState(item?.flightNo ?? '');
  const [bookingNo, setBookingNo] = useState(item?.bookingNo ?? '');
  const [cost, setCost] = useState(item?.cost ?? '');
  const [note, setNote] = useState(item?.note ?? '');

  async function save() {
    if (!title.trim()) return t.titleMissing;
    if (!startDay || !startTime) return t.startMissing;
    if (!isTimeZone(timeZone)) return t.zoneUnknown;
    if (Boolean(endDay) !== Boolean(endTime)) return t.endIncomplete;
    const startsAt = zonedToUtc(startDay, startTime, timeZone);
    const endsAt = endDay ? zonedToUtc(endDay, endTime, timeZone) : null;
    if (endsAt && endsAt < startsAt) return t.endBeforeStart;
    const body = {
      kind,
      title,
      startsAt,
      endsAt,
      timeZone,
      place,
      flightNo: kind === 'flight' ? flightNo : null,
      bookingNo,
      cost,
      note,
    };
    try {
      await (item
        ? api('PUT', `/api/weekends/${weekendId}/program/items/${item.id}`, body)
        : api('POST', `/api/weekends/${weekendId}/program/items`, body));
      shell.refresh();
      shell.closeDialog();
      shell.toast(item ? t.changed : t.created);
    } catch (e) {
      return e instanceof ApiError && e.status === 403 ? t.forbidden : t.failed;
    }
  }

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    props: { type?: string; list?: string; hint?: string } = {},
  ) => (
    <label className="ui-field">
      {label}
      <input
        className="ui-input"
        type={props.type ?? 'text'}
        list={props.list}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      {props.hint && <span className="ui-field__hint">{props.hint}</span>}
    </label>
  );
  return (
    <FormDialog
      title={item ? t.editTitle : t.newTitle}
      onClose={shell.closeDialog}
      submitLabel={tt.common.save}
      onSubmit={save}
    >
      <Choice
        name={t.kind}
        value={kind}
        options={PROGRAM_KINDS.map((k) => [k, kindLabel(k)] as const)}
        onChange={setKind}
      />
      {field(t.titleLabel, title, setTitle)}
      <div className="ui-form__row">
        {field(t.startDate, startDay, setStartDay, { type: 'date' })}
        {field(t.time, startTime, setStartTime, { type: 'time' })}
      </div>
      <div className="ui-form__row">
        {field(kind === 'hotel' ? t.hotelEndDate : t.endDate, endDay, setEndDay, {
          type: 'date',
        })}
        {field(t.time, endTime, setEndTime, { type: 'time' })}
      </div>
      {field(t.zone, timeZone, setTimeZone, {
        list: 'zeitzonen',
        hint: t.zoneHint,
      })}
      <datalist id="zeitzonen">
        {ZONES.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {field(t.place, place, setPlace)}
      {kind === 'flight' && field(t.flightNo, flightNo, setFlightNo)}
      {field(t.bookingNo, bookingNo, setBookingNo)}
      {field(t.cost, cost, setCost, { hint: t.costHint })}
      <label className="ui-field">
        {t.note}
        <textarea
          className="ui-input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}
