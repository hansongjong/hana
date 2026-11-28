// POST /api/admin/coupon/:code — Hana voids a coupon (issued by mistake, shop left, abuse).
// Auth: authorization: Bearer <ADMIN_KEY>. Body: { status: 'void' }
// A coupon that was already used cannot be voided; the use stays in the settlement record.
import { json, adminGate, readJson, CODE_RE } from '../../../../lib/hana.js';

export async function onRequestPost({ params, request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;

  const code = String(params.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return json({ ok: false, error: 'bad_code' }, 400);
  const b = await readJson(request);
  if (!b || b.status !== 'void') return json({ ok: false, error: 'bad_status' }, 400);

  const c = await env.DB.prepare(
    `SELECT c.status, (SELECT 1 FROM shop_redemptions r WHERE r.code = c.code) AS used FROM coupons c WHERE c.code = ?`
  ).bind(code).first();
  if (!c) return json({ ok: false, error: 'not_found' }, 404);
  if (c.used) return json({ ok: false, error: 'already_used' }, 409);

  await env.DB.prepare(`UPDATE coupons SET status = 'void' WHERE code = ?`).bind(code).run();
  return json({ ok: true, code, status: 'void' });
}
