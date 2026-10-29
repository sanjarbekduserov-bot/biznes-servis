import { useEffect, useRef } from 'react';

// USB / Bluetooth skaner klaviatura kabi yozadi: belgilar juda tez (< 50 ms) keladi va Enter bilan tugaydi
// (TZ 1.0, 6.7). Odam qo'lda yozganda bu shart bajarilmaydi.
export function useBarcodeScanner(onScan: (code: string) => void, enabled = true) {
  const buf = useRef('');
  const last = useRef(0);
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const now = performance.now();
      if (now - last.current > 50) buf.current = '';
      last.current = now;
      if (e.key === 'Enter') {
        if (buf.current.length >= 6) {
          e.preventDefault();
          cb.current(buf.current);
        }
        buf.current = '';
        return;
      }
      if (e.key.length === 1 && /[0-9A-Za-z-]/.test(e.key)) buf.current += e.key;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [enabled]);
}
