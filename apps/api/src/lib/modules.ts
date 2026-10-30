// Mijozning yoqilgan modullari (tenants.modules) — 30 soniya keshlanadi.
// Admin modulni o'zgartirsa kesh darhol tozalanadi (shu jarayonda); boshqa nusxalarda 30 s ichida yangilanadi.
import type { ModuleId } from '@biznes/schemas';
export type Module = ModuleId;

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; modules: string[] }>();

export async function tenantModules(tenantId: string, load: () => Promise<string[]>): Promise<string[]> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.modules;
  const modules = await load();
  cache.set(tenantId, { at: Date.now(), modules });
  return modules;
}

export function invalidateModules(tenantId?: string) {
  if (tenantId) cache.delete(tenantId); else cache.clear();
}
