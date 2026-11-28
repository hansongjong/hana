// POST /api/admin/draft/:id — Hana approves or rejects a coupon draft.
// Auth: authorization: Bearer <ADMIN_KEY>.
// Body: { status: 'approved', shop_id } | { status: 'rejected' }
//   approved → links the draft to a shop that is already a partner (status='partner'). Issuing (/api/issue) needs both.
import { json, adminGate, readJson } from '../../../../lib/hana.js';

export async function onRequestPost({ params, request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return json({ ok: false, error: 'bad_id' }, 400);
  const b = await readJson(request);
  if (!b || !['approved', 'rejected'].includes(b.status)) return json({ ok: false, error: 'bad_status' }, 400);

  const draft = await env.DB.prepare(`SELECT id, status, shop_id FROM coupon_drafts WHERE id = ?`).bind(id).first();
  if (!draft) return json({ ok: false, error: 'not_found' }, 404);

  if (b.status === 'rejected') {
    await env.DB.prepare(`UPDATE coupon_drafts SET status = 'rejected' WHERE id = ?`).bind(id).run();
    return json({ ok: true, id, status: 'rejected' });
  }

  const shopId = Number(b.shop_id ?? draft.shop_id);
  if (!Number.isInteger(shopId) || shopId <= 0) return json({ ok: false, error: 'bad_shop' }, 400);
  const shop = await env.DB.prepare(`SELECT id, status, pin_hash FROM shop_registrations WHERE id = ?`).bind(shopId).first();
  if (!shop) return json({ ok: false, error: 'shop_not_found' }, 404);
  if (shop.status !== 'partner' || !shop.pin_hash) return json({ ok: false, error: 'shop_not_partner' }, 409);

  await env.DB.prepare(`UPDATE coupon_drafts SET status = 'approved', shop_id = ? WHERE id = ?`).bind(shopId, id).run();
  return json({ ok: true, id, status: 'approved', shop_id: shopId });
}
