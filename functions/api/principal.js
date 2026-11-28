// POST /api/principal — a human (person or business) opens a principal account.
// Accounts belong to principals only; AIs come in later as agents issued under a principal.
// Returns the principal secret ONCE. Level starts at 0 (registered, unverified).
import { json, readJson, sha256, newPrincipalSecret, EMAIL_RE, validBizNo } from '../../lib/hana.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_ready' }, 503);
  const input = await readJson(request);
  if (!input) return json({ ok: false, error: 'bad_json' }, 400);
  if (typeof input.website === 'string' && input.website.trim() !== '') return json({ ok: true }); // honeypot
  if (input.consent !== true) return json({ ok: false, error: 'consent_required' }, 400);

  const type = input.type === 'business' ? 'business' : input.type === 'person' ? 'person' : null;
  const name = typeof input.display_name === 'string' ? input.display_name.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  let bizNo = typeof input.biz_no === 'string' ? input.biz_no.replace(/[^0-9]/g, '') : '';
  if (!type) return json({ ok: false, error: 'type_required' }, 400);
  if (!name || name.length > 60) return json({ ok: false, error: 'display_name' }, 400);
  if (!EMAIL_RE.test(email) || email.length > 120) return json({ ok: false, error: 'email' }, 400);
  if (type === 'business' && !bizNo) return json({ ok: false, error: 'biz_no_required' }, 400);
  if (bizNo) {
    if (!validBizNo(bizNo)) return json({ ok: false, error: 'biz_no_invalid' }, 400);
    bizNo = `${bizNo.slice(0, 3)}-${bizNo.slice(3, 5)}-${bizNo.slice(5)}`;
  } else bizNo = null;

  const dup = await env.DB.prepare("SELECT COUNT(*) AS n FROM principals WHERE email = ? AND status != 'deleted'").bind(email).first();
  if (dup && dup.n >= 3) return json({ ok: false, error: 'too_many_for_email' }, 429);

  const secret = newPrincipalSecret();
  const r = await env.DB.prepare(
    `INSERT INTO principals (type, display_name, email, biz_no, level, secret_hash, consent_at)
     VALUES (?, ?, ?, ?, 0, ?, datetime('now'))`
  ).bind(type, name, email, bizNo, await sha256(secret)).run();
  const id = r.meta && r.meta.last_row_id;

  return json({
    ok: true, principal_id: id, level: 0, type, display_name: name,
    principal_secret: secret,
    note: 'Keep the secret: it is shown once and is needed to issue or revoke agent keys. Level 1 needs email verification (manual by Hana until mail sending is enabled). Contribution units have no cash value and are not a promise of profit sharing.'
  });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
