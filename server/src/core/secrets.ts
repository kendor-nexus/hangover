import { createHash, randomBytes, randomInt } from 'node:crypto';
import { formatLoginCode, LOGIN_CODE_ALPHABET, LOGIN_CODE_LENGTH } from '@hangover/shared';

/** Secret of a session or invitation link: 256 random bits, URL-safe. */
export const newSecret = () => randomBytes(32).toString('base64url');

/** Only this checksum is stored, never the secret (docs/03-arch.md, Data model). */
export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');

/** Login code as shown, such as `7K2M-QP4X` (F1.5). */
export function newLoginCode(): string {
  let code = '';
  for (let i = 0; i < LOGIN_CODE_LENGTH; i++)
    code += LOGIN_CODE_ALPHABET[randomInt(LOGIN_CODE_ALPHABET.length)];
  return formatLoginCode(code);
}
