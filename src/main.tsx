import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {installViewportGuard} from './utils/viewportGuard.ts';

installViewportGuard();

createRoot(document.getElementById('root')!).render(<App />);

// PWA: オフライン起動 & ホーム画面アプリ化 (public/sw.js)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => {
        /* 登録に失敗しても通常のWebとして動くので無視 */
      });
  });
}

// Android PWA / 対応ブラウザ向け: 横画面固定をリクエスト（非対応の iOS/iPadOS では無視される）
try {
  const orientation = screen?.orientation as
    | (ScreenOrientation & { lock?: (orientation: string) => Promise<void> })
    | undefined;
  if (orientation && typeof orientation.lock === 'function') {
    void orientation.lock('landscape').catch(() => {
      /* iOS Safari や通常タブなど非対応環境では無視 */
    });
  }
} catch {
  /* ignore */
}
