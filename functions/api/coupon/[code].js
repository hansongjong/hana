// GET /api/coupon/:code — public coupon status for the /c/:code page.
// Shows only what is printed on the coupon anyway. Never returns the traveler's email.
import { json, CODE_RE, loadCoupon } from '../../../lib/hana.js';

export async function onRequestGet({ params, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_ready' }, 503);
  const code = String(params.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return json({ ok: false, error: 'bad_code' }, 400);
  const c = await loadCoupon(env.DB, code);
  if (!c) return json({ ok: false, error: 'not_found' }, 404);
  const p = c.p;
  return json({
    ok: true,
    code: c.code,
    type: c.type,
    lang: c.lang,
    shop: { ko: p.shop_ko || c.shop_name, en: p.shop_en || null, area: p.area || null },
    offer: {
      percent: p.percent ?? null, amount: p.amount ?? null,
      gift_ko: p.gift_ko ?? null, gift_en: p.gift_en ?? null,
      bogo_ko: p.bogo_ko ?? null, bogo_en: p.bogo_en ?? null,
      set_ko: p.set_ko ?? null, set_en: p.set_en ?? null, set_regular: p.set_regular ?? null, set_price: p.set_price ?? null,
      time_from: p.time_from ?? null, time_to: p.time_to ?? null,
      min_spend: p.min_spend ?? null, excluded: p.excluded ?? null
    },
    valid_until: p.valid_until || null,
    expired: c.expired,
    void: c.status === 'void',
    shop_registered: !!c.redeemed_at,
    redeemed_at: c.redeemed_at || null,
    traveler_reported: !!c.reported_at
  });
}
