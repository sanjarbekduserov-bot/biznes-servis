import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';
import type { Permission } from '../lib/rbac.js';

// Hujjat faoliyati (054): izohlar, fayllar, tarix. Hujjat turi → kerakli ruxsat (shu hujjatni ko'ra oladigan kishi).
export const DOC_PERMS = {
  product: 'product.read', customer: 'debt.read', supplier: 'purchase.create', sale: 'sale.read_all',
  purchase: 'purchase.create', crm_contact: 'crm.read', crm_order: 'crm.read', project: 'projects.manage',
  quote: 'quote.manage', employee: 'staff.manage',
} as const satisfies Record<string, Permission>;
const Entity = z.enum(Object.keys(DOC_PERMS) as [keyof typeof DOC_PERMS, ...(keyof typeof DOC_PERMS)[]]);
const Doc = z.object({ entity: Entity, id: z.string().uuid() });

// Fayl turi boshidagi baytlardan (kengaytma yoki brauzer aytgan turga ishonilmaydi)
export function sniffMime(b: Buffer, name: string): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  // xlsx/docx — zip arxiv; qaysi biri — ichidagi papka nomidan
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    const head = b.toString('latin1', 0, Math.min(b.length, 64_000));
    if (head.includes('xl/')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (head.includes('word/')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (/\.xlsx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (/\.docx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return null;
}

export async function docRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Ruxsat hujjat turiga qarab
  const guard = async (req: FastifyRequest) => {
    await app.authenticate(req);
    const entity = (req.params as { entity?: string }).entity as keyof typeof DOC_PERMS | undefined;
    const need = entity ? DOC_PERMS[entity] : undefined;
    if (!need) throw new AppError(400, 'invalid_entity');
    if (!req.auth!.perms.includes(need)) throw new AppError(403, 'forbidden', undefined, { need: [need] });
  };

  r.get('/docs/:entity/:id', { preHandler: guard, schema: { params: Doc } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) =>
      (await tx.query('SELECT doc_activity($1, $2) AS r', [req.params.entity, req.params.id])).rows[0].r));

  r.post('/docs/:entity/:id/comments', {
    preHandler: guard,
    schema: { params: Doc, body: z.object({ body: z.string().trim().min(1).max(2000) }) },
  }, async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) =>
    callFn(tx, 'doc_comment_add', { entity: req.params.entity, entity_id: req.params.id, body: req.body.body }))));

  r.delete('/docs/:entity/:id/comments/:cid', {
    preHandler: guard,
    schema: { params: Doc.extend({ cid: z.string().uuid() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT doc_comment_delete($1, $2, $3) AS r', [req.params.entity, req.params.id, req.params.cid])).rows[0].r));

  // Fayl: JSON ichida base64 (5 MB fayl ≈ 6,7 MB matn)
  r.post('/docs/:entity/:id/files', {
    preHandler: guard,
    bodyLimit: 7_200_000,
    schema: { params: Doc, body: z.object({ name: z.string().trim().min(1).max(200), data: z.string().min(4).max(7_000_000) }) },
  }, async (req, reply) => {
    const bin = Buffer.from(req.body.data, 'base64');
    if (bin.length === 0 || bin.length > 5 * 1024 * 1024) throw new AppError(400, 'file_too_big');
    const mime = sniffMime(bin, req.body.name);
    if (!mime) throw new AppError(400, 'file_type');
    const name = req.body.name.replace(/[\\/\u0000-\u001f"]/g, '_');
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) =>
      callFn(tx, 'doc_file_add', { entity: req.params.entity, entity_id: req.params.id, name, mime, data: bin.toString('base64') })));
  });

  r.get('/docs/:entity/:id/files/:fid', {
    preHandler: guard,
    schema: { params: Doc.extend({ fid: z.string().uuid() }) },
  }, async (req, reply) => {
    const f = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT name, mime, data FROM doc_files
       WHERE id = $1 AND entity = $2 AND entity_id = $3 AND deleted_at IS NULL`, [req.params.fid, req.params.entity, req.params.id])).rows[0]);
    if (!f) throw new AppError(404, 'not_found');
    // Faqat yuklab olish (attachment) — brauzer faylni sahifa sifatida ochmaydi
    return reply
      .header('content-type', f.mime)
      .header('content-disposition', `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(f.name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(f.data as Buffer);
  });

  r.delete('/docs/:entity/:id/files/:fid', {
    preHandler: guard,
    schema: { params: Doc.extend({ fid: z.string().uuid() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT doc_file_delete($1, $2, $3) AS r', [req.params.entity, req.params.id, req.params.fid])).rows[0].r));
}
