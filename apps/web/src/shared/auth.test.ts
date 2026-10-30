import { describe, expect, it } from 'vitest';
import type { AuthResult } from '@biznes/schemas';
import { useAuth } from './auth';
import { put } from './offline/idb';

const tick = () => new Promise((r) => setTimeout(r, 0));
const login: AuthResult = {
  access_token: 'tok', expires_in: 900,
  user: { id: 'u1', name: 'Aziza', role: 'cashier', tenant_id: 't1', permissions: ['sale.create'] },
};

describe('oflayn kirish', () => {
  it('kirgandan keyin profil saqlanadi va internetsiz tiklanadi (tokensiz)', async () => {
    useAuth.getState().set(login);
    await tick();
    useAuth.setState({ token: null, user: null, offline: false });   // ilova qayta ochildi
    expect(await useAuth.getState().restoreOffline()).toBe(true);
    const s = useAuth.getState();
    expect(s.user?.name).toBe('Aziza');
    expect(s.token).toBeNull();
    expect(s.offline).toBe(true);
    expect(s.can('sale.create')).toBe(true);
  });

  it('chiqishdan keyin tiklanmaydi', async () => {
    useAuth.getState().set(login);
    await tick();
    useAuth.getState().clear();
    await tick();
    expect(await useAuth.getState().restoreOffline()).toBe(false);
    expect(useAuth.getState().user).toBeNull();
  });

  it('7 kundan eski profil tiklanmaydi', async () => {
    await put('kv', 'auth:last', { user: login.user, saved_at: Date.now() - 8 * 86_400_000 });
    useAuth.setState({ token: null, user: null, offline: false });
    expect(await useAuth.getState().restoreOffline()).toBe(false);
  });
});
