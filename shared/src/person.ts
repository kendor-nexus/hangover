import { z } from 'zod';

export const personSchema = z.object({
  id: z.string(),
  name: z.string(),
  isAdmin: z.boolean(),
});
export type Person = z.infer<typeof personSchema>;

/** Persons as listed; devices and invitation only for the administrator. */
const personListItemSchema = personSchema.extend({
  /** Signed-in devices, that is valid sessions. */
  devices: z.number().int().optional(),
  /** Whether a valid invitation link exists. */
  invited: z.boolean().optional(),
});
export type PersonListItem = z.infer<typeof personListItemSchema>;
export const personListSchema = z.object({ persons: z.array(personListItemSchema) });

/** Names are unique, compared without case (docs/02-spec.md, Data catalog). */
const personNameSchema = z.string().trim().min(1).max(60);

export const createPersonSchema = z.object({
  name: personNameSchema,
  isAdmin: z.boolean().default(false),
});
export const updatePersonSchema = z.object({
  name: personNameSchema.optional(),
  isAdmin: z.boolean().optional(),
});

/** Invitation link, shown only when created or replaced (docs/03-arch.md, Data model). */
export const inviteLinkSchema = z.object({ url: z.string() });
export const createdPersonSchema = z.object({ person: personSchema, inviteUrl: z.string() });
