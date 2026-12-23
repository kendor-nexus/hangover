import path from 'node:path';
import { isTimeZone } from '@hangover/shared';
import type { ExternalMode } from './external/index.ts';

/** Version in the code; images carry the release version in APP_VERSION (docs/01-devplan.md). */
const DEV_VERSION = '0.0.0-dev';

export type Config = {
  version: string;
  host: string;
  port: number;
  dataDir: string;
  baseUrl: string;
  timeZone: string;
  externalServices: ExternalMode;
};

/** IANA name such as Europe/Zurich that Intl knows; no offsets like +01:00. */
const isIanaZone = (zone: string) => /^[A-Za-z][\w+-]*(\/[\w+-]+)*$/.test(zone) && isTimeZone(zone);

/** Reads the environment variables listed in docs/06-cicd.md; wrong values stop the start. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a port number, got "${env.PORT}"`);
  }
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(baseUrl)) {
    throw new Error(
      `BASE_URL must be an address like https://hangover.example.org, got "${env.BASE_URL}"`,
    );
  }
  const external = env.EXTERNAL_SERVICES || 'live';
  if (external !== 'live' && external !== 'fake') {
    throw new Error(`EXTERNAL_SERVICES must be live or fake, got "${external}"`);
  }
  const timeZone = env.TZ || 'Europe/Zurich';
  if (!isIanaZone(timeZone)) {
    throw new Error(`TZ must be an IANA time zone like Europe/Zurich, got "${env.TZ}"`);
  }
  return {
    version: env.APP_VERSION || DEV_VERSION,
    host: env.HOST || '127.0.0.1',
    port,
    dataDir: path.resolve(env.DATA_DIR || 'data'),
    baseUrl,
    timeZone,
    externalServices: external,
  };
}
