// POST /api/principal/:id/agent — principal issues an agent key (auth: Bearer HP-secret).
// Body: { name, purpose?, scopes?: ["read","contribute"], expires_days?: 1..365 }
// Returns the agent key ONCE. Records an attestation (grant).
import { json, readJson, sha256, newAgentKey, principalGate } from '../../../../lib/hana.js';

const SCOPES = ['read', 'contribute'];

export async function onRequestPost({ request, env, params }) {
  const { denied, principal: p } = await principalGate(request, env, params.id);
  if (denied) return denied;
  const input = (await readJson(request)) || {};
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const purpose = typeof input.purpose === 'string' ? input.purpose.trim().slice(0, 200) : null;
  if (!name || name.length > 60) return json({ ok: false, error: 'name' }, 400);
  const scopes = Array.isArray(input.scopes) ? input.scopes.filter(s => SCOPES.includes(s)) : SCOPES;
  if (!scopes.length) return json({ ok: false, error: 'scopes' }, 400);
  const days = Number.isInteger(input.expires_days) && input.expires_days >= 1 && input.expires_days <= 365 ? input.expires_days : null;
  const expires = days ? new Date(Date.now() + days * 864e5).toISOString() : null;

  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM agents WHERE principal_id = ? AND revoked_at IS NULL').bind(p.id).first();
  if (n && n.n >= 10) return json({ ok: false, error: 'too_many_agents' }, 429);

  const key = newAgentKey();
  const r = await env.DB.prepare(
    'INSERT INTO agents (principal_id, name, purpose, scopes, key_hash, key_hint, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(p.id, name, purpose, scopes.join(','), await sha256(key), key.slice(0, 8), expires).run();
  const agentId = r.meta && r.meta.last_row_id;
  await env.DB.prepare('INSERT INTO attestations (principal_id, agent_id, action, scope_text) VALUES (?, ?, ?, ?)')
    .bind(p.id, agentId, 'grant', `${scopes.join(',')}${purpose ? ' | ' + purpose : ''}`).run();

  return json({
    ok: true, agent_id: agentId, name, scopes, expires_at: expires, agent_key: key,
    how_to_use: 'Send header "authorization: Bearer <agent_key>" to POST https://hana-zero.pages.dev/mcp and call tool whoami.',
    note: 'The key is shown once. Everything the agent does is attributed to this principal.'
  });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
