import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './app/App';
import '@fontsource-variable/onest';
import '@fontsource-variable/unbounded';
import './styles.css';

const qc = new QueryClient({
  // React Query internet yo'qligida so'rovlarni standart holatda "pauza" qiladi — bizda oflayn rejim
  // o'zimizniki (IndexedDB navbati va kesh), shuning uchun so'rov har doim ishga tushadi va xato
  // bo'lsa ilova o'zi navbatga yozadi (e2e testi topgan: sotuv "Saqlanmoqda…" da qolib ketardi).
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: true, networkMode: 'always' },
    mutations: { networkMode: 'always' },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}><App /></QueryClientProvider>
  </StrictMode>,
);

// Service worker: ilova fayllari keshda — internet yo'q bo'lsa ham ochiladi (TZ 4.3).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js'); });
}
