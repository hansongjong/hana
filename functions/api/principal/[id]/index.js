// GET /api/principal/:id — the principal's own view (auth: Bearer HP-secret). Lists agents with key hints only.
import { json, principalGate } from '../../../../lib/hana.js';

export async function onRequestGet({ request, env, params }) {
  const { denied, principal: p } = await principalGate(request, env, params.id);
  if (denied) return denied;
  const { results } = await env.DB.prepare(
    'SELECT id, name, purpose, scopes, key_hint, created_at, expires_at, revoked_at, last_seen_at FROM agents WHERE principal_id = ? ORDER BY id'
  ).bind(p.id).all();
  const c = await env.DB.prepare(
    "SELECT SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status='accepted' THEN units ELSE 0 END) AS units FROM contributions WHERE principal_id = ?"
  ).bind(p.id).first();
  return json({ ok: true, principal: { id: p.id, type: p.type, display_name: p.display_name, email: p.email, level: p.level }, agents: results || [], contributions: { pending: c?.pending || 0, accepted_units: c?.units || 0 } });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
