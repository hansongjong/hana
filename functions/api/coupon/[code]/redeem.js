// POST /api/coupon/:code/redeem — the shop registers a use: shop PIN + amount the customer paid.
// One use per coupon. 5 wrong PINs per shop per hour locks redemption for that shop for the hour.
import { json, CODE_RE, sha256, same, readJson, loadCoupon } from '../../../../lib/hana.js';

const MAX_FAILS_PER_HOUR = 5;

export async function onRequestPost({ params, request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_ready' }, 503);
  const code = String(params.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return json({ ok: false, error: 'bad_code' }, 400);
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);

  const pin = String(body.pin || '').trim();
  const paid = Number(body.paid_amount);
  if (!/^\d{4,8}$/.test(pin)) return json({ ok: false, error: 'bad_pin' }, 400);
  if (!Number.isInteger(paid) || paid < 0 || paid > 100000000) return json({ ok: false, error: 'bad_amount' }, 400);

  const c = await loadCoupon(env.DB, code);
  if (!c) return json({ ok: false, error: 'not_found' }, 404);
  if (c.status === 'void') return json({ ok: false, error: 'void' }, 409);
  if (c.redeemed_at) return json({ ok: false, error: 'already_used', redeemed_at: c.redeemed_at }, 409);
  if (c.expired) return json({ ok: false, error: 'expired' }, 409);
  if (!c.pin_hash) return json({ ok: false, error: 'shop_not_active' }, 409);

  const fails = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM pin_failures WHERE shop_id = ? AND at > datetime('now', '-1 hour')`
  ).bind(c.shop_id).first();
  if ((fails?.n || 0) >= MAX_FAILS_PER_HOUR) return json({ ok: false, error: 'locked' }, 429);

  const h = await sha256(`${c.shop_id}:${pin}`);
  if (!same(h, c.pin_hash)) {
    await env.DB.prepare(`INSERT INTO pin_failures (shop_id) VALUES (?)`).bind(c.shop_id).run();
    return json({ ok: false, error: 'wrong_pin' }, 403);
  }

  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO shop_redemptions (code, paid_amount) VALUES (?, ?)`).bind(code, paid),
      env.DB.prepare(`UPDATE coupons SET status = 'redeemed' WHERE code = ?`).bind(code)
    ]);
  } catch {
    return json({ ok: false, error: 'already_used' }, 409);
  }
  return json({ ok: true });
}
