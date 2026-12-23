import { useState } from 'react';
import { buttonKindClasses, FileButton, Icon } from '../../ui.tsx';
import type { IconName } from '../../icons.ts';
import { texts } from '../../i18n/index.tsx';
import { holdReload } from '../../sync/release.ts';
import { checkFile } from './upload.ts';

/**
 * Button that opens the file chooser. The input lies inside the label, so a tap reaches it on every
 * device; the label keeps its size while the file goes up (N8).
 */
export function UploadButton({
  label,
  icon,
  text,
  kind = '',
  disabled,
  onFile,
}: {
  label: string;
  icon: IconName;
  text?: string;
  kind?: string;
  disabled?: boolean;
  /** Sends the file; a thrown error is shown under the button by the caller. */
  onFile: (file: File) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const classes = buttonKindClasses(kind);
  return (
    <>
      <FileButton
        className={`ui-btn${classes}`}
        label={label}
        title={label}
        disabled={disabled || busy}
        accept="application/pdf,image/jpeg,image/png,image/webp"
        onFiles={([file]) => {
          if (!file) return;
          const problem = checkFile(file);
          if (problem) return setError(problem);
          setError('');
          setBusy(true);
          // A new version waits with its reload until the file is up (N11).
          const endUpload = holdReload();
          onFile(file)
            .catch(() => setError(texts().program.upload.failed))
            .finally(() => {
              endUpload();
              setBusy(false);
            });
        }}
      >
        <Icon name={icon} />
        {text}
      </FileButton>
      {error && (
        <span className="ui-field__error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
