// POST /api/coupon/:code/report — the traveler says "I used it" with a receipt photo and the amount paid.
// The photo is shrunk in the browser to a JPEG data URL before upload. One report per coupon.
import { json, CODE_RE, readJson, loadCoupon } from '../../../../lib/hana.js';

const MAX_PHOTO_CHARS = 560000; // ≈ 400 KB of JPEG as base64

export async function onRequestPost({ params, request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_ready' }, 503);
  const code = String(params.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return json({ ok: false, error: 'bad_code' }, 400);
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);

  const paid = Number(body.paid_amount);
  const photo = String(body.receipt_jpeg || '');
  if (!Number.isInteger(paid) || paid < 0 || paid > 100000000) return json({ ok: false, error: 'bad_amount' }, 400);
  if (!photo.startsWith('data:image/jpeg;base64,') || photo.length > MAX_PHOTO_CHARS) return json({ ok: false, error: 'bad_photo' }, 400);

  const c = await loadCoupon(env.DB, code);
  if (!c) return json({ ok: false, error: 'not_found' }, 404);
  if (c.status === 'void') return json({ ok: false, error: 'void' }, 409);
  if (c.reported_at) return json({ ok: false, error: 'already_reported' }, 409);

  try {
    await env.DB.prepare(`INSERT INTO traveler_reports (code, paid_amount, receipt_jpeg) VALUES (?, ?, ?)`)
      .bind(code, paid, photo).run();
  } catch {
    return json({ ok: false, error: 'already_reported' }, 409);
  }
  return json({ ok: true });
}
