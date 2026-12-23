import './no-eval.ts';
import './design/tokens.css';
import './design/ui.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { reloadOnNewVersion } from './sync/release.ts';

// The service worker of the built app keeps the UI on the device (docs/03-arch.md, Sync).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  // After a release the open page moves to the new build when nothing is lost by it (N11).
  reloadOnNewVersion(navigator.serviceWorker);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
