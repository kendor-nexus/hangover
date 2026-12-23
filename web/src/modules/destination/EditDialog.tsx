import { useState } from 'react';
import {
  destinationInputSchema,
  type Destination,
  type DestinationFinding,
  type DestinationInput,
} from '@hangover/shared';
import { api } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { canvasBlob, scaleImage } from '../../image.ts';
import { holdReload } from '../../sync/release.ts';
import { Button, FileButton, FormDialog, Icon } from '../../ui.tsx';
import { chosenImage, imageTitle, imageUrl } from './parts.tsx';

type Update = (data: DestinationFinding) => void;

type Form = Record<
  | 'city'
  | 'country'
  | 'character'
  | 'summary'
  | 'airports'
  | 'hours'
  | 'airlines'
  | 'costFlight'
  | 'costLodging'
  | 'costFood'
  | 'costExcursion'
  | 'totalMin'
  | 'totalMax'
  | 'nightlife'
  | 'foodAndDrink'
  | 'dayTrips'
  | 'minC'
  | 'maxC'
  | 'weather'
  | 'events'
  | 'notes',
  string
> & { direct: boolean };

const formOf = (d: Destination): Form => ({
  city: d.city,
  country: d.country,
  character: d.character,
  summary: d.summary,
  airports: d.flight.airports.join(', '),
  hours: String(d.flight.hours),
  direct: d.flight.direct,
  airlines: d.flight.airlines.join(', '),
  costFlight: String(d.costs.flight),
  costLodging: String(d.costs.lodging),
  costFood: String(d.costs.food),
  costExcursion: String(d.costs.excursion),
  totalMin: String(d.costs.totalMin),
  totalMax: String(d.costs.totalMax),
  nightlife: d.nightlife,
  foodAndDrink: d.foodAndDrink,
  dayTrips: d.dayTrips.map((t) => [t.destination, t.description, t.travel].join(' | ')).join('\n'),
  minC: String(d.weather.minC),
  maxC: String(d.weather.maxC),
  weather: d.weather.description,
  events: d.events,
  notes: d.notes,
});

const list = (text: string) =>
  text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
const number = (text: string) => (text.trim() === '' ? Number.NaN : Number(text.replace(',', '.')));

function inputOf(f: Form): DestinationInput | string {
  const result = destinationInputSchema.safeParse({
    city: f.city,
    country: f.country,
    character: f.character,
    summary: f.summary,
    flight: {
      airports: list(f.airports),
      hours: number(f.hours),
      direct: f.direct,
      airlines: list(f.airlines),
    },
    costs: {
      flight: number(f.costFlight),
      lodging: number(f.costLodging),
      food: number(f.costFood),
      excursion: number(f.costExcursion),
      totalMin: number(f.totalMin),
      totalMax: number(f.totalMax),
    },
    nightlife: f.nightlife,
    foodAndDrink: f.foodAndDrink,
    dayTrips: f.dayTrips
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const [destination = '', description = '', travel = ''] = line
          .split('|')
          .map((x) => x.trim());
        return { destination, description, travel };
      }),
    weather: { minC: number(f.minC), maxC: number(f.maxC), description: f.weather },
    events: f.events,
    notes: f.notes,
  });
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path.join('.') ?? '';
  const e = texts().destination.edit;
  const key = field.split('.').slice(0, 2).join('.');
  return e.check(key in e.labels ? e.labels[key as keyof typeof e.labels] : field);
}

/** Scales a picture on the device to 1280 px wide, the server computes no pictures (docs/03-arch.md). */
async function scaled(file: File): Promise<Blob> {
  const canvas = scaleImage(await createImageBitmap(file), 1280, 'width');
  const blob = await canvasBlob(canvas, 'image/jpeg', 0.85);
  if (!blob) throw new Error('no picture');
  return blob;
}

