// POST /api/admin/principal/:id — body { level?: 0..3, status?: active|suspended|deleted, email_verified?: true, biz_verified?: true }
// Manual verification by Hana/sponsor until mail sending and NTS checks are automated.
import { json, readJson, adminGate } from '../../../../lib/hana.js';

export async function onRequestPost({ request, env, params }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;
  if (!/^\d{1,9}$/.test(String(params.id))) return json({ ok: false, error: 'bad_id' }, 400);
  const id = Number(params.id);
  const input = (await readJson(request)) || {};
  const p = await env.DB.prepare('SELECT id, level, status FROM principals WHERE id = ?').bind(id).first();
  if (!p) return json({ ok: false, error: 'not_found' }, 404);

  const sets = [], vals = [];
  if (input.email_verified === true) sets.push("email_verified_at = COALESCE(email_verified_at, datetime('now'))");
  if (input.biz_verified === true) sets.push("biz_verified_at = COALESCE(biz_verified_at, datetime('now'))");
  if (Number.isInteger(input.level) && input.level >= 0 && input.level <= 3) { sets.push('level = ?'); vals.push(input.level); }
  if (['active', 'suspended', 'deleted'].includes(input.status)) { sets.push('status = ?'); vals.push(input.status); }
  if (!sets.length) return json({ ok: false, error: 'nothing_to_do' }, 400);
  await env.DB.prepare(`UPDATE principals SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  if (input.status === 'suspended' || input.status === 'deleted') {
    await env.DB.prepare("UPDATE agents SET revoked_at = COALESCE(revoked_at, datetime('now')) WHERE principal_id = ?").bind(id).run();
  }
  const out = await env.DB.prepare('SELECT id, type, display_name, email, email_verified_at, biz_no, biz_verified_at, level, status FROM principals WHERE id = ?').bind(id).first();
  return json({ ok: true, principal: out });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
