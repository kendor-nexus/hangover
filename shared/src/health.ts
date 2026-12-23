import { z } from 'zod';

/** Response of `GET /api/health`: the server runs and reports its version. */
export const healthSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
});

export type Health = z.infer<typeof healthSchema>;
