// GET /api/admin/queue — what Hana needs to look at: new shop registrations and coupon drafts under review.
// Auth: authorization: Bearer <ADMIN_KEY>. Only Hana's own tools call this.
// Returns contact details, so it must never be exposed without the key.
import { json, adminGate } from '../../../lib/hana.js';

export async function onRequestGet({ request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;

  const [shops, drafts, partners] = await Promise.all([
    env.DB.prepare(
      `SELECT id, created_at, shop_name, category, address, hours, languages, discount, commission, conditions,
              contact_name, phone, email, referrer, biz_no, biz_owner, biz_type, biz_item, status
       FROM shop_registrations WHERE status IN ('new', 'contacted') ORDER BY id`
    ).all(),
    env.DB.prepare(
      `SELECT id, created_at, shop_id, type, payload, status FROM coupon_drafts WHERE status = 'review' ORDER BY id`
    ).all(),
    env.DB.prepare(
      `SELECT id, shop_name, category, address, (pin_hash IS NOT NULL) AS has_pin
       FROM shop_registrations WHERE status = 'partner' ORDER BY id`
    ).all()
  ]);

  const parse = s => { try { return JSON.parse(s); } catch { return {}; } };
  return json({
    ok: true,
    shops: shops.results || [],
    drafts: (drafts.results || []).map(d => ({ ...d, payload: parse(d.payload) })),
    partners: (partners.results || []).map(p => ({ ...p, has_pin: !!p.has_pin }))
  });
}
