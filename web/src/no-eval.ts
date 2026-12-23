// Imported first by main.tsx: the Content-Security-Policy forbids eval (docs/03-arch.md, API), so
// zod must not even probe for it while the schemas of @hangover/shared are built.
import { config } from 'zod';

config({ jitless: true });
