import { useRef, useState } from 'react';
import { FileText, History, Image as ImageIcon, MessageSquare, Paperclip, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, apiBlob, post } from './api/client';
import { useAuth } from './auth';
import { som } from './format';

// Hujjat faoliyati (054, ERPNext: comments, attachments, timeline): izohlar, fayllar va o'zgarishlar tarixi.
// Tovar, mijoz, ta'minotchi, sotuv, kirim, CRM, loyiha, taklif, xodim oynalarida ishlatiladi.
export type DocEntity = 'product' | 'customer' | 'supplier' | 'sale' | 'purchase' | 'crm_contact' | 'crm_order' | 'project' | 'quote' | 'employee';
interface Comment { id: string; body: string; at: string; user_id: string; user_name: string | null }
interface DocFile { id: string; name: string; mime: string; size: number; at: string; user_id: string; user_name: string | null }
interface Hist { action: string; at: string; user_name: string | null; data: Record<string, unknown> }
interface Activity { comments: Comment[]; files: DocFile[]; history: Hist[] }

// Tarixdagi amallar nomi (qolganlari — kodi bilan)
const ACTIONS: Record<string, string> = {
  'product.create': 'Tovar yaratildi', 'product.update': "Tovar o'zgartirildi", 'product.pack': "Qadoq o'zgartirildi",
  'product.barcode_add': "Shtrix-kod qo'shildi", 'product.barcode_remove': "Shtrix-kod o'chirildi", 'product.usd': 'Dollar narx',
  'product.variants': 'Variantlar yaratildi', 'product.recipe': 'Retsept', 'stock.adjust': 'Qoldiq tuzatildi',
  'sale.create': 'Sotildi', 'sale.cancel': 'Sotuv bekor qilindi', 'sale.return': 'Qaytarildi', 'sale.usd': "Dollar bilan to'landi",
  'purchase.create': 'Kirim qilindi', 'supplier.create': "Ta'minotchi qo'shildi", 'bonus.adjust': "Bonus o'zgardi",
  'crm.contact.create': "Kontakt qo'shildi", 'crm.contact.update': "Kontakt o'zgartirildi", 'crm.activity': 'Vazifa',
  'crm.activity.done': 'Vazifa bajarildi', 'crm.order.create': 'Buyurtma yaratildi', 'crm.order.update': "Buyurtma o'zgardi",
  'crm.payment': "To'lov", 'proj.save': 'Loyiha saqlandi', 'proj.task': 'Vazifa', 'proj.task_delete': "Vazifa o'chirildi",
  'doc.file': 'Fayl biriktirildi', 'doc.file_delete': "Fayl o'chirildi", 'doc.comment_delete': "Izoh o'chirildi",
};
// Tarixda ko'rsatiladigan qiymatlar (pul — so'mda)
const FIELDS: Record<string, string> = {
  name: 'nomi', sell_price: 'sotuv narxi', buy_price: 'kirim narxi', total: 'jami', amount: 'summa', actual_stock: 'qoldiq',
  reason: 'sabab', code: 'kod', category: 'toifa', min_stock: 'min. qoldiq', usd_price: '$ narx', stage: 'bosqich', size: 'hajm',
};
const MONEY = new Set(['sell_price', 'buy_price', 'total', 'amount']);
const histText = (d: Record<string, unknown>) => Object.entries(d)
  .filter(([k, v]) => FIELDS[k] && v !== null && v !== '' && typeof v !== 'object')
  .slice(0, 4)
  .map(([k, v]) => `${FIELDS[k]}: ${k === 'size' ? kb(Number(v)) : MONEY.has(k) && typeof v === 'number' ? som(v) : String(v)}`).join(' · ');

const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");

// Telefon rasmi ko'pincha 5 MB dan katta — 1600 px gacha kichraytirib JPEG qilamiz
async function shrinkImage(f: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 1_500_000) return f;
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b ?? f), 'image/jpeg', 0.85));
}
const toBase64 = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] ?? '');
  r.onerror = () => rej(new Error('read'));
  r.readAsDataURL(b);
});

