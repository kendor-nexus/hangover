// `npm run dev`: API server with restart on changes, and the Vite dev server for the UI.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

const children = [
  spawn(process.execPath, ['--env-file-if-exists=.env', '--watch', 'server/src/main.ts'], {
    cwd: path('..'),
    // Invitation links of the log lead to the UI of Vite; a BASE_URL of the shell wins.
    env: { BASE_URL: 'http://localhost:5173', ...process.env },
    stdio: 'inherit',
  }),
  spawn(process.execPath, [path('../node_modules/vite/bin/vite.js')], {
    cwd: path('../web'),
    stdio: 'inherit',
  }),
];

// One ends, both end.
for (const child of children) {
  child.on('exit', (code) => {
    for (const other of children) other.kill();
    process.exitCode ||= code ?? 0;
  });
}
