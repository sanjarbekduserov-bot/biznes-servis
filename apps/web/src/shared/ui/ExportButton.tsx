import { useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { ApiError } from '../api/client';
import { downloadXlsx, type XCell, type XCol } from '../xlsx';

// "Excel" tugmasi: ro'yxatni (joriy filtr bilan) .xlsx qilib yuklab beradi. Ma'lumot kerak bo'lganda olinadi (barcha sahifalar).
export function ExportButton({ file, sheet, load, label = 'Excel' }: {
  file: string; sheet: string; load: () => Promise<{ cols: XCol[]; rows: XCell[][] }> | { cols: XCol[]; rows: XCell[][] }; label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async () => {
    setBusy(true); setErr('');
    try {
      const { cols, rows } = await load();
      downloadXlsx(file, sheet, cols, rows);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Yuklab bo'lmadi");
    } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void run()} title="Excel faylga yuklab olish">
        <FileSpreadsheet size={17} aria-hidden />{busy ? 'Tayyorlanmoqda…' : label}</button>
      {err && <small className="error" role="alert">{err}</small>}
    </>
  );
}