export function DocActivity({ entity, id, defaultOpen = false }: { entity: DocEntity; id: string; defaultOpen?: boolean }) {
  const qc = useQueryClient();
  const me = useAuth((s) => s.user);
  const boss = me?.role === 'owner' || me?.role === 'manager';
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<'notes' | 'history'>('notes');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const base = `/v1/docs/${entity}/${id}`;
  const q = useQuery({ queryKey: ['doc', entity, id], queryFn: () => api<Activity>(base), enabled: open });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['doc', entity, id] });
  const add = useMutation({ mutationFn: () => post(`${base}/comments`, { body: text.trim() }),
    onSuccess: () => { setText(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const del = useMutation({ mutationFn: (path: string) => api(path, { method: 'DELETE' }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      const b = await shrinkImage(f);
      if (b.size > 5 * 1024 * 1024) throw new ApiError(400, 'file_too_big', 'Fayl juda katta — 5 MB gacha');
      const name = b === f ? f.name : f.name.replace(/\.[^.]+$/, '') + '.jpg';
      return post(`${base}/files`, { name, data: await toBase64(b) }, undefined, 60_000);
    },
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)),
  });
  const openFile = async (f: DocFile) => {
    try {
      const blob = await apiBlob(`${base}/files/${f.id}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Rasm va PDF — yangi oynada ko'rish; Excel/Word — yuklab olish
      if (/^image\/|pdf$/.test(f.mime)) a.target = '_blank'; else a.download = f.name;
      a.rel = 'noopener';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { setMsg(errText(e)); }
  };
  const d = q.data;
  const count = d ? d.comments.length + d.files.length : 0;
  return (
    <section className="doc-act">
      <button type="button" className="doc-act-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MessageSquare size={16} aria-hidden /> Izohlar, fayllar va tarix{d && count > 0 ? <span className="badge">{count}</span> : null}
        <span className="muted" aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="doc-act-body">
          <div className="cats" role="tablist">
            <button type="button" role="tab" className="btn chip" aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}><Paperclip size={15} aria-hidden />Izoh va fayl</button>
            <button type="button" role="tab" className="btn chip" aria-pressed={tab === 'history'} onClick={() => setTab('history')}><History size={15} aria-hidden />Tarix</button>
          </div>
          {msg && <p className="error" role="alert">{msg}</p>}
          {q.isError && <p className="error">{errText(q.error)}</p>}
          {tab === 'notes' && (
            <>
              <div className="doc-act-add">
                <textarea className="input" rows={2} maxLength={2000} placeholder="Izoh yozing…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Izoh" />
                <div className="toolbar" style={{ margin: 0 }}>
                  <button type="button" className="btn btn-primary" disabled={!text.trim() || add.isPending} onClick={() => add.mutate()}>Yozish</button>
                  <button type="button" className="btn" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
                    <Paperclip size={16} aria-hidden />{upload.isPending ? 'Yuklanmoqda…' : 'Fayl'}</button>
                  <input ref={fileRef} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf,.xlsx,.docx"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f); }} />
                </div>
                <small className="muted">Rasm, PDF, Excel yoki Word — 5 MB gacha (katta rasm o'zi kichraytiriladi).</small>
              </div>
              {d && d.files.length > 0 && (
                <ul className="doc-files">
                  {d.files.map((f) => (
                    <li key={f.id}>
                      <button type="button" className="doc-file" onClick={() => void openFile(f)}>
                        {f.mime.startsWith('image/') ? <ImageIcon size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
                        <span><b>{f.name}</b><small className="muted">{kb(f.size)} · {f.user_name ?? ''} · {when(f.at)}</small></span>
                      </button>
                      {(boss || f.user_id === me?.id) && <button type="button" className="btn btn-ghost btn-icon" aria-label={`O'chirish: ${f.name}`}
                        onClick={() => { if (confirm(`"${f.name}" o'chirilsinmi?`)) del.mutate(`${base}/files/${f.id}`); }}><Trash2 size={16} /></button>}
                    </li>
                  ))}
                </ul>
              )}
              {d?.comments.map((c) => (
                <div key={c.id} className="doc-comment">
                  <div className="row"><small><b>{c.user_name ?? '—'}</b> <span className="muted">{when(c.at)}</span></small>
                    {(boss || c.user_id === me?.id) && <button type="button" className="btn btn-ghost btn-icon" aria-label="Izohni o'chirish"
                      onClick={() => { if (confirm("Izoh o'chirilsinmi?")) del.mutate(`${base}/comments/${c.id}`); }}><Trash2 size={15} /></button>}</div>
                  <p>{c.body}</p>
                </div>
              ))}
              {d && count === 0 && <p className="muted">Hali izoh yoki fayl yo'q.</p>}
            </>
          )}
          {tab === 'history' && (
            <ol className="doc-history">
              {d?.history.map((h, i) => (
                <li key={i}><span className="muted num">{when(h.at)}</span>
                  <span><b>{ACTIONS[h.action] ?? h.action}</b>{h.user_name ? ` — ${h.user_name}` : ''}
                    {histText(h.data) && <small className="muted" style={{ display: 'block' }}>{histText(h.data)}</small>}</span></li>
              ))}
              {d && d.history.length === 0 && <li className="muted">Tarix yo'q.</li>}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
