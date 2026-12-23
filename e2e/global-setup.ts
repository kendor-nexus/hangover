import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE_URL, PORT, ROOT, STATE_FILE } from './support.ts';

/**
 * Starts the built server (npm run build) with an empty data folder, reads the invitation link
 * of the administrator from its log as after a fresh installation, and signs him in.
 */
export default async function globalSetup() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'hangover-e2e-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'server/dist/main.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      BASE_URL,
      TZ: 'Europe/Zurich',
      // Wikimedia and other external services answer from fakes, without network (docs/05-test.md).
      EXTERNAL_SERVICES: 'fake',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const inviteUrl = await new Promise<string>((resolve, reject) => {
    let log = '';
    server.stdout.on('data', (chunk: Buffer) => {
      log += chunk.toString();
      const line = log.split('\n').find((l) => l.includes('invitation link for the administrator'));
      if (line) resolve((JSON.parse(line) as { inviteUrl: string }).inviteUrl);
    });
    server.on('exit', (code) =>
      reject(new Error(`Server ended with ${code}; run npm run build first`)),
    );
    setTimeout(() => reject(new Error('No invitation link in the log of the server')), 20_000);
  });
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(`${BASE_URL}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const response = await fetch(`${BASE_URL}/api/auth/invite/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: new URL(inviteUrl).hash.slice(1) }),
  });
  const cookie = response.headers.get('set-cookie') ?? '';
  const session = /hangover_session=([^;]+)/.exec(cookie)?.[1];
  if (!session) throw new Error('The administrator could not sign in');
  mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ adminSession: session }));

  return async () => {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    rmSync(dataDir, { recursive: true, force: true });
  };
}
