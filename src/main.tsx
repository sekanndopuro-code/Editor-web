import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { installViewportGuard } from './utils/viewportGuard';
import { runTempStorageMigration } from './utils/tempStorageMigration';

installViewportGuard();

void runTempStorageMigration().finally(() => {
  createRoot(document.getElementById('root')!).render(<App />);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => {});
  });
}

try {
  const orientation = screen?.orientation as
    | (ScreenOrientation & { lock?: (orientation: string) => Promise<void> })
    | undefined;
  if (orientation && typeof orientation.lock === 'function') {
    void orientation.lock('landscape').catch(() => {});
  }
} catch {}
