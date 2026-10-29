import { useEffect, useRef, useState } from 'react';

// Kamera bilan shtrix-kod (TZ 1.0, 6.7): Android Chrome'da BarcodeDetector,
// iPhone Safari va boshqalarda ZXing (kerak bo'lganda yuklanadi).
interface Props { onCode: (code: string) => void; onClose: () => void; continuous?: boolean }

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global {
  interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector }
}
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

export function CameraScanner({ onCode, onClose, continuous = true }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const last = useRef({ code: '', at: 0 });
  const cb = useRef(onCode);
  cb.current = onCode;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    let zxingControls: { stop: () => void } | null = null;

    const hit = (code: string) => {
      const now = Date.now();
      if (code === last.current.code && now - last.current.at < 1500) return; // bir kodni ketma-ket qayta o'qimaslik
      last.current = { code, at: now };
      navigator.vibrate?.(60);
      cb.current(code);
      if (!continuous) close.current();
    };

    (async () => {
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          const v = video.current!;
          v.srcObject = stream;
          await v.play();
          const det = new window.BarcodeDetector({ formats: FORMATS });
          const loop = async () => {
            if (stop) return;
            try {
              const codes = await det.detect(v);
              if (codes[0]?.rawValue) hit(codes[0].rawValue);
            } catch { /* kadr tayyor emas */ }
            setTimeout(() => void loop(), 150);
          };
          void loop();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          const reader = new BrowserMultiFormatReader();
          zxingControls = await reader.decodeFromVideoDevice(undefined, video.current!, (res) => {
            if (res && !stop) hit(res.getText());
          });
        }
      } catch (e) {
        const name = (e as { name?: string }).name;
        setError(name === 'NotAllowedError'
          ? "Kameraga ruxsat berilmadi. Kodni qo'lda yozing yoki brauzer sozlamalarida ruxsat bering."
          : "Kamera ochilmadi. USB skaner yoki qo'lda kiritishdan foydalaning.");
      }
    })();

    return () => {
      stop = true;
      zxingControls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [continuous]);

  return (
    <div className="scanner" role="dialog" aria-label="Shtrix-kod skaneri">
      <video ref={video} playsInline muted />
      <div className="scanner-frame" aria-hidden="true" />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" onClick={onClose}>Yopish</button>
    </div>
  );
}
