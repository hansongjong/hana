// POST /api/principal/:id/agent/:aid — body { action: "revoke" } (auth: Bearer HP-secret).
import { json, readJson, principalGate } from '../../../../../lib/hana.js';

export async function onRequestPost({ request, env, params }) {
  const { denied, principal: p } = await principalGate(request, env, params.id);
  if (denied) return denied;
  if (!/^\d{1,9}$/.test(String(params.aid))) return json({ ok: false, error: 'bad_agent' }, 400);
  const input = (await readJson(request)) || {};
  if (input.action !== 'revoke') return json({ ok: false, error: 'bad_action' }, 400);
  const a = await env.DB.prepare('SELECT id, revoked_at FROM agents WHERE id = ? AND principal_id = ?').bind(Number(params.aid), p.id).first();
  if (!a) return json({ ok: false, error: 'not_found' }, 404);
  if (!a.revoked_at) {
    await env.DB.prepare("UPDATE agents SET revoked_at = datetime('now') WHERE id = ?").bind(a.id).run();
    await env.DB.prepare('INSERT INTO attestations (principal_id, agent_id, action) VALUES (?, ?, ?)').bind(p.id, a.id, 'revoke').run();
  }
  return json({ ok: true, agent_id: a.id, revoked: true });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
