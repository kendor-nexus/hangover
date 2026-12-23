import { z } from 'zod';

/** Rights of a key for an AI: read only, or read and write (F11.3). */
const KEY_ACCESS = ['read', 'write'] as const;
const keyAccessSchema = z.enum(KEY_ACCESS);
export type KeyAccess = z.infer<typeof keyAccessSchema>;

/** Prefix of every key, so tools that search for secrets recognise it (docs/03-arch.md, API). */
export const KEY_PREFIX = 'hgo_';

export const createKeySchema = z.object({
  name: z.string().trim().min(1).max(60),
  access: keyAccessSchema,
});
export type CreateKey = z.input<typeof createKeySchema>;

/** Key as listed in the administration; the secret itself is never stored. */
const apiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Person on whose behalf the key acts. */
  personId: z.string(),
  personName: z.string(),
  access: keyAccessSchema,
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;
export const apiKeyListSchema = z.object({ keys: z.array(apiKeySchema) });

/** A new key with its secret, shown this once (F11.3). */
export const createdKeySchema = z.object({ key: apiKeySchema, secret: z.string() });
