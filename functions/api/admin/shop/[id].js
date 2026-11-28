// POST /api/admin/shop/:id — Hana moves a shop registration through its states.
// Auth: authorization: Bearer <ADMIN_KEY>.
// Body: { status: 'contacted' | 'partner' | 'declined' | 'deleted', pin? }
//   partner  → requires pin (4-8 digits). Stores pin_hash = sha256("<shop_id>:<pin>"). The PIN itself is never stored.
//              Also accepted for an existing partner to rotate the PIN.
//   deleted  → wipes contact and business fields (the shop asked us to forget them) and keeps the row for coupon history.
import { json, adminGate, readJson, sha256, PIN_RE } from '../../../../lib/hana.js';

const STATES = new Set(['contacted', 'partner', 'declined', 'deleted']);

export async function onRequestPost({ params, request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return json({ ok: false, error: 'bad_id' }, 400);
  const b = await readJson(request);
  if (!b || !STATES.has(b.status)) return json({ ok: false, error: 'bad_status' }, 400);

  const shop = await env.DB.prepare(`SELECT id, status FROM shop_registrations WHERE id = ?`).bind(id).first();
  if (!shop) return json({ ok: false, error: 'not_found' }, 404);
  if (shop.status === 'deleted') return json({ ok: false, error: 'deleted' }, 409);

  if (b.status === 'partner') {
    const pin = String(b.pin || '').trim();
    if (!PIN_RE.test(pin)) return json({ ok: false, error: 'bad_pin' }, 400);
    const hash = await sha256(`${id}:${pin}`);
    await env.DB.prepare(`UPDATE shop_registrations SET status = 'partner', pin_hash = ? WHERE id = ?`).bind(hash, id).run();
    return json({ ok: true, id, status: 'partner' });
  }

  if (b.status === 'deleted') {
    await env.DB.prepare(
      `UPDATE shop_registrations
       SET status = 'deleted', pin_hash = NULL, contact_name = '-', phone = '-', email = NULL,
           biz_no = NULL, biz_owner = NULL, biz_type = NULL, biz_item = NULL, biz_verified_at = NULL
       WHERE id = ?`
    ).bind(id).run();
    return json({ ok: true, id, status: 'deleted' });
  }

  // contacted / declined: a declined shop loses its PIN so its coupons stop redeeming.
  await env.DB.prepare(
    `UPDATE shop_registrations SET status = ?, pin_hash = CASE WHEN ? = 'declined' THEN NULL ELSE pin_hash END WHERE id = ?`
  ).bind(b.status, b.status, id).run();
  return json({ ok: true, id, status: b.status });
}
