import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../shared/api/client';
import { useTenant } from '../../shared/tenant';
import type { Hall } from './types';

// Restoran sozlamalari: stollar (zal bo'yicha) va xizmat haqi foizi
export function RestaurantSettings() {
  const qc = useQueryClient();
  const tenant = useTenant();
  const hall = useQuery({ queryKey: ['rest-hall'], queryFn: () => api<Hall>('/v1/rest/hall') });
  const [name, setName] = useState('');
  const [zone, setZone] = useState('Zal');
  const [pct, setPct] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const done = () => { void qc.invalidateQueries({ queryKey: ['rest-hall'] }); setMsg(''); };
  const fail = (e: unknown) => setMsg(e instanceof ApiError ? e.message : 'Xato');
  const add = useMutation({
    mutationFn: () => api('/v1/rest/tables', { method: 'POST', body: JSON.stringify({ name: name.trim(), zone: zone.trim() }) }),
    onSuccess: () => { setName(''); done(); }, onError: fail,
  });
  const archive = useMutation({
    mutationFn: (id: string) => api(`/v1/rest/tables/${id}`, { method: 'PATCH', body: JSON.stringify({ archived: true }) }),
    onSuccess: done, onError: fail,
  });
  const saveService = useMutation({
    mutationFn: () => api('/v1/settings', { method: 'PATCH', body: JSON.stringify({ service_pct: Number(pct) }) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settings'] }); setPct(null); setMsg('Saqlandi'); }, onError: fail,
  });
  const current = tenant.data?.settings.service_pct ?? 0;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Restoran</h2>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); saveService.mutate(); }}>
        <label className="field" style={{ flex: 1, margin: 0 }}><span className="muted" style={{ fontSize: 13 }}>Xizmat haqi (%)</span>
          <input className="input" type="number" min={0} max={30} value={pct ?? String(current)} onChange={(e) => setPct(e.target.value)} /></label>
        {pct !== null && <button className="btn btn-primary" disabled={saveService.isPending}>Saqlash</button>}
      </form>
      <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Stollar</h3>
      <div className="list">
        {hall.data?.tables.map((t) => (
          <div key={t.id} className="row" style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
            <span style={{ flex: 1 }}><b>{t.name}</b> <small className="muted">{t.zone} · {t.seats} kishi</small></span>
            <button className="btn btn-ghost btn-icon" aria-label={`${t.name} ni o'chirish`} disabled={archive.isPending}
              onClick={() => { if (confirm(`${t.name} o'chirilsinmi?`)) archive.mutate(t.id); }}><Trash2 size={17} /></button>
          </div>
        ))}
        {hall.data?.tables.length === 0 && <p className="muted">Hali stol yo'q. Pastda qo'shing: masalliqlar, retsept va menyu Tovarlar bo'limida.</p>}
      </div>
      <form className="toolbar" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(); }}>
        <input className="input" aria-label="Stol nomi" placeholder="Stol nomi: 1, VIP-2…" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" aria-label="Zal" placeholder="Zal" value={zone} onChange={(e) => setZone(e.target.value)} style={{ maxWidth: 130 }} />
        <button className="btn" disabled={add.isPending || !name.trim()}><Plus size={17} aria-hidden />Stol</button>
      </form>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
