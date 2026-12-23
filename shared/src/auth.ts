import { z } from 'zod';
import { personSchema } from './person.ts';

/** Crockford Base32: digits and capitals without I, L, O and U (F1.5). */
export const LOGIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const LOGIN_CODE_LENGTH = 8;

/** Reads a typed login code; look-alike letters count as the digit they resemble. */
export function normalizeLoginCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (code.length !== LOGIN_CODE_LENGTH) return null;
  return [...code].every((c) => LOGIN_CODE_ALPHABET.includes(c)) ? code : null;
}

/** Shows a code in two groups of four, as typed on the other device. */
export function formatLoginCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Secret of an invitation link, sent only in request bodies so it stays out of logs. */
export const inviteTokenSchema = z.object({ token: z.string().min(16).max(200) });

export const loginCodeInputSchema = z.object({ code: z.string().min(1).max(20) });

/** Name on the page of an invitation link (F1.1). */
export const inviteInfoSchema = z.object({ name: z.string() });

/** Login code for the app on the home screen (F1.5). */
export const loginCodeSchema = z.object({ code: z.string(), expiresAt: z.string() });

export const meSchema = z.object({ person: personSchema });
export type Me = z.infer<typeof meSchema>;
