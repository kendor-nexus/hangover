/** Error with HTTP status and the code of the error format (docs/03-arch.md, API). */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  /** Machine-readable reason of a `validation` error, sent with the response. */
  readonly reason?: string;
  /** Field a `validation` error is about, sent with the response. */
  readonly field?: string;
  /** The message is meant for the person and goes with the response, such as a difference (F7.12). */
  readonly shown?: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    detail: { reason?: string; field?: string; shown?: boolean } = {},
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    if (detail.reason) this.reason = detail.reason;
    if (detail.field) this.field = detail.field;
    if (detail.shown) this.shown = true;
  }
}

/** 400 with a reason code and optionally the field; the message stays in the log, not on the wire. */
export const validation = (reason: string, message: string, field?: string) =>
  new AppError(400, 'validation', message, field ? { reason, field } : { reason });

/** 400 without a reason of its own: the answer names `invalid`, the message stays in the log. */
export const invalid = (message: string) => new AppError(400, 'validation', message);

export const unauthorized = () => new AppError(401, 'unauthorized', 'Sign-in required');
export const forbidden = () => new AppError(403, 'forbidden', 'Not allowed for this person');
/** Also for things the person may not see, so their existence stays hidden (F2.12). */
export const notFound = (what: string) => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string) => new AppError(409, 'conflict', message);
export const tooManyRequests = () =>
  new AppError(429, 'too_many_requests', 'Too many failed sign-in attempts');
