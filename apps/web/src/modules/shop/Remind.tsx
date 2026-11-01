import { useEffect, useState } from 'react';
import { Copy, ExternalLink, MessageCircle, MessageSquareText, RefreshCw, Send, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { agoText, fillTemplate, smsHref, telegramHref, whatsappHref } from '../../shared/reminder';

// Qarz eslatmasi (056): tayyor matn → kassir telefonidan SMS / Telegram / WhatsApp. Yuborilgani jurnalga yoziladi
// (qarzlar ro'yxatida "eslatildi 2 kun oldin"). Matnda mijozning qarz holati sahifasi havolasi bor.
type Channel = 'sms' | 'telegram' | 'whatsapp' | 'copy';
interface Hist { created_at: string; channel: string; balance: number; user_name: string | null }
const CH: Record<string, string> = { sms: 'SMS', telegram: 'Telegram', whatsapp: 'WhatsApp', call: "Qo'ng'iroq", copy: 'Nusxa' };

export function RemindSheet({ debt, onClose }: {
  debt: { customer_id: string; name: string; phone: string | null; balance: number; due_date: string | null }; onClose: () => void;
}) {
  const qc = useQueryClient();
  const tenant = useTenant().data;
  const [token, setToken] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  const [msg, setMsg] = useState('');
  const hist = useQuery({ queryKey: ['debt-reminders', debt.customer_id], queryFn: () => api<Hist[]>(`/v1/debts/${debt.customer_id}/reminders`) });
  const getLink = useMutation({
    mutationFn: (renew: boolean) => post<{ token: string }>(`/v1/debts/${debt.customer_id}/link`, { renew }),
    onSuccess: (r, renew) => { setToken(r.token); if (renew) setMsg("Havola yangilandi — eski havola endi ochilmaydi."); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  useEffect(() => { getLink.mutate(false); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const link = token ? `${location.origin}${location.pathname}#/qarz/${token}` : '';
  const s = tenant?.settings;
  // Kassir matnni o'zgartirmagan bo'lsa — shablondan (havola kelganda yangilanadi)
  useEffect(() => {
    if (!edited && link) setText(fillTemplate(s?.debt_template, { name: debt.name, balance: debt.balance, due: debt.due_date,
      shop: tenant?.name ?? '', link, card: s?.pay_card, phone: s?.contact_phone }));
  }, [link, edited, s?.debt_template, s?.pay_card, s?.contact_phone, tenant?.name, debt]);
  const log = useMutation({
    mutationFn: (channel: Channel) => post(`/v1/debts/${debt.customer_id}/remind`, { channel, text }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['debts'] }); void qc.invalidateQueries({ queryKey: ['debt-reminders', debt.customer_id] }); },
  });
  const go = (channel: Channel) => {
    if (!text.trim()) return;
    log.mutate(channel);
    if (channel === 'copy') { void navigator.clipboard?.writeText(text).then(() => setMsg('Matn nusxalandi — istalgan joyga qo\'ying.')); return; }
    const href = channel === 'sms' ? smsHref(debt.phone, text) : channel === 'whatsapp' ? whatsappHref(debt.phone, text) : telegramHref(link, text);
    window.open(href, channel === 'sms' ? '_self' : '_blank', 'noopener');
  };
  const last = hist.data?.[0];
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Qarz eslatmasi">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Eslatish: {debt.name}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 10px' }}>Qarz: <b className="num">{som(debt.balance)}</b>{debt.phone ? ` · ${debt.phone}` : ' · telefon yo\'q'}
          {last ? ` · oxirgi eslatma ${agoText(last.created_at)} (${CH[last.channel] ?? last.channel})` : ''}</p>
        <textarea className="input" rows={6} value={text} onChange={(e) => { setText(e.target.value); setEdited(true); }} aria-label="Eslatma matni"
          placeholder={getLink.isPending ? 'Tayyorlanmoqda…' : ''} />
        <div className="remind-actions">
          <button className="btn btn-primary" disabled={!text || !debt.phone} onClick={() => go('sms')}><MessageSquareText size={18} aria-hidden />SMS</button>
          <button className="btn" disabled={!text || !link} onClick={() => go('telegram')}><Send size={18} aria-hidden />Telegram</button>
          <button className="btn" disabled={!text || !debt.phone} onClick={() => go('whatsapp')}><MessageCircle size={18} aria-hidden />WhatsApp</button>
          <button className="btn" disabled={!text} onClick={() => go('copy')}><Copy size={18} aria-hidden />Nusxa</button>
        </div>
        <small className="muted">SMS va WhatsApp telefoningizdan yuboriladi (tarif bo'yicha). Telegram'da kontaktni o'zingiz tanlaysiz.</small>
        {msg && <p className="muted" role="status">{msg}</p>}
        {link && (
          <div className="toolbar" style={{ marginTop: 10 }}>
            <a className="btn btn-ghost" href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden />Mijoz sahifasi</a>
            <button className="btn btn-ghost" disabled={getLink.isPending} onClick={() => { if (confirm('Yangi havola yaratilsinmi? Eski havola ishlamay qoladi.')) { setEdited(false); getLink.mutate(true); } }}>
              <RefreshCw size={16} aria-hidden />Havolani yangilash</button>
          </div>
        )}
        {(hist.data?.length ?? 0) > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary className="muted">Eslatmalar tarixi ({hist.data!.length})</summary>
            <ul className="doc-history" style={{ marginTop: 8 }}>
              {hist.data!.map((h, i) => <li key={i}><span className="muted num">{new Date(h.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                <span>{CH[h.channel] ?? h.channel} · {som(h.balance)}{h.user_name ? ` — ${h.user_name}` : ''}</span></li>)}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
