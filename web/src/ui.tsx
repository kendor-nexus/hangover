import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { useT } from './i18n/index.tsx';
import { ICONS, type IconName } from './icons.ts';

/** Building blocks of the UI draft on top of the design system in design/ (docs/02-spec-ui.html). */

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ui-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}

type ButtonProps = {
  children?: ReactNode;
  onClick?: () => void;
  icon?: IconName;
  /** Variants of ui-btn: primary, ghost, icon, sm, danger; own: large, full, yes, no. */
  kind?: string;
  label?: string;
  disabled?: boolean;
  type?: 'button' | 'submit';
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/** Variants of the design package get `ui-btn--`; the app's own ones (large, full, yes, no) are plain classes. */
const OWN_BUTTON_KINDS = new Set(['large', 'full', 'yes', 'no', 'veto']);
export function buttonKindClasses(kind: string): string {
  return kind
    .split(' ')
    .filter(Boolean)
    .map((k) => (OWN_BUTTON_KINDS.has(k) ? ` btn-${k}` : ` ui-btn--${k}`))
    .join('');
}

export function Button({
  children,
  onClick,
  icon,
  kind = '',
  label,
  disabled,
  type = 'button',
  pressed,
  ref,
}: ButtonProps) {
  const classes = buttonKindClasses(kind);
  return (
    <button
      ref={ref}
      type={type}
      className={`ui-btn${classes}`}
      onClick={onClick}
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Card({
  title,
  right,
  children,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ui-card">
      {title && (
        <div className="ui-card__head">
          <h2 className="ui-card__title">{title}</h2>
          <span className="ui-spacer" />
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHead({
  title,
  lead,
  actions,
}: {
  title: string;
  lead?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="ui-pagehead">
      <div>
        <h1 className="ui-pagehead__title">{title}</h1>
        {lead && <p className="ui-pagehead__lead">{lead}</p>}
      </div>
      {actions && <div className="ui-pagehead__actions">{actions}</div>}
    </header>
  );
}

export function Empty({
  icon,
  title,
  text,
  children,
}: {
  icon: IconName;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <Icon name={icon} size={32} />
      <h2 className="ui-empty__title">{title}</h2>
      <p className="ui-empty__text">{text}</p>
      {children}
    </div>
  );
}

/**
 * Native modal dialog; on the phone a sheet from below (ui.css). Closing calls `onClose`. Without
 * `footer` the foot holds «Close»; `footer={false}` leaves it out.
 */
export function Dialog({
  title,
  children,
  footer,
  onClose,
  wide,
  className,
  onSubmit,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Further class of the dialog, such as the full-size viewer. */
  className?: string;
  /** Makes head, body and foot one form, for `FormDialog`. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const foot =
    footer === undefined ? (
      <Button kind="primary" onClick={onClose}>
        {t.common.close}
      </Button>
    ) : (
      footer
    );
  const parts = (
    <>
      <div className="ui-dialog__head">
        <h2 className="ui-dialog__title">{title}</h2>
        <Button icon="x" kind="ghost icon" label={t.common.close} onClick={onClose} />
      </div>
      <div className="ui-dialog__body">{children}</div>
      {foot && <div className="ui-dialog__foot">{foot}</div>}
    </>
  );
  return (
    <dialog
      ref={ref}
      className={`ui-dialog${wide ? ' ui-dialog--wide' : ''}${className ? ` ${className}` : ''}`}
      aria-label={title}
      onClose={onClose}
    >
      {onSubmit ? (
        // Head, body and foot stay children of the dialog for the layout of ui.css.
        <form className="dialog-form" noValidate onSubmit={onSubmit}>
          {parts}
        </form>
      ) : (
        parts
      )}
    </dialog>
  );
}

/** What a form dialog reports: the text for its error line, or nothing when it went through. */
export type Outcome = string | void;
/** Runs an action of the dialog with its loading state and error line. */
export type RunAction = (action: () => Outcome | Promise<Outcome>) => void;

/**
 * Dialog with inputs as one form: Enter in a single-line field sends, except where Enter does
 * something else (that field calls `preventDefault`). Brings the loading state and the error line,
 * which keeps its room (N8). `onSubmit` returns the text for the error line; when it throws,
 * `failure` shows. Read only, the foot holds just «Close».
 */
export function FormDialog({
  title,
  children,
  onClose,
  onCancel = onClose,
  submitLabel,
  danger,
  disabled,
  readOnly,
  wide,
  plain,
  focusCancel,
  errorLine = true,
  error,
  failure,
  extra,
  onSubmit,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** «Cancel», when it does more than close, such as going back to the dialog before. */
  onCancel?: () => void;
  submitLabel: string;
  danger?: boolean;
  /** Sending is not possible now; the dialog says why. */
  disabled?: boolean;
  readOnly?: boolean;
  wide?: boolean;
  /** Children straight in the body, as for a question; otherwise in the grid of a form. */
  plain?: boolean;
  /** «Cancel» takes the focus on opening, as in a question that takes the place of a dialog. */
  focusCancel?: boolean;
  /** False for a dialog that cannot fail, such as one saving through the queue. */
  errorLine?: boolean;
  /** Text the dialog sets itself, such as for a field; it shows instead of the one of `onSubmit`. */
  error?: string;
  failure?: string;
  /** Buttons before «Cancel»; as a function they run with the loading state of the dialog. */
  extra?: ReactNode | ((run: RunAction, busy: boolean) => ReactNode);
  onSubmit: () => Outcome | Promise<Outcome>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const cancel = useRef<HTMLButtonElement>(null);
  // Runs after the dialog opened, which put the focus on its first button.
  useEffect(() => {
    if (focusCancel) cancel.current?.focus();
  }, [focusCancel]);
  const settle = (outcome: Outcome) => {
    setBusy(false);
    setMessage(outcome ?? '');
  };
  const run: RunAction = (action) => {
    let outcome: Outcome | Promise<Outcome>;
    // The error line says only that it failed; the console keeps the cause.
    const fail = (error: unknown) => {
      console.error(error);
      settle(failure ?? t.frame.ui.failed);
    };
    try {
      outcome = action();
    } catch (error) {
      return fail(error);
    }
    if (!(outcome instanceof Promise)) return settle(outcome);
    setBusy(true);
    outcome.then(settle, fail);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && !disabled && !readOnly) run(onSubmit);
  };
  const line = errorLine && (
    <p className="ui-field__error hint" role="alert">
      {error || message}
    </p>
  );
  return (
    <Dialog
      title={title}
      onClose={onClose}
      wide={wide}
      onSubmit={submit}
      footer={
        readOnly ? undefined : (
          <>
            {typeof extra === 'function' ? extra(run, busy) : extra}
            <Button ref={cancel} onClick={onCancel}>
              {t.common.cancel}
            </Button>
            <Button type="submit" kind={danger ? 'danger' : 'primary'} disabled={busy || disabled}>
              {submitLabel}
            </Button>
          </>
        )
      }
    >
      {plain ? (
        <>
          {children}
          {line}
        </>
      ) : (
        <div className="ui-form">
          {children}
          {line}
        </div>
      )}
    </Dialog>
  );
}

/** Choice in one row, every option equally wide in every state (N8). */
export function Choice<T extends string>({
  name,
  options,
  value,
  onChange,
  disabled,
}: {
  name: string;
  options: readonly (readonly [T, string, boolean?])[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="choice" role="group" aria-label={name}>
      {options.map(([id, text, off]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          disabled={disabled || off}
          onClick={() => value !== id && onChange(id)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Note that a step runs outside the app for this weekend and the app shows only its result (F2.4). */
export function ExternalNote({ step }: { step: string }) {
  const t = useT();
  return (
    <div className="ui-banner">
      <Icon name="info" />
      <span className="ui-banner__text">{t.frame.ui.external(step)}</span>
    </div>
  );
}

/** Beginning and end as dates, «YYYY-MM-DD» or empty, in one row of a form. */
export type DateRange = { startsOn: string; endsOn: string };

export function DateRangeFields({
  value,
  onChange,
  labels,
  disabled,
}: {
  value: DateRange;
  onChange: (value: DateRange) => void;
  labels?: readonly [string, string];
  disabled?: boolean;
}) {
  const t = useT();
  const [startLabel, endLabel] = labels ?? [t.frame.ui.start, t.frame.ui.end];
  const field = (key: keyof DateRange, label: string) => (
    <label className="ui-field">
      {label}
      <input
        className="ui-input"
        type="date"
        value={value[key]}
        disabled={disabled}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className="ui-form__row">
      {field('startsOn', startLabel)}
      {field('endsOn', endLabel)}
    </div>
  );
}

/** Enter leaves the field, which takes its value then, and does not send a form around it. */
export function takeOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  event.currentTarget.blur();
}

/**
 * Single-line field that takes its text when left or on Enter (`takeOnEnter`). While typed in it
 * keeps its own text; `onCommit` gets it only when it differs from `value`.
 */
export function CommitField({
  value,
  onCommit,
  selectOnFocus,
  ...input
}: Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onFocus' | 'onKeyDown'
> & {
  value: string;
  onCommit: (text: string) => void;
  selectOnFocus?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      {...input}
      value={text ?? value}
      onFocus={(event) => selectOnFocus && event.currentTarget.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== null && text !== value) onCommit(text);
        setText(null);
      }}
      onKeyDown={takeOnEnter}
    />
  );
}

/** Person as initials in a circle; dashed while something of her is missing (F2.5). */
export function Initials({
  name,
  initials,
  missing,
}: {
  name: string;
  initials: string;
  missing?: boolean;
}) {
  const t = useT();
  return (
    <span
      className={`initials${missing ? ' initials--missing' : ''}`}
      title={missing ? t.frame.ui.stillMissing(name) : name}
    >
      {initials}
    </span>
  );
}

/** Row «Still missing» with who is missing (F2.5, F4.16); it keeps its height when the list changes (N8). */
export function MissingRow({
  persons,
}: {
  persons: readonly { id: string; name: string; initials: string }[];
}) {
  const t = useT();
  return (
    <div className="row missing">
      <span className="ui-note">{t.frame.ui.missing}</span>
      <span className="people">
        {persons.length === 0 && <span className="ui-note">{t.frame.ui.nobody}</span>}
        {persons.map((p) => (
          <Initials key={p.id} name={p.name} initials={p.initials} missing />
        ))}
      </span>
    </div>
  );
}

/**
 * Button that opens the file chooser. The field lies invisible over the button, so a tap reaches
 * it on every device; it is emptied after each choice, so the same file counts again.
 */
export function FileButton({
  className,
  label,
  title,
  disabled,
  accept,
  multiple,
  onClick,
  onFiles,
  children,
}: {
  className: string;
  /** Name of the field for screen readers. */
  label: string;
  title?: string;
  disabled?: boolean;
  accept: string;
  multiple?: boolean;
  onClick?: (event: MouseEvent<HTMLInputElement>) => void;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  return (
    <label className={`${className} file-button`} aria-disabled={disabled} title={title}>
      {children}
      <input
        className="file"
        type="file"
        multiple={multiple}
        accept={accept}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        onChange={(event) => {
          const input = event.currentTarget;
          const files = [...(input.files ?? [])];
          input.value = '';
          onFiles(files);
        }}
      />
    </label>
  );
}
