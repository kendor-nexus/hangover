import type { Env } from '../core/context.ts';

type Log = {
  error: (details: object, message: string) => void;
  info: (details: object, message: string) => void;
};

/** What a job of a module gets: database, clock, time zone TZ, reports of the modules, files. */
export type JobEnv = Pick<Env, 'db' | 'timeZone' | 'progress' | 'files' | 'external'> & {
  now: Date;
  log: Log;
};
export type Job = (env: JobEnv) => void;

/**
 * Runs the jobs of the modules now and then every minute (docs/03-arch.md, Components). A
 * failing job is logged and tried again in the next minute; the others still run.
 */
export function startJobs(
  jobs: readonly Job[],
  env: Omit<JobEnv, 'now'>,
  intervalMs = 60_000,
): () => void {
  const tick = () => {
    for (const job of jobs) {
      try {
        job({ ...env, now: new Date() });
      } catch (error) {
        env.log.error({ err: error }, 'job failed');
      }
    }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
