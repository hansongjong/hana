// GET /api/admin/settlement?month=YYYY-MM[&shop_id=N] — monthly settlement basis per shop, from the coupon_check view.
// Auth: authorization: Bearer <ADMIN_KEY>.
// Month is KST. A use belongs to the month of the shop's registration, or of the traveler's report when the shop never registered.
// fee = settle_amount × commission_pct / 100 × fee_multiplier (×2 when only the traveler reported: shop did not register the use).
// 'mismatch' rows (shop and traveler amounts differ) are listed but not summed: Hana checks the receipt first.
import { json, adminGate } from '../../../lib/hana.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function onRequestGet({ request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;

  const url = new URL(request.url);
  const month = url.searchParams.get('month') || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  if (!MONTH_RE.test(month)) return json({ ok: false, error: 'bad_month' }, 400);
  const shopFilter = url.searchParams.get('shop_id');
  const shopId = shopFilter ? Number(shopFilter) : null;
  if (shopFilter && !Number.isInteger(shopId)) return json({ ok: false, error: 'bad_shop' }, 400);

  // used_at is stored in UTC by SQLite; shift to KST before taking the month.
  const { results } = await env.DB.prepare(
    `SELECT k.code, k.shop_id, s.shop_name, k.source, k.state, k.fee_multiplier, k.settle_amount, k.commission_pct,
            k.shop_amount, k.traveler_amount,
            strftime('%Y-%m-%dT%H:%M:%SZ', COALESCE(k.redeemed_at, k.reported_at)) AS used_at
     FROM coupon_check k JOIN shop_registrations s ON s.id = k.shop_id
     WHERE k.state != 'unused'
       AND strftime('%Y-%m', datetime(COALESCE(k.redeemed_at, k.reported_at), '+9 hours')) = ?
       AND (? IS NULL OR k.shop_id = ?)
     ORDER BY k.shop_id, used_at`
  ).bind(month, shopId, shopId).all();

  const shops = new Map();
  for (const r of results || []) {
    const pct = r.commission_pct == null ? null : Number(r.commission_pct);
    const fee = r.state === 'mismatch' || pct == null ? null : Math.round(r.settle_amount * pct / 100 * r.fee_multiplier);
    const row = { code: r.code, used_at: r.used_at, state: r.state, source: r.source, shop_amount: r.shop_amount,
                  traveler_amount: r.traveler_amount, settle_amount: r.settle_amount, commission_pct: pct,
                  fee_multiplier: r.fee_multiplier, fee };
    let s = shops.get(r.shop_id);
    if (!s) {
      s = { shop_id: r.shop_id, shop_name: r.shop_name, uses: 0, matched: 0, shop_only: 0, traveler_only: 0, mismatch: 0,
            sales_krw: 0, fee_krw: 0, needs_check: 0, rows: [] };
      shops.set(r.shop_id, s);
    }
    s.uses += 1;
    s[r.state] += 1;
    if (fee == null) s.needs_check += 1;
    else { s.sales_krw += r.settle_amount; s.fee_krw += fee; }
    s.rows.push(row);
  }

  const list = [...shops.values()];
  const total = list.reduce((a, s) => ({ uses: a.uses + s.uses, sales_krw: a.sales_krw + s.sales_krw, fee_krw: a.fee_krw + s.fee_krw, needs_check: a.needs_check + s.needs_check }),
                            { uses: 0, sales_krw: 0, fee_krw: 0, needs_check: 0 });
  return json({ ok: true, month, timezone: 'Asia/Seoul', total, shops: list });
}
