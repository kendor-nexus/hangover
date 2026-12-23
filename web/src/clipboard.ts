import { texts } from './i18n/index.tsx';

/** Copies a text and says so; where the browser keeps the clipboard closed it says that instead. */
export async function copy(
  text: string,
  toast: (text: string) => void,
  done: string,
  failed = texts().frame.copyFailed,
) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(failed);
  }
}