/** All attributes and the picture of one destination (F4.10, F4.12). */
export function EditDialog({
  weekendId,
  destination,
  onUpdate,
}: {
  weekendId: string;
  destination: Destination;
  onUpdate: Update;
}) {
  const shell = useShell();
  const { common, destination: t } = useT();
  const ed = t.edit;
  const [form, setForm] = useState<Form>(() => formOf(destination));
  const [current, setCurrent] = useState(destination);
  // Only for the picture; the form itself reports through the dialog.
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const base = `/api/weekends/${weekendId}/destinations/${destination.id}`;
  const took = (data: DestinationFinding) => {
    onUpdate(data);
    const fresh = [...data.shortlist, ...(data.preview ?? [])].find((d) => d.id === destination.id);
    if (fresh) setCurrent(fresh);
  };
  const set = (key: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const field = (key: keyof Form, label: string, rows = 0) => (
    <label className="ui-field">
      {label}
      {rows ? (
        <textarea className="ui-input" rows={rows} value={String(form[key])} onChange={set(key)} />
      ) : (
        <input className="ui-input" value={String(form[key])} onChange={set(key)} />
      )}
    </label>
  );
  const save = async () => {
    setError('');
    const input = inputOf(form);
    if (typeof input === 'string') return input;
    took(await api<DestinationFinding>('PUT', base, input));
    shell.closeDialog();
    shell.toast(ed.saved);
  };
  const choose = async (imageId: string | null) => {
    took(await api<DestinationFinding>('PUT', `${base}/image`, { imageId }));
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setUploading(true);
    // A new version waits with its reload until the picture is up, also if the dialog closes (N11).
    const endUpload = holdReload();
    try {
      took(await api<DestinationFinding>('POST', `${base}/images`, await scaled(file)));
    } catch {
      setError(ed.uploadFailed);
    } finally {
      endUpload();
      setUploading(false);
    }
  };
  const chosen = chosenImage(current);
  return (
    <FormDialog
      title={ed.title(destination.city)}
      onClose={shell.closeDialog}
      wide
      submitLabel={common.save}
      error={error}
      failure={ed.failure}
      onSubmit={save}
    >
      <div className="ui-form__row">
        {field('city', ed.city)}
        {field('country', ed.country)}
      </div>
      {field('character', ed.character)}
      {field('summary', ed.summary, 3)}
      <div className="ui-form__row">
        {field('airports', ed.airports)}
        {field('hours', ed.hours)}
      </div>
      <label className="ui-check">
        <input
          type="checkbox"
          checked={form.direct}
          onChange={(e) => setForm((f) => ({ ...f, direct: e.target.checked }))}
        />
        {ed.direct}
      </label>
      {field('airlines', ed.airlines)}
      <div className="ui-form__row">
        {field('costFlight', ed.costFlight)}
        {field('costLodging', ed.costLodging)}
      </div>
      <div className="ui-form__row">
        {field('costFood', ed.costFood)}
        {field('costExcursion', ed.costExcursion)}
      </div>
      <div className="ui-form__row">
        {field('totalMin', ed.totalMin)}
        {field('totalMax', ed.totalMax)}
      </div>
      {field('nightlife', ed.nightlife, 2)}
      {field('foodAndDrink', ed.foodAndDrink, 2)}
      {field('dayTrips', ed.dayTrips, 3)}
      <div className="ui-form__row">
        {field('minC', ed.minC)}
        {field('maxC', ed.maxC)}
      </div>
      {field('weather', ed.weather)}
      {field('events', ed.events, 2)}
      {field('notes', ed.notes, 3)}
      <fieldset className="picture-choice">
        <legend>{ed.image}</legend>
        {current.imagesPending && <p className="ui-note">{ed.searching}</p>}
        <div className="picture-choice__list">
          {current.images.map((image) => (
            <button
              key={image.id}
              type="button"
              className="picture-choice__picture"
              aria-pressed={image.chosen}
              aria-label={ed.imageLabel(imageTitle(image), image.author)}
              onClick={() => void choose(image.id)}
            >
              <img src={imageUrl(weekendId, current, image.id)} alt="" />
              <span className="ui-note truncate">
                {image.author}
                {image.license ? `, ${image.license}` : ''}
              </span>
            </button>
          ))}
        </div>
        <div className="row">
          {/* The field is emptied on choosing, so the same file can be chosen again. */}
          <FileButton
            className="ui-btn"
            label={ed.ownImage}
            accept="image/*"
            disabled={uploading}
            onFiles={([file]) => void upload(file)}
          >
            <Icon name="image" />
            {ed.ownImage}
          </FileButton>
          <Button kind="ghost" onClick={() => void choose(null)} disabled={!chosen}>
            {ed.noImage}
          </Button>
        </div>
      </fieldset>
    </FormDialog>
  );
}
