import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import './index.css';
import { initIosAudioUnlock } from './lib/speech';

// Arm one-time iOS Safari audio & Loa Heo Vàng unlock on first user tap
initIosAudioUnlock();

// Tự động tải lại trang 1 lần nếu iPhone/Safari giữ bộ nhớ đệm JS cũ sau khi cập nhật phiên bản mới
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    const key = 'quanthit_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 15000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  });
}

// Register Offline Service Worker + seamless OTA auto-reload on new version
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.location.protocol !== 'file:' &&
  import.meta.env.PROD
) {
  let otaReloading = false;
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || otaReloading) return;
    otaReloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL || '/';
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .then((reg) => {
        // Proactively check for OTA updates when returning to the PWA on iPhone/Android
        const checkUpdate = () => {
          reg.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkUpdate();
        });
      })
      .catch(() => {
        /* ignore SW registration errors in restricted contexts */
      });
  });
}

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15000 } } });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
