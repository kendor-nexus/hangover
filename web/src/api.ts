/** Calls of the API; a 401 anywhere means this device is signed out (F1.4, F1.6). */

/** The server refused the session (401), such as after a replaced link (F1.4) or a sign-out from another device (F1.6). */
export const SIGNED_OUT = 'hangover:signed-out';
/** The person signed out on this device by hand, after the warning about open entries. */
export const SIGNED_OUT_HERE = 'hangover:signed-out-here';

export class ApiError extends Error {
  readonly status: number;
  /** Code of the error format, such as `conflict` (docs/03-arch.md, API). */
  readonly code: string;
  /** English cause the server names with a conflict, such as "The weekend is closed"; never shown as it is. */
  readonly serverMessage?: string;

  constructor(status: number, code: string, serverMessage?: string) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    if (serverMessage !== undefined) this.serverMessage = serverMessage;
  }
}

/** Sends `body` as JSON; a Blob, such as a file, goes as it is with its own content type. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': raw ? body.type : 'application/json' },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(response.status, data.error ?? 'error', data.message);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
